import type { ListTenantPaymentProvidersResponse } from "@publira/api-client/admin/payment";
import type {
  PaymentProvider as RpcPaymentProvider,
  TenantPaymentProviderSettings as RpcTenantPaymentProviderSettings,
} from "@publira/api-client/admin/types";
import {
  RPC_ERROR_REASON,
  RPC_FIELD_VIOLATION_REASON,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import type { ProviderCredentialUpdate } from "@publira/utils/provider-credential-form";
import { cacheLife } from "next/cache";

import type { withSessionHeaders } from "./api-client";
import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import { getMessagesFor } from "./messages";
import type {
  PaymentProvider,
  TenantPaymentProviders,
} from "./payment-settings-shared";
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

export type {
  PaymentCredentialField,
  PaymentCredentialFieldState,
  PaymentProvider,
  TenantPaymentProviderSettings,
  TenantPaymentProviders,
} from "./payment-settings-shared";

export type TenantPaymentProvidersResult = SettingsReadResult<{
  held: TenantPaymentProviders;
}>;

export type UpsertTenantPaymentProviderResult = SettingsRequestResult<{
  held: TenantPaymentProviders;
}>;

export type RemoveTenantPaymentProviderResult = SettingsRequestResult<{
  held: TenantPaymentProviders;
  /** The tenant still holds the provider, removed, rather than deleted. */
  retired: boolean;
}>;

export type PaymentProvidersResult = SettingsReadResult<{
  providers: PaymentProvider[];
}>;

export type PaymentProviderResult = SettingsRequestResult<{
  provider: PaymentProvider;
}>;

/**
 * Tag the payments screen's cached reads carry, so `updateTag` in the Server
 * Action makes the saved flags and hints visible in the same session instead of
 * leaving the previous public view in the private cache.
 */
export const tenantPaymentSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "payment-settings");

const paymentSaveRefusals = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return [
    await secretEncryptionUnavailableCopy(locale),
    {
      message: t("admin.settings.payment.errors.currency_locked"),
      reason: RPC_ERROR_REASON.tenantCurrencyLocked,
    },
    {
      field: "provider",
      message: t("admin.settings.payment.validation.provider_invalid"),
    },
    {
      field: "currency",
      message: t("admin.settings.payment.validation.currency_invalid"),
    },
    {
      field: "fields",
      fieldReason: RPC_FIELD_VIOLATION_REASON.credentialRequired,
      message: t("admin.settings.payment.errors.credentials_required"),
    },
    {
      field: "fields",
      message: t("admin.settings.payment.errors.credentials_invalid"),
    },
  ] satisfies readonly SettingsRefusalCopy[];
};

const paymentRemoveRefusals = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return [
    {
      disposition: "not-found",
      field: "provider",
      message: t("admin.settings.payment.errors.provider_not_held"),
    },
  ] satisfies readonly SettingsRefusalCopy[];
};

type RawFieldState = Pick<
  RpcTenantPaymentProviderSettings["fields"][number],
  "configured" | "hint" | "name"
>;

type RawPaymentProvider = Pick<
  RpcPaymentProvider,
  | "currencies"
  | "displayName"
  | "fields"
  | "id"
  | "subscriptions"
  | "webhookPath"
>;

type RawTenantPaymentProviderSettings = Pick<
  RpcTenantPaymentProviderSettings,
  "enabled" | "fields" | "provider" | "ready" | "retired"
>;

/**
 * What every read and write of the providers a tenant holds answers: the
 * upsert and the removal answer the same fields as the list.
 */
type RawTenantPaymentProviders = Pick<
  ListTenantPaymentProvidersResponse,
  "currency" | "currencyLocked"
> & { providers: RawTenantPaymentProviderSettings[] };

type RawCredentialField = Pick<
  RpcPaymentProvider["fields"][number],
  "name" | "public" | "required" | "secret"
>;

const toFieldStates = (fields: readonly RawFieldState[] = []) =>
  fields.map((field) => ({
    configured: Boolean(field.configured),
    hint: field.hint ?? "",
    name: field.name,
  }));

const toTenantPaymentProviders = (
  response: RawTenantPaymentProviders
): TenantPaymentProviders => ({
  currency: response.currency?.trim() ?? "",
  currencyLocked: Boolean(response.currencyLocked),
  providers: (response.providers ?? []).map((settings) => ({
    enabled: Boolean(settings.enabled),
    fields: toFieldStates(settings.fields),
    provider: settings.provider?.trim() ?? "",
    ready: Boolean(settings.ready),
    retired: Boolean(settings.retired),
  })),
});

