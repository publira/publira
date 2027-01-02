/** How operators sign in: the platform's Google and Microsoft clients, and whether a password is taken. */

import {
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type {
  PlatformGoogleSignInClient,
  PlatformMicrosoftSignInClient,
  PlatformSignInSettings as RawPlatformSignInSettings,
} from "@publira/api-client/platform/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { SECRET_UPDATE_MODE_CLEAR } from "@publira/utils/secret-update";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient, buildSessionHeaders } from "./api-client";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import { getLocale } from "./locale";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { resolveAccessToken } from "./session";
import { platformSettingsFailureMessage } from "./settings-error";
import type { SignInProvider } from "./sign-in-provider";
import { stepUpCallOptions } from "./step-up";

export interface PlatformSignInSettings {
  /** Empty while the platform has no client for Google. */
  googleClientId: string;
  /** Empty while the platform has no client for Microsoft. */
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

/** The tag the sign-in settings read is filed under, and a save clears. */
export const platformSignInSettingsCacheTag = "platform:sign-in-settings";

const toPlatformSignInSettings = (
  settings?: Pick<
    RawPlatformSignInSettings,
    "passwordSignInDisabled" | "providerMfaAccepted" | "revision"
  > & {
    google?: Pick<PlatformGoogleSignInClient, "clientId">;
    microsoft?: Pick<PlatformMicrosoftSignInClient, "clientId" | "directoryId">;
  }
): PlatformSignInSettings => ({
  googleClientId: settings?.google?.clientId ?? "",
  microsoftClientId: settings?.microsoft?.clientId ?? "",
  microsoftDirectoryId: settings?.microsoft?.directoryId ?? "",
  passwordSignInDisabled: settings?.passwordSignInDisabled ?? false,
  providerMfaAccepted: settings?.providerMfaAccepted ?? false,
  revision: settings?.revision ?? 0n,
});

export type GetPlatformSignInSettingsResult =
  | { ok: true; settings: PlatformSignInSettings }
  | { message: string; ok: false; requiresSignIn: boolean };

/**
 * Read with the operator's own token: the server answers these settings to an
 * operator alone, not to the console's service credential.
 */
const getPlatformSignInSettingsForSession = async (
  locale: Locale,
  accessToken: string
): Promise<CachedRead<GetPlatformSignInSettingsResult>> => {
  "use cache: private";
  cacheTag(platformSignInSettingsCacheTag);
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  if (!accessToken) {
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.signInSettings.getPlatformSignInSettings(
      {},
      buildSessionHeaders(accessToken)
    );

    return { ok: true, settings: toPlatformSignInSettings(response.settings) };
  } catch (error) {
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: await platformSettingsFailureMessage(
        error,
        locale,
        t("platform.sign_in.load_failed")
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/** The saved settings, which are the same for every operator. */
export const getPlatformSignInSettings =
  async (): Promise<GetPlatformSignInSettingsResult> => {
    const [locale, accessToken] = await Promise.all([
      getLocale(),
      resolveAccessToken(),
    ]);

    return settleCachedRead(
      await getPlatformSignInSettingsForSession(locale, accessToken)
    );
  };

/** A client to save, or, with an empty `clientId`, to remove. */
export type SignInClientUpdate =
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

export type SignInSettingsUpdate =
  | SignInClientUpdate
  | PasswordSignInUpdate
  | ProviderMfaUpdate;

export type SavePlatformSignInSettingsResult =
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
const toUpdateMessage = (update: SignInSettingsUpdate) => {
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
  provider: SignInProvider,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return provider === "google"
    ? t("platform.sign_in.google.validation.client_id_invalid")
    : t("platform.sign_in.microsoft.validation.client_id_invalid");
};

/**
 * Save the client of one provider or the password sign-in, leaving the rest as
 * it is. `expectedRevision` is the revision the screen was rendered at, so a
 * save based on settings another operator has since replaced is refused instead
 * of rolling their change back.
 */
export const savePlatformSignInSettings = async (
  update: SignInSettingsUpdate,
  expectedRevision: bigint,
  locale: Locale
): Promise<SavePlatformSignInSettingsResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.signInSettings.updatePlatformSignInSettings(
      { ...toUpdateMessage(update), expectedRevision },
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
            ? t("platform.sign_in.password.errors.last_client")
            : t("platform.sign_in.password.errors.client_required"),
        ok: false,
      };
    }

    // Refused both ways again: accepting it without a client to accept it from,
    // and removing the last such client while it is accepted.
    if (rpcErrorHasReason(error, RPC_ERROR_REASON.providerMfaClientRequired)) {
      return {
        message:
          "provider" in update
            ? t("platform.sign_in.provider_mfa.errors.last_client")
            : t("platform.sign_in.provider_mfa.errors.client_required"),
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
            "platform.sign_in.microsoft.validation.directory_id_invalid"
          ),
        },
        message: t("errors.validation"),
        ok: false,
      };
    }

    return {
      message: await platformSettingsFailureMessage(
        error,
        locale,
        t("platform.sign_in.save_failed"),
        { preconditionMessage: t("platform.sign_in.errors.save_conflict") }
      ),
      ok: false,
    };
  }
};
