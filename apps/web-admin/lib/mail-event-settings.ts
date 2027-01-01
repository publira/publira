import type {
  MailEventProvider as RpcMailEventProvider,
  MailEventSettings as RpcMailEventSettings,
} from "@publira/api-client/admin/types";
import {
  RPC_ERROR_REASON,
  RPC_FIELD_VIOLATION_REASON,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import type { ProviderCredentialUpdate } from "@publira/utils/provider-credential-form";

import type { withSessionHeaders } from "./api-client";
import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import type {
  MailEventProvider,
  TenantMailEventSettings,
} from "./mail-event-settings-shared";
import { getMessagesFor } from "./messages";
import type { SettingsRefusalCopy } from "./settings-error";
import {
  secretEncryptionUnavailableCopy,
  settingsRefusal,
} from "./settings-error";
import {
  readSettings,
  requestSettings,
  settleSettingsRead,
} from "./settings-request";
import type {
  SettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";

export interface UpdateTenantMailEventSettingsInput {
  tenantId: string;
  provider: string;
  enabled: boolean;
  fields: ProviderCredentialUpdate[];
  /** {@link TenantMailEventSettings.revision} as the form was rendered with it. */
  expectedRevision: bigint;
}

export type TenantMailEventSettingsResult = SettingsReadResult<{
  settings: TenantMailEventSettings;
}>;

export type UpdateTenantMailEventSettingsResult = SettingsRequestResult<{
  settings: TenantMailEventSettings;
}>;

export type MailEventProvidersResult = SettingsReadResult<{
  providers: MailEventProvider[];
}>;

export type MailEventProviderResult = SettingsRequestResult<{
  provider: MailEventProvider;
}>;

/**
 * Tag the email screen's mail event reads carry, so `updateTag` in the Server
 * Action makes the saved provider and hints visible in the same session instead
 * of leaving the previous public view in the private cache.
 */
export const tenantMailEventSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "mail-event-settings");

const mailEventSaveRefusals = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return [
    await secretEncryptionUnavailableCopy(locale),
    {
      message: t("admin.settings.mail_events.errors.save_conflict"),
      reason: RPC_ERROR_REASON.tenantSettingsChanged,
    },
    {
      field: "provider",
      message: t("admin.settings.mail_events.validation.provider_invalid"),
    },
    {
      field: "fields",
      fieldReason: RPC_FIELD_VIOLATION_REASON.credentialRequired,
      message: t("admin.settings.mail_events.errors.credentials_required"),
    },
    {
      field: "fields",
      fieldReason: RPC_FIELD_VIOLATION_REASON.credentialTooShort,
      message: t("admin.settings.mail_events.errors.credentials_too_short"),
    },
    {
      field: "fields",
      message: t("admin.settings.mail_events.errors.credentials_invalid"),
    },
    { field: "expected_revision", message: t("errors.validation") },
  ] satisfies readonly SettingsRefusalCopy[];
};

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

const requestMailEventProviders = (
  tenantId: string,
  options: ReturnType<typeof withSessionHeaders>
) =>
  apiClient.mailEventSettings.listMailEventProviders(
    { tenant: { tenantId } },
    options
  );

const toMailEventProviders = (response: {
  providers: RawMailEventProvider[];
}) => ({
  providers: (response.providers ?? []).map(toMailEventProvider),
});

const getTenantMailEventSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantMailEventSettingsResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.mail_events.load_failed"),
    request: (options) =>
      apiClient.mailEventSettings.getTenantMailEventSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantMailEventSettingsCacheTag(tenantId)],
    toData: (response) => ({
      settings: toTenantMailEventSettings(response.settings),
    }),
  });
};

export const getTenantMailEventSettings = (
  tenantId: string,
  locale: Locale
): Promise<TenantMailEventSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantMailEventSettingsForSession(tenantId, locale, sessionId)
  );

const listMailEventProvidersForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<MailEventProvidersResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.mail_events.load_failed"),
    request: (options) => requestMailEventProviders(tenantId, options),
    tags: [tenantMailEventSettingsCacheTag(tenantId)],
    toData: toMailEventProviders,
  });
};

/** The providers the server registers, for the provider select. */
export const listMailEventProviders = (
  tenantId: string,
  locale: Locale
): Promise<MailEventProvidersResult> =>
  settleSettingsRead((sessionId) =>
    listMailEventProvidersForSession(tenantId, locale, sessionId)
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
  const t = await getMessagesFor(locale);

  const result = await requestSettings({
    locale,
    failed: t("admin.settings.mail_events.save_failed"),
    refused: async (error) =>
      settingsRefusal(error, await mailEventSaveRefusals(locale)),
    request: (options) => requestMailEventProviders(tenantId, options),
    toData: toMailEventProviders,
  });

  if (!result.ok) {
    return result;
  }

  const provider = result.providers.find(
    (candidate) => candidate.id === providerId
  );

  if (provider) {
    return { ok: true, provider };
  }

  return {
    message: t("admin.settings.mail_events.validation.provider_invalid"),
    ok: false,
  };
};

export const updateTenantMailEventSettings = async (
  input: UpdateTenantMailEventSettingsInput,
  locale: Locale
): Promise<UpdateTenantMailEventSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.mail_events.save_failed"),
    refused: async (error) =>
      settingsRefusal(error, await mailEventSaveRefusals(locale)),
    request: (options) =>
      apiClient.mailEventSettings.updateTenantMailEventSettings(
        {
          enabled: input.enabled,
          expectedRevision: input.expectedRevision,
          fields: input.fields,
          provider: input.provider,
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    stepUp: true,
    toData: (response) => ({
      settings: toTenantMailEventSettings(response.settings),
    }),
  });
};