const toPaymentProvider = (provider: RawPaymentProvider): PaymentProvider => ({
  currencies: [...(provider.currencies ?? [])],
  displayName: provider.displayName?.trim() || provider.id,
  fields: (provider.fields ?? []).map((field: RawCredentialField) => ({
    name: field.name,
    public: Boolean(field.public),
    required: Boolean(field.required),
    secret: Boolean(field.secret),
  })),
  id: provider.id,
  subscriptions: Boolean(provider.subscriptions),
  webhookPath: provider.webhookPath ?? "",
});

const requestPaymentProviders = (
  tenantId: string,
  options: ReturnType<typeof withSessionHeaders>
) =>
  apiClient.paymentSettings.listPaymentProviders(
    { tenant: { tenantId } },
    options
  );

const toPaymentProviders = (response: { providers: RawPaymentProvider[] }) => ({
  providers: (response.providers ?? []).map(toPaymentProvider),
});

const listTenantPaymentProvidersForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantPaymentProvidersResult>> => {
  "use cache: private";
  // The currency of a tenant that has saved none is the platform's default,
  // which publira server and publiractl change without this app, and the
  // currency locks once a reader buys on the storefront, so a browser asks
  // again once its copy is a minute old.
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.payment.load_failed"),
    request: (options) =>
      apiClient.paymentSettings.listTenantPaymentProviders(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantPaymentSettingsCacheTag(tenantId)],
    toData: (response) => ({ held: toTenantPaymentProviders(response) }),
  });
};

/** Every payment provider the tenant holds, removed ones included. */
export const listTenantPaymentProviders = (
  tenantId: string,
  locale: Locale
): Promise<TenantPaymentProvidersResult> =>
  settleSettingsRead((sessionId) =>
    listTenantPaymentProvidersForSession(tenantId, locale, sessionId)
  );

const listPaymentProvidersForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<PaymentProvidersResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.payment.load_failed"),
    request: (options) => requestPaymentProviders(tenantId, options),
    tags: [tenantPaymentSettingsCacheTag(tenantId)],
    toData: toPaymentProviders,
  });
};

/** The providers the server registers, for the provider select. */
export const listPaymentProviders = (
  tenantId: string,
  locale: Locale
): Promise<PaymentProvidersResult> =>
  settleSettingsRead((sessionId) =>
    listPaymentProvidersForSession(tenantId, locale, sessionId)
  );

/**
 * The declaration of the provider a save names, read afresh so the Action
 * checks the submitted fields against what the server registers rather than
 * against what the form claims.
 */
export const getPaymentProvider = async (
  tenantId: string,
  providerId: string,
  locale: Locale
): Promise<PaymentProviderResult> => {
  const t = await getMessagesFor(locale);

  const result = await requestSettings({
    locale,
    failed: t("admin.settings.payment.save_failed"),
    refused: async (error) =>
      settingsRefusal(error, await paymentSaveRefusals(locale)),
    request: (options) => requestPaymentProviders(tenantId, options),
    toData: toPaymentProviders,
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
    message: t("admin.settings.payment.validation.provider_invalid"),
    ok: false,
  };
};

/** Adds `input.provider` beside the others, or saves the one the tenant holds. */
export const upsertTenantPaymentProvider = async (
  input: {
    tenantId: string;
    provider: string;
    enabled: boolean;
    fields: ProviderCredentialUpdate[];
    /** The currency to sell in; empty keeps the stored one. */
    currency: string;
  },
  locale: Locale
): Promise<UpsertTenantPaymentProviderResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.payment.save_failed"),
    refused: async (error) =>
      settingsRefusal(error, await paymentSaveRefusals(locale)),
    request: (options) =>
      apiClient.paymentSettings.upsertTenantPaymentProvider(
        {
          currency: input.currency,
          enabled: input.enabled,
          fields: input.fields,
          provider: input.provider,
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    stepUp: true,
    toData: (response) => ({ held: toTenantPaymentProviders(response) }),
  });
};

/**
 * Removes a provider the tenant holds: the first time it is kept, removed, for
 * what it already took, and again it is deleted once nothing it sold in the
 * last year can still be refunded.
 */
export const removeTenantPaymentProvider = async (
  input: { tenantId: string; provider: string },
  locale: Locale
): Promise<RemoveTenantPaymentProviderResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.payment.remove_failed"),
    refused: async (error) =>
      settingsRefusal(error, await paymentRemoveRefusals(locale)),
    request: (options) =>
      apiClient.paymentSettings.removeTenantPaymentProvider(
        { provider: input.provider, tenant: { tenantId: input.tenantId } },
        options
      ),
    toData: (response) => ({
      held: toTenantPaymentProviders(response),
      retired: Boolean(response.retired),
    }),
  });
};
