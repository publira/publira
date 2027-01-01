import type {
  InboundEmailProvider as RpcInboundEmailProvider,
  TenantInboundEmailSettings as RpcTenantInboundEmailSettings,
} from "@publira/api-client/admin/types";
import {
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import type { ProviderCredentialUpdate } from "@publira/utils/provider-credential-form";

import type { withSessionHeaders } from "./api-client";
import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import type {
  InboundEmailProvider,
  TenantInboundEmailSettings,
} from "./inbound-email-settings-shared";
import { getMessagesFor } from "./messages";
import type { SettingsRefusalCopy } from "./settings-error";
import {
  secretEncryptionUnavailableCopy,
  settingsRefusal,
} from "./settings-error";
import {
  readSettings,
  readSettingsUncached,
  requestSettings,
  settleSettingsRead,
} from "./settings-request";
import type {
  SettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";

export type {
  InboundEmailCredentialField,
  InboundEmailCredentialFieldState,
  InboundEmailProvider,
  TenantInboundEmailSettings,
} from "./inbound-email-settings-shared";

export {
  inboundEmailSettingsStatus,
  inboundReplyAddressPattern,
} from "./inbound-email-settings-shared";

export interface UpdateTenantInboundEmailSettingsInput {
  tenantId: string;
  provider: string;
  enabled: boolean;
  domain: string;
  fields: ProviderCredentialUpdate[];
}

export type TenantInboundEmailSettingsResult = SettingsReadResult<{
  settings: TenantInboundEmailSettings;
}>;

export type TenantInboundEmailReadinessResult = SettingsReadResult<{
  ready: boolean;
}>;

export type UpdateTenantInboundEmailSettingsResult = SettingsRequestResult<
  { settings: TenantInboundEmailSettings },
  {
    /** Set when the server refused the domain as not a domain name. */
    domainInvalid: boolean;
  }
>;

export type InboundEmailProvidersResult = SettingsReadResult<{
  providers: InboundEmailProvider[];
}>;

export type InboundEmailProviderResult = SettingsRequestResult<{
  provider: InboundEmailProvider;
}>;

/**
 * Tag the email screen's inbound email reads carry, so `updateTag` in the
 * Server Action makes the saved domain and hints visible in the same session
 * instead of leaving the previous public view in the private cache.
 */
export const tenantInboundEmailSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "inbound-email-settings");

const inboundEmailSaveRefusals = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return [
    await secretEncryptionUnavailableCopy(locale),
    {
      field: "provider",
      message: t("admin.settings.inbound_email.validation.provider_invalid"),
    },
    {
      field: "fields",
      fieldReason: RPC_FIELD_VIOLATION_REASON.credentialRequired,
      message: t("admin.settings.inbound_email.errors.credentials_required"),
    },
    {
      field: "fields",
      fieldReason: RPC_FIELD_VIOLATION_REASON.credentialTooShort,
      message: t("admin.settings.inbound_email.errors.credentials_too_short"),
    },
    {
      field: "fields",
      message: t("admin.settings.inbound_email.errors.credentials_invalid"),
    },
  ] satisfies readonly SettingsRefusalCopy[];
};

/**
 * The generated `TenantInboundEmailSettings` fields
 * {@link toTenantInboundEmailSettings} reads. Naming them against the message
 * type is what makes a proto rename fail here — a restated structural type
 * keeps compiling, and the mapper silently substitutes an empty string for the
 * field it can no longer find.
 */
type RawTenantInboundEmailSettings = Pick<
  RpcTenantInboundEmailSettings,
  "domain" | "enabled" | "fields" | "provider" | "ready"
>;

type RawFieldState = Pick<
  RpcTenantInboundEmailSettings["fields"][number],
  "configured" | "hint" | "name"
>;

type RawInboundEmailProvider = Pick<
  RpcInboundEmailProvider,
  "displayName" | "fields" | "id" | "webhookPath"
>;

type RawCredentialField = Pick<
  RpcInboundEmailProvider["fields"][number],
  "name" | "required" | "secret"
>;

const toTenantInboundEmailSettings = (
  settings?: RawTenantInboundEmailSettings
): TenantInboundEmailSettings => ({
  domain: settings?.domain?.trim() ?? "",
  enabled: Boolean(settings?.enabled),
  fields: (settings?.fields ?? []).map((field: RawFieldState) => ({
    configured: Boolean(field.configured),
    hint: field.hint ?? "",
    name: field.name,
  })),
  provider: settings?.provider?.trim() ?? "",
  ready: Boolean(settings?.ready),
});

