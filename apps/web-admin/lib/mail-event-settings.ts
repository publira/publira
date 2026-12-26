import type {
  MailEventProvider as RpcMailEventProvider,
  MailEventSettings as RpcMailEventSettings,
} from "@publira/api-client/admin/types";
import {
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import type { ProviderCredentialUpdate } from "@publira/utils/provider-credential-form";
import { cacheTag } from "next/cache";

import { apiClient, withSessionHeaders } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import type {
  MailEventProvider,
  TenantMailEventSettings,
} from "./mail-event-settings-shared";
import { getMessagesFor } from "./messages";
import type { AdminMessageAccessor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { getAccessToken } from "./session";
import type { SettingsRefusalCopy } from "./settings-error";
import {
  secretEncryptionUnavailableCopy,
  settingsFailureMessage,
} from "./settings-error";
import { stepUpCallOptions } from "./step-up";

export interface UpdateTenantMailEventSettingsInput {
  tenantId: string;
  provider: string;
  enabled: boolean;
  fields: ProviderCredentialUpdate[];
  /** {@link TenantMailEventSettings.revision} as the form was rendered with it. */
  expectedRevision: bigint;
}

export type TenantMailEventSettingsResult =
  | { ok: true; settings: TenantMailEventSettings }
  | {
      ok: false;
      message: string;
      /**
       * The API rejected the session while reading the settings — the page
       * raises the login redirect. The update path throws instead, so only
       * {@link getTenantMailEventSettings} ever sets it.
       */
      requiresSignIn?: boolean;
    };

export type UpdateTenantMailEventSettingsResult =
  | { ok: true; settings: TenantMailEventSettings }
  | { ok: false; message: string };

export type MailEventProvidersResult =
  | { ok: true; providers: MailEventProvider[] }
  | { ok: false; message: string; requiresSignIn?: boolean };

export type MailEventProviderResult =
  | { ok: true; provider: MailEventProvider }
  | { ok: false; message: string };

/**
 * Tag the email screen's mail event reads carry, so `updateTag` in the Server
 * Action makes the saved provider and hints visible in the same session instead
 * of leaving the previous public view in the private cache.
 */
export const tenantMailEventSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "mail-event-settings");

const mailEventSaveRefusals = (t: AdminMessageAccessor) =>
  [
    secretEncryptionUnavailableCopy(t),
    {
      message: t("admin.settings.mail_events.save_conflict"),
      reason: RPC_ERROR_REASON.tenantSettingsChanged,
    },
    {
      field: "provider",
      message: t("admin.settings.mail_events.validation.provider_invalid"),
    },
    {
      field: "fields",
      fieldReason: RPC_FIELD_VIOLATION_REASON.credentialRequired,
      message: t("admin.settings.mail_events.validation.credentials_required"),
    },
    {
      field: "fields",
      fieldReason: RPC_FIELD_VIOLATION_REASON.credentialTooShort,
      message: t("admin.settings.mail_events.validation.credentials_too_short"),
    },
    {
      field: "fields",
      message: t("admin.settings.mail_events.validation.credentials_invalid"),
    },
    { field: "expected_revision", message: t("errors.validation") },
  ] satisfies readonly SettingsRefusalCopy[];

/**
 * The generated `MailEventSettings` fields {@link toTenantMailEventSettings}
 * reads. Naming them against the message
 * type is what makes a proto rename fail here — a restated structural type
 * keeps compiling, and the mapper silently substitutes an empty string for the
 * field it can no longer find.
 */
type RawTenantMailEventSettings = Pick<
  RpcMailEventSettings,
  "enabled" | "fields" | "provider" | "ready" | "revision"
>;

type RawFieldState = Pick<
  RpcMailEventSettings["fields"][number],
  "configured" | "hint" | "name"
>;

type RawMailEventProvider = Pick<
  RpcMailEventProvider,
  "displayName" | "fields" | "id" | "webhookPath"
>;

type RawCredentialField = Pick<
  RpcMailEventProvider["fields"][number],
  "name" | "required" | "secret"
>;

const toTenantMailEventSettings = (
  settings?: RawTenantMailEventSettings
): TenantMailEventSettings => ({
  enabled: Boolean(settings?.enabled),
  fields: (settings?.fields ?? []).map((field: RawFieldState) => ({
    configured: Boolean(field.configured),
    hint: field.hint ?? "",
    name: field.name,
  })),
  provider: settings?.provider?.trim() ?? "",
  ready: Boolean(settings?.ready),
  revision: settings?.revision ?? 0n,
});

const toMailEventProvider = (
  provider: RawMailEventProvider
): MailEventProvider => ({
  displayName: provider.displayName?.trim() || provider.id,
  fields: (provider.fields ?? []).map((field: RawCredentialField) => ({
    name: field.name,
    required: Boolean(field.required),
    secret: Boolean(field.secret),
  })),
  id: provider.id,
  webhookPath: provider.webhookPath ?? "",
});

const requestMailEventProviders = async (
  tenantId: string,
  sessionId: string
): Promise<MailEventProvider[]> => {
  const response = await apiClient.mailEventSettings.listMailEventProviders(
    { tenant: { tenantId } },
    withSessionHeaders(sessionId)
  );

  return (response.providers ?? []).map(toMailEventProvider);
};

const getTenantMailEventSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantMailEventSettingsResult>> => {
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

  cacheTag(tenantMailEventSettingsCacheTag(normalizedTenantId));

  try {
    const response =
      await apiClient.mailEventSettings.getTenantMailEventSettings(
        { tenant: { tenantId: normalizedTenantId } },
        withSessionHeaders(sessionId)
      );

    return {
      ok: true,
      settings: toTenantMailEventSettings(response.settings),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.mail_events.load_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const getTenantMailEventSettings = async (
  tenantId: string,
  locale: Locale
): Promise<TenantMailEventSettingsResult> =>
  settleCachedRead(
    await getTenantMailEventSettingsForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
  );

const listMailEventProvidersForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<MailEventProvidersResult>> => {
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

  cacheTag(tenantMailEventSettingsCacheTag(normalizedTenantId));

  try {
    return {
      ok: true,
      providers: await requestMailEventProviders(normalizedTenantId, sessionId),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.mail_events.load_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/** The providers the server registers, for the provider select. */
export const listMailEventProviders = async (
  tenantId: string,
  locale: Locale
): Promise<MailEventProvidersResult> =>
  settleCachedRead(
    await listMailEventProvidersForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
  );

/**
 * The declaration of the provider a save names, read afresh so the Action
 * checks the submitted fields against what the server registers rather than
 * against what the form claims.
 */
export const getMailEventProvider = async (
  tenantId: string,
  providerId: string,
  locale: Locale
): Promise<MailEventProviderResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const providers = await requestMailEventProviders(
      normalizedTenantId,
      sessionId
    );

    const provider = providers.find((candidate) => candidate.id === providerId);

    return provider
      ? { ok: true, provider }
      : {
          message: t("admin.settings.mail_events.validation.provider_invalid"),
          ok: false,
        };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.mail_events.save_failed"),
        locale,
        mailEventSaveRefusals(t)
      ),
      ok: false,
    };
  }
};

export const updateTenantMailEventSettings = async (
  input: UpdateTenantMailEventSettingsInput,
  locale: Locale
): Promise<UpdateTenantMailEventSettingsResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = input.tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response =
      await apiClient.mailEventSettings.updateTenantMailEventSettings(
        {
          enabled: input.enabled,
          expectedRevision: input.expectedRevision,
          fields: input.fields,
          provider: input.provider,
          tenant: { tenantId: normalizedTenantId },
        },
        await stepUpCallOptions(sessionId)
      );

    return {
      ok: true,
      settings: toTenantMailEventSettings(response.settings),
    };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.mail_events.save_failed"),
        locale,
        mailEventSaveRefusals(t)
      ),
      ok: false,
    };
  }
};
