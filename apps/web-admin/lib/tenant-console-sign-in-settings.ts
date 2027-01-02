/**
 * How a tenant's members sign in to its console: the clients registered with
 * Google and Microsoft for the console alone, and whether a password is taken.
 * Without a client of its own for a provider, the console signs in with the one
 * readers sign in to the site with, which `tenant-sign-in-settings.ts` holds.
 */

import type {
  TenantConsoleGoogleSignInClient,
  TenantConsoleMicrosoftSignInClient,
  TenantConsoleSignInSettings as RpcTenantConsoleSignInSettings,
} from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { SECRET_UPDATE_MODE_CLEAR } from "@publira/utils/secret-update";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient, withSessionHeaders } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { getAccessToken } from "./session";
import type { ConsoleSignInProvider } from "./sign-in-provider";
import { stepUpCallOptions } from "./step-up";

export interface TenantConsoleSignInSettings {
  /** Empty while the console has no client of its own for Google. */
  googleClientId: string;
  /** Empty while the console has no client of its own for Microsoft. */
  microsoftClientId: string;
  microsoftDirectoryId: string;
  passwordSignInDisabled: boolean;
  /**
   * Whether a sign-in through a client above is asked for no second factor
   * here, leaving it to Google and Microsoft.
   */
  providerMfaAccepted: boolean;
  /** The revision the settings were read at. */
  revision: bigint;
}

export const tenantConsoleSignInSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "console-sign-in-settings");

const toTenantConsoleSignInSettings = (
  settings?: Pick<
    RpcTenantConsoleSignInSettings,
    "passwordSignInDisabled" | "providerMfaAccepted" | "revision"
  > & {
    google?: Pick<TenantConsoleGoogleSignInClient, "clientId">;
    microsoft?: Pick<
      TenantConsoleMicrosoftSignInClient,
      "clientId" | "directoryId"
    >;
  }
): TenantConsoleSignInSettings => ({
  googleClientId: settings?.google?.clientId ?? "",
  microsoftClientId: settings?.microsoft?.clientId ?? "",
  microsoftDirectoryId: settings?.microsoft?.directoryId ?? "",
  passwordSignInDisabled: settings?.passwordSignInDisabled ?? false,
  providerMfaAccepted: settings?.providerMfaAccepted ?? false,
  revision: settings?.revision ?? 0n,
});

export type GetTenantConsoleSignInSettingsResult =
  | { ok: true; settings: TenantConsoleSignInSettings }
  | { message: string; ok: false; requiresSignIn: boolean };

const getTenantConsoleSignInSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  accessToken: string
): Promise<CachedRead<GetTenantConsoleSignInSettingsResult>> => {
  "use cache: private";
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);
  cacheTag(tenantConsoleSignInSettingsCacheTag(tenantId));

  const t = await getMessagesFor(locale);

  if (!accessToken) {
    dropFailedCacheEntry();

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response =
      await apiClient.tenantSettings.getTenantConsoleSignInSettings(
        { tenant: { tenantId } },
        withSessionHeaders(accessToken)
      );

    return {
      ok: true,
      settings: toTenantConsoleSignInSettings(response.settings),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: rpcErrorMessage(
        error,
        t("admin.settings.console_sign_in.load_failed"),
        { locale }
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/** The saved settings of `tenantId`. */
export const getTenantConsoleSignInSettings = async (
  tenantId: string,
  locale: Locale
): Promise<GetTenantConsoleSignInSettingsResult> =>
  settleCachedRead(
    await getTenantConsoleSignInSettingsForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
  );

/** A client to save, or, with an empty `clientId`, to remove. */
export type ConsoleSignInClientUpdate =
  | { clientId: string; provider: "google" }
  | { clientId: string; directoryId: string; provider: "microsoft" };

/** Whether to turn the password sign-in off, or on again. */
export interface PasswordSignInUpdate {
  passwordSignInDisabled: boolean;
}

/** Whether to leave the second factor to Google and Microsoft. */
export interface ProviderMfaUpdate {
  providerMfaAccepted: boolean;
}

export type ConsoleSignInSettingsUpdate =
  | ConsoleSignInClientUpdate
  | PasswordSignInUpdate
  | ProviderMfaUpdate;

export type SaveTenantConsoleSignInSettingsResult =
  | { ok: true }
  | {
      fieldErrors?: { client_id?: string; directory_id?: string };
      message: string;
      ok: false;
    };

/**
 * The update as the API takes it. Signing in verifies an ID token and takes no
 * client secret, so the console asks for none and leaves none stored.
 */
const toUpdateMessage = (update: ConsoleSignInSettingsUpdate) => {
  if ("passwordSignInDisabled" in update) {
    return { passwordSignInDisabled: update.passwordSignInDisabled };
  }

  if ("providerMfaAccepted" in update) {
    return { providerMfaAccepted: update.providerMfaAccepted };
  }

  const clientSecretUpdateMode = SECRET_UPDATE_MODE_CLEAR;

  return update.provider === "google"
    ? { google: { clientId: update.clientId, clientSecretUpdateMode } }
    : {
        microsoft: {
          clientSecretUpdateMode,
          clientId: update.clientId,
          directoryId: update.directoryId,
        },
      };
};

const clientIdInvalidMessage = async (
  provider: ConsoleSignInProvider,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return provider === "google"
    ? t("admin.settings.sign_in.validation.client_id_invalid")
    : t("admin.settings.sign_in.validation.microsoft_client_id_invalid");
};

/**
 * Save or remove the client of one provider, or turn the password sign-in off
 * or on, leaving the rest as it is. `expectedRevision` is the revision the
 * screen was rendered at, so a save based on settings another operator has
 * since replaced is refused instead of rolling their change back.
 */
export const saveTenantConsoleSignInSettings = async (
  tenantId: string,
  update: ConsoleSignInSettingsUpdate,
  expectedRevision: bigint,
  locale: Locale
): Promise<SaveTenantConsoleSignInSettingsResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!accessToken) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.tenantSettings.updateTenantConsoleSignInSettings(
      { ...toUpdateMessage(update), expectedRevision, tenant: { tenantId } },
      await stepUpCallOptions(accessToken)
    );

    return { ok: true };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    // Refused both ways: turning the password sign-in off without a client,
    // and removing the last client while it is off.
    if (rpcErrorHasReason(error, RPC_ERROR_REASON.signInClientRequired)) {
      return {
        message:
          "provider" in update
            ? t("admin.settings.console_sign_in.password.errors.last_client")
            : t(
                "admin.settings.console_sign_in.password.errors.client_required"
              ),
        ok: false,
      };
    }

    // Refused both ways again: accepting it without a client to accept it from,
    // and removing the last such client while it is accepted.
    if (rpcErrorHasReason(error, RPC_ERROR_REASON.providerMfaClientRequired)) {
      return {
        message:
          "provider" in update
            ? t(
                "admin.settings.console_sign_in.provider_mfa.errors.last_client"
              )
            : t(
                "admin.settings.console_sign_in.provider_mfa.errors.client_required"
              ),
        ok: false,
      };
    }

    if (
      "provider" in update &&
      rpcErrorHasFieldViolation(error, `${update.provider}.client_id`)
    ) {
      return {
        fieldErrors: {
          client_id: await clientIdInvalidMessage(update.provider, locale),
        },
        message: t("errors.validation"),
        ok: false,
      };
    }

    if (rpcErrorHasFieldViolation(error, "microsoft.directory_id")) {
      return {
        fieldErrors: {
          directory_id: t(
            "admin.settings.console_sign_in.validation.directory_id_invalid"
          ),
        },
        message: t("errors.validation"),
        ok: false,
      };
    }

    return {
      message: rpcErrorMessage(
        error,
        t("admin.settings.console_sign_in.save_failed"),
        {
          locale,
          overrides: {
            precondition: t(
              "admin.settings.console_sign_in.errors.save_conflict"
            ),
          },
        }
      ),
      ok: false,
    };
  }
};