const toInboundEmailProvider = (
  provider: RawInboundEmailProvider
): InboundEmailProvider => ({
  displayName: provider.displayName?.trim() || provider.id,
  fields: (provider.fields ?? []).map((field: RawCredentialField) => ({
    name: field.name,
    required: Boolean(field.required),
    secret: Boolean(field.secret),
  })),
  id: provider.id,
  webhookPath: provider.webhookPath ?? "",
});

const requestInboundEmailProviders = (
  tenantId: string,
  options: ReturnType<typeof withSessionHeaders>
) =>
  apiClient.inboundEmailSettings.listInboundEmailProviders(
    { tenant: { tenantId } },
    options
  );

const toInboundEmailProviders = (response: {
  providers: RawInboundEmailProvider[];
}) => ({
  providers: (response.providers ?? []).map(toInboundEmailProvider),
});

const getTenantInboundEmailSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantInboundEmailSettingsResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.inbound_email.load_failed"),
    request: (options) =>
      apiClient.inboundEmailSettings.getTenantInboundEmailSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantInboundEmailSettingsCacheTag(tenantId)],
    toData: (response) => ({
      settings: toTenantInboundEmailSettings(response.settings),
    }),
  });
};

export const getTenantInboundEmailSettings = (
  tenantId: string,
  locale: Locale
): Promise<TenantInboundEmailSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantInboundEmailSettingsForSession(tenantId, locale, sessionId)
  );

/**
 * Whether the tenant's inbound email is ready now, read outside any cache.
 *
 * `publira worker` reads the settings afresh when it mails an answer and names
 * the `Reply-To` from them, so a screen telling staff where the reader's reply
 * will come back has to read them as fresh. The private entry of
 * {@link getTenantInboundEmailSettings} lives in the router cache of the
 * browser that filled it, and `updateTag` from another administrator's save
 * never reaches it.
 */
export const getTenantInboundEmailReadiness = async (
  tenantId: string,
  locale: Locale
): Promise<TenantInboundEmailReadinessResult> => {
  const t = await getMessagesFor(locale);

  return readSettingsUncached({
    locale,
    failed: t("admin.settings.inbound_email.load_failed"),
    request: (options) =>
      apiClient.inboundEmailSettings.getTenantInboundEmailSettings(
        { tenant: { tenantId } },
        options
      ),
    toData: (response) => ({ ready: Boolean(response.settings?.ready) }),
  });
};

const listInboundEmailProvidersForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<InboundEmailProvidersResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.inbound_email.load_failed"),
    request: (options) => requestInboundEmailProviders(tenantId, options),
    tags: [tenantInboundEmailSettingsCacheTag(tenantId)],
    toData: toInboundEmailProviders,
  });
};

/** The providers the server registers, for the provider select. */
export const listInboundEmailProviders = (
  tenantId: string,
  locale: Locale
): Promise<InboundEmailProvidersResult> =>
  settleSettingsRead((sessionId) =>
    listInboundEmailProvidersForSession(tenantId, locale, sessionId)
  );

/**
 * The declaration of the provider a save names, read afresh so the Action
 * checks the submitted fields against what the server registers rather than
 * against what the form claims.
 */
export const getInboundEmailProvider = async (
  tenantId: string,
  providerId: string,
  locale: Locale
): Promise<InboundEmailProviderResult> => {
  const t = await getMessagesFor(locale);

  const result = await requestSettings({
    locale,
    failed: t("admin.settings.inbound_email.save_failed"),
    refused: async (error) =>
      settingsRefusal(error, await inboundEmailSaveRefusals(locale)),
    request: (options) => requestInboundEmailProviders(tenantId, options),
    toData: toInboundEmailProviders,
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
    message: t("admin.settings.inbound_email.validation.provider_invalid"),
    ok: false,
  };
};

export const updateTenantInboundEmailSettings = async (
  input: UpdateTenantInboundEmailSettingsInput,
  locale: Locale
): Promise<UpdateTenantInboundEmailSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.inbound_email.save_failed"),
    refused: async (error) => {
      if (
        rpcErrorDisposition(error) === "invalid-argument" &&
        rpcErrorHasFieldViolation(error, "domain")
      ) {
        return {
          domainInvalid: true,
          message: t("errors.validation"),
        };
      }

      return settingsRefusal(error, await inboundEmailSaveRefusals(locale));
    },
    request: (options) =>
      apiClient.inboundEmailSettings.updateTenantInboundEmailSettings(
        {
          domain: input.domain,
          enabled: input.enabled,
          fields: input.fields,
          provider: input.provider,
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    stepUp: true,
    toData: (response) => ({
      settings: toTenantInboundEmailSettings(response.settings),
    }),
  });
};
