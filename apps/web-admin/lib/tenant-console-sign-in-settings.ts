/**
 * The clients a tenant registered with Google and Microsoft for its console
 * alone. Without one for a provider, the console signs in with the client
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
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { SECRET_UPDATE_MODE_CLEAR } from "@publira/utils/secret-update";
import { cacheTag } from "next/cache";

import { apiClient, withSessionHeaders } from "./api-client";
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
  /** The revision the settings were read at. */
  revision: bigint;
}

export const tenantConsoleSignInSettingsCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:console-sign-in-settings`;

const toTenantConsoleSignInSettings = (
  settings?: Pick<RpcTenantConsoleSignInSettings, "revision"> & {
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

/** The console-only clients of `tenantId`. */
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

export type SaveConsoleSignInClientResult =
  | { ok: true }
  | {
      fieldErrors?: { client_id?: string; directory_id?: string };
      message: string;
      ok: false;
    };

/**
 * The client as the API takes it. Signing in verifies an ID token and takes no
 * client secret, so the console asks for none and leaves none stored.
 */
const toUpdateMessage = (update: ConsoleSignInClientUpdate) => {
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
 * Save or remove the client of one provider, leaving the other's as it is.
 * `expectedRevision` is the revision the screen was rendered at, so a save
 * based on clients another operator has since replaced is refused instead of
 * rolling their change back.
 */
export const saveConsoleSignInClient = async (
  tenantId: string,
  update: ConsoleSignInClientUpdate,
  expectedRevision: bigint,
  locale: Locale
): Promise<SaveConsoleSignInClientResult> => {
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

    if (rpcErrorHasFieldViolation(error, `${update.provider}.client_id`)) {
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
            "admin.settings.console_sign_in.directory_id_invalid"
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
            precondition: t("admin.settings.console_sign_in.save_conflict"),
          },
        }
      ),
      ok: false,
    };
  }
};
