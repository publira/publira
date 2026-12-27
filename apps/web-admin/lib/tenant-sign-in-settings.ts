import type {
  TenantAppleSignInSettings as RpcTenantAppleSignInSettings,
  TenantGoogleSignInSettings as RpcTenantGoogleSignInSettings,
  TenantMicrosoftSignInSettings as RpcTenantMicrosoftSignInSettings,
  TenantSignInSettings as RpcTenantSignInSettings,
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
import { cacheTag } from "next/cache";

import { apiClient, withSessionHeaders } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { getAccessToken } from "./session";
import { stepUpCallOptions } from "./step-up";

export interface TenantAppleSignInSettings {
  enabled: boolean;
  servicesId: string;
  teamId: string;
  keyId: string;
  privateKeyConfigured: boolean;
  privateKeyHint: string;
  /** Edited with the app links, not here. Empty where none is named. */
  bundleIdentifier: string;
  ready: boolean;
}

export interface TenantGoogleSignInSettings {
  enabled: boolean;
  webClientId: string;
  iosClientId: string;
  ready: boolean;
}

export interface TenantMicrosoftSignInSettings {
  enabled: boolean;
  /** The application (client) ID of the Microsoft Entra app registration. */
  clientId: string;
  clientSecretConfigured: boolean;
  clientSecretHint: string;
  ready: boolean;
}

export interface TenantSignInSettings {
  apple: TenantAppleSignInSettings;
  google: TenantGoogleSignInSettings;
  microsoft: TenantMicrosoftSignInSettings;
}

export interface SignInSecretUpdate {
  /** A `SecretUpdateMode` value. */
  mode: number;
  value: string;
}

export interface UpdateTenantSignInSettingsInput {
  tenantId: string;
  apple: {
    enabled: boolean;
    servicesId: string;
    teamId: string;
    keyId: string;
    privateKey: SignInSecretUpdate;
  };
  google: {
    enabled: boolean;
    webClientId: string;
    iosClientId: string;
  };
  microsoft: {
    enabled: boolean;
    clientId: string;
    clientSecret: SignInSecretUpdate;
  };
}

export type SignInSettingsField =
  | "iosClientId"
  | "keyId"
  | "microsoftClientId"
  | "microsoftClientSecret"
  | "privateKey"
  | "servicesId"
  | "teamId"
  | "webClientId";

export type SignInSettingsFieldErrors = Partial<
  Record<SignInSettingsField, string>
>;

export type TenantSignInSettingsResult =
  | { ok: true; settings: TenantSignInSettings }
  | {
      ok: false;
      message: string;
      fieldErrors?: SignInSettingsFieldErrors;
      /** Set by the read only; the update path throws instead. */
      requiresSignIn?: boolean;
    };

export const tenantSignInSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "sign-in-settings");

type RawApple = Pick<
  RpcTenantAppleSignInSettings,
  | "bundleIdentifier"
  | "enabled"
  | "keyId"
  | "privateKeyConfigured"
  | "privateKeyHint"
  | "ready"
  | "servicesId"
  | "teamId"
>;

type RawGoogle = Pick<
  RpcTenantGoogleSignInSettings,
  "enabled" | "iosClientId" | "ready" | "webClientId"
>;

type RawMicrosoft = Pick<
  RpcTenantMicrosoftSignInSettings,
  | "clientId"
  | "clientSecretConfigured"
  | "clientSecretHint"
  | "enabled"
  | "ready"
>;

type RawSignInSettings = Pick<
  RpcTenantSignInSettings,
  "apple" | "google" | "microsoft"
>;

const toApple = (apple?: RawApple): TenantAppleSignInSettings => ({
  bundleIdentifier: apple?.bundleIdentifier ?? "",
  enabled: Boolean(apple?.enabled),
  keyId: apple?.keyId ?? "",
  privateKeyConfigured: Boolean(apple?.privateKeyConfigured),
  privateKeyHint: apple?.privateKeyHint ?? "",
  ready: Boolean(apple?.ready),
  servicesId: apple?.servicesId ?? "",
  teamId: apple?.teamId ?? "",
});

const toGoogle = (google?: RawGoogle): TenantGoogleSignInSettings => ({
  enabled: Boolean(google?.enabled),
  iosClientId: google?.iosClientId ?? "",
  ready: Boolean(google?.ready),
  webClientId: google?.webClientId ?? "",
});

const toMicrosoft = (
  microsoft?: RawMicrosoft
): TenantMicrosoftSignInSettings => ({
  clientId: microsoft?.clientId ?? "",
  clientSecretConfigured: Boolean(microsoft?.clientSecretConfigured),
  clientSecretHint: microsoft?.clientSecretHint ?? "",
  enabled: Boolean(microsoft?.enabled),
  ready: Boolean(microsoft?.ready),
});

