import {
  isUnauthenticatedRpcError,
  RPC_FIELD_VIOLATION_REASON,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import type {
  MailEventProvider as RawMailEventProvider,
  MailEventSettings as RawMailEventSettings,
} from "@publira/api-client/platform/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import type { ProviderCredentialUpdate } from "@publira/utils/provider-credential-form";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient, buildSessionHeaders } from "./api-client";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import { getLocale } from "./locale";
import type {
  MailEventProvider,
  PlatformMailEventSettings,
} from "./mail-event-settings-shared";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { resolveAccessToken } from "./session";
import { platformSettingsFailureMessage } from "./settings-error";
import { stepUpCallOptions } from "./step-up";

/** The tag the mail event settings read is filed under, and a save clears. */
export const platformMailEventSettingsCacheTag = "platform:mail-event-settings";

type RawField = Pick<
  RawMailEventSettings["fields"][number],
  "configured" | "hint" | "name"
>;

type RawDeclaredField = Pick<
  RawMailEventProvider["fields"][number],
  "minLength" | "name" | "required" | "secret"
>;

const toPlatformMailEventSettings = (
  settings?: Pick<
    RawMailEventSettings,
    "enabled" | "provider" | "ready" | "revision"
  > & { fields: RawField[] }
): PlatformMailEventSettings => ({
  enabled: settings?.enabled ?? false,
  fields: (settings?.fields ?? []).map((field) => ({
    configured: field.configured,
    hint: field.hint,
    name: field.name,
  })),
  provider: settings?.provider ?? "",
  ready: settings?.ready ?? false,
  revision: settings?.revision ?? 0n,
});

const toMailEventProvider = (
  provider: Pick<RawMailEventProvider, "displayName" | "id" | "webhookPath"> & {
    fields: RawDeclaredField[];
  }
): MailEventProvider => ({
  displayName: provider.displayName || provider.id,
  fields: provider.fields.map((field) => ({
    minLength: field.minLength,
    name: field.name,
    required: field.required,
    secret: field.secret,
  })),
  id: provider.id,
  webhookPath: provider.webhookPath,
});

const requestMailEventProviders = async (
  accessToken: string
): Promise<MailEventProvider[]> => {
  const response =
    await apiClient.mailEventSettings.listPlatformMailEventProviders(
      {},
      buildSessionHeaders(accessToken)
    );

  return response.providers.map(toMailEventProvider);
};

export type GetPlatformMailEventSettingsResult =
  | {
      ok: true;
      providers: MailEventProvider[];
      settings: PlatformMailEventSettings;
    }
  | { message: string; ok: false; requiresSignIn: boolean };

/**
 * Read with the operator's own token: the server answers these settings to an
 * operator alone, not to the console's service credential.
 */
const getPlatformMailEventSettingsForSession = async (
  locale: Locale,
  accessToken: string
): Promise<CachedRead<GetPlatformMailEventSettingsResult>> => {
  "use cache: private";
  cacheTag(platformMailEventSettingsCacheTag);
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
    const [providers, response] = await Promise.all([
      requestMailEventProviders(accessToken),
      apiClient.mailEventSettings.getPlatformMailEventSettings(
        {},
        buildSessionHeaders(accessToken)
      ),
    ]);

    return {
      providers,
      ok: true,
      settings: toPlatformMailEventSettings(response.settings),
    };
  } catch (error) {
    dropFailedCacheEntry();
    const t = await getMessagesFor(locale);

    return {
      message: await platformSettingsFailureMessage(
        error,
        locale,
        t("platform.settings.mail_events.load_failed")
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/** The stored settings and the providers to choose from. */
export const getPlatformMailEventSettings =
  async (): Promise<GetPlatformMailEventSettingsResult> => {
    const [locale, accessToken] = await Promise.all([
      getLocale(),
      resolveAccessToken(),
    ]);

    return settleCachedRead(
      await getPlatformMailEventSettingsForSession(locale, accessToken)
    );
  };

const saveFailureMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasFieldViolation(cause, "provider")) {
    return t("platform.settings.mail_events.validation.provider_invalid");
  }

  if (
    rpcErrorHasFieldViolation(
      cause,
      "fields",
      RPC_FIELD_VIOLATION_REASON.credentialRequired
    )
  ) {
    return t("platform.settings.mail_events.errors.credentials_required");
  }

  if (
    rpcErrorHasFieldViolation(
      cause,
      "fields",
      RPC_FIELD_VIOLATION_REASON.credentialTooShort
    )
  ) {
    return t("platform.settings.mail_events.errors.credentials_too_short");
  }

  return platformSettingsFailureMessage(
    cause,
    locale,
    t("platform.settings.mail_events.save_failed"),
    {
      preconditionMessage: t(
        "platform.settings.mail_events.errors.save_conflict"
      ),
    }
  );
};

export type MailEventProviderResult =
  | { ok: true; provider: MailEventProvider }
  | { message: string; ok: false };

/**
 * The declaration of the provider a save names, read afresh so the Action
 * checks the submitted fields against what the server registers rather than
 * against what the form claims.
 */
export const getMailEventProvider = async (
  providerId: string,
  locale: Locale
): Promise<MailEventProviderResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const providers = await requestMailEventProviders(accessToken);
    const provider = providers.find((candidate) => candidate.id === providerId);

    return provider
      ? { ok: true, provider }
      : {
          message: t(
            "platform.settings.mail_events.validation.provider_invalid"
          ),
          ok: false,
        };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return { message: await saveFailureMessage(error, locale), ok: false };
  }
};

export interface UpdatePlatformMailEventSettingsInput {
  enabled: boolean;
  /**
   * The revision the form was rendered at, so a save based on settings another
   * operator has since replaced is refused instead of rolling them back.
   */
  expectedRevision: bigint;
  fields: ProviderCredentialUpdate[];
  provider: string;
}

export type UpdatePlatformMailEventSettingsResult =
  | { ok: true }
  | { message: string; ok: false };

export const updatePlatformMailEventSettings = async (
  input: UpdatePlatformMailEventSettingsInput,
  locale: Locale
): Promise<UpdatePlatformMailEventSettingsResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.mailEventSettings.updatePlatformMailEventSettings(
      input,
      await stepUpCallOptions(accessToken)
    );

    return { ok: true };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return { message: await saveFailureMessage(error, locale), ok: false };
  }
};