const toTenantSignInSettings = (
  settings?: RawSignInSettings
): TenantSignInSettings => ({
  apple: toApple(settings?.apple),
  google: toGoogle(settings?.google),
  microsoft: toMicrosoft(settings?.microsoft),
});

const getTenantSignInSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantSignInSettingsResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);
  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    dropFailedCacheEntry();

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: !sessionId,
    };
  }

  cacheTag(tenantSignInSettingsCacheTag(normalizedTenantId));

  try {
    const response = await apiClient.tenantSettings.getTenantSignInSettings(
      { tenant: { tenantId: normalizedTenantId } },
      withSessionHeaders(sessionId)
    );

    return { ok: true, settings: toTenantSignInSettings(response.settings) };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: rpcErrorMessage(error, t("admin.settings.sign_in.load_failed"), {
        locale,
      }),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const getTenantSignInSettings = async (
  tenantId: string,
  locale: Locale
): Promise<TenantSignInSettingsResult> =>
  settleCachedRead(
    await getTenantSignInSettingsForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
  );

/** The fields the API refused, in the words the form uses for them. */
const refusedFieldErrors = (
  cause: unknown,
  input: UpdateTenantSignInSettingsInput,
  t: Awaited<ReturnType<typeof getMessagesFor>>
): SignInSettingsFieldErrors | undefined => {
  const fieldErrors: SignInSettingsFieldErrors = {};

  if (rpcErrorHasFieldViolation(cause, "apple.services_id")) {
    fieldErrors.servicesId = t(
      "admin.settings.sign_in.validation.services_id_invalid"
    );
  }

  if (rpcErrorHasFieldViolation(cause, "apple.team_id")) {
    fieldErrors.teamId = t("admin.settings.sign_in.validation.team_id_invalid");
  }

  if (rpcErrorHasFieldViolation(cause, "apple.key_id")) {
    fieldErrors.keyId = t("admin.settings.sign_in.validation.key_id_invalid");
  }

  if (rpcErrorHasFieldViolation(cause, "apple.private_key")) {
    fieldErrors.privateKey = t(
      "admin.settings.sign_in.validation.private_key_invalid"
    );
  }

  // The API names Google as a whole, so every client ID entered is suspect.
  if (rpcErrorHasFieldViolation(cause, "google")) {
    const message = t("admin.settings.sign_in.validation.client_id_invalid");

    if (input.google.webClientId) {
      fieldErrors.webClientId = message;
    }

    if (input.google.iosClientId) {
      fieldErrors.iosClientId = message;
    }
  }

  if (rpcErrorHasFieldViolation(cause, "microsoft.client_id")) {
    fieldErrors.microsoftClientId = t(
      "admin.settings.sign_in.validation.microsoft_client_id_invalid"
    );
  }

  return Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined;
};

/** Writes every provider; each secret is kept, replaced, or cleared as its mode says. */
export const updateTenantSignInSettings = async (
  input: UpdateTenantSignInSettingsInput,
  locale: Locale
): Promise<TenantSignInSettingsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = input.tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.tenantSettings.updateTenantSignInSettings(
      {
        apple: {
          enabled: input.apple.enabled,
          keyId: input.apple.keyId,
          privateKey: input.apple.privateKey.value,
          privateKeyUpdateMode: input.apple.privateKey.mode,
          servicesId: input.apple.servicesId,
          teamId: input.apple.teamId,
        },
        google: {
          enabled: input.google.enabled,
          iosClientId: input.google.iosClientId,
          webClientId: input.google.webClientId,
        },
        microsoft: {
          clientId: input.microsoft.clientId,
          clientSecret: input.microsoft.clientSecret.value,
          clientSecretUpdateMode: input.microsoft.clientSecret.mode,
          enabled: input.microsoft.enabled,
        },
        tenant: { tenantId: normalizedTenantId },
      },
      await stepUpCallOptions(sessionId)
    );

    return { ok: true, settings: toTenantSignInSettings(response.settings) };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);
    const fieldErrors = refusedFieldErrors(error, input, t);

    if (fieldErrors) {
      return { fieldErrors, message: t("errors.validation"), ok: false };
    }

    // The console signs in with these clients where it has none of its own, so
    // the last one stays while its password sign-in is off.
    if (rpcErrorHasReason(error, RPC_ERROR_REASON.signInClientRequired)) {
      return {
        message: t("admin.settings.console_sign_in.password.last_site_client"),
        ok: false,
      };
    }

    return {
      message: rpcErrorMessage(error, t("admin.settings.sign_in.save_failed"), {
        locale,
      }),
      ok: false,
    };
  }
};
