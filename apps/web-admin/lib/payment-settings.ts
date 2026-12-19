import type { ListTenantPaymentProvidersResponse } from "@publira/api-client/admin/payment";
import type {
  PaymentProvider as RpcPaymentProvider,
  TenantPaymentProviderSettings as RpcTenantPaymentProviderSettings,
  TenantPaymentSettings as RpcTenantPaymentSettings,
} from "@publira/api-client/admin/types";
import {
  Code,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorCode,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import {
  isUnauthenticatedError,
  rethrowUnauthenticatedRpcError,
} from "./admin-auth-shared";
import { apiClient, withSessionHeaders } from "./api";
import type { CachedRead } from "./cached-read";
import { OUTSIDE_CHANGE_CACHE_LIFE, settleCachedRead } from "./cached-read";
import { getMessagesFor } from "./messages";
import type {
  PaymentProvider,
  TenantPaymentProviders,
  TenantPaymentSettings,
} from "./payment-settings-shared";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { getAccessToken } from "./session";
import type { SettingsRefusalCopy } from "./settings-error";
import {
  secretEncryptionUnavailableCopy,
  settingsFailureMessage,
} from "./settings-error";
import { stepUpCallOptions } from "./step-up";

export type {
  PaymentCredentialField,
  PaymentCredentialFieldState,
  PaymentProvider,
  TenantPaymentProviderSettings,
  TenantPaymentProviders,
  TenantPaymentSettings,
} from "./payment-settings-shared";

export {
  emptyTenantPaymentSettings,
  paymentSettingsStatus,
} from "./payment-settings-shared";

/** A change to one credential field; `value` is read only on a replace. */
export interface PaymentCredentialFieldUpdate {
  name: string;
  mode: number;
  value: string;
}

export interface UpdateTenantPaymentSettingsInput {
  tenantId: string;
  provider: string;
  enabled: boolean;
  fields: PaymentCredentialFieldUpdate[];
  /** The currency to sell in; empty keeps the stored one. */
  currency: string;
}

export interface UpsertTenantPaymentProviderInput {
  tenantId: string;
  provider: string;
  enabled: boolean;
  fields: PaymentCredentialFieldUpdate[];
  /** The currency to sell in; empty keeps the stored one. */
  currency: string;
}

export type TenantPaymentProvidersResult =
  | { ok: true; held: TenantPaymentProviders }
  | {
      ok: false;
      message: string;
      requiresSignIn?: boolean;
      /**
       * The server is of the release before the one that holds more than one
       * provider, which answers the single-provider settings alone.
       */
      unsupported?: boolean;
    };

export type RemoveTenantPaymentProviderResult =
  | {
      ok: true;
      held: TenantPaymentProviders;
      /** The tenant still holds the provider, removed, rather than deleted. */
      retired: boolean;
    }
  | { ok: false; message: string };

export type TenantPaymentSettingsResult =
  | { ok: true; settings: TenantPaymentSettings }
  | {
      ok: false;
      message: string;
      /**
       * The API rejected the session while reading the settings — the page
       * raises the login redirect. The update path throws instead, so only
       * {@link getTenantPaymentSettings} ever sets it.
       */
      requiresSignIn?: boolean;
    };

export type PaymentProvidersResult =
  | { ok: true; providers: PaymentProvider[] }
  | { ok: false; message: string; requiresSignIn?: boolean };

export type PaymentProviderResult =
  | { ok: true; provider: PaymentProvider }
  | { ok: false; message: string };

/**
 * Tag the payments screen's cached reads carry, so `updateTag` in the Server
 * Action makes the saved flags and hints visible in the same session instead of
 * leaving the previous public view in the private cache.
 */
export const tenantPaymentSettingsCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:payment-settings`;

const paymentSaveRefusals = [
  secretEncryptionUnavailableCopy,
  {
    key: "admin.settings.payment.currency_locked",
    reason: RPC_ERROR_REASON.tenantCurrencyLocked,
  },
  {
    field: "provider",
    key: "admin.settings.payment.validation.provider_invalid",
  },
  {
    field: "currency",
    key: "admin.settings.payment.validation.currency_invalid",
  },
  {
    field: "fields",
    fieldReason: RPC_FIELD_VIOLATION_REASON.credentialRequired,
    key: "admin.settings.payment.validation.credentials_required",
  },
  {
    field: "fields",
    key: "admin.settings.payment.validation.credentials_invalid",
  },
] satisfies readonly SettingsRefusalCopy[];

const paymentRemoveRefusals = [
  {
    disposition: "not-found",
    field: "provider",
    key: "admin.settings.payment.validation.provider_not_held",
  },
] satisfies readonly SettingsRefusalCopy[];

/** The generated `TenantPaymentSettings` fields {@link toTenantPaymentSettings} reads. */
type RawTenantPaymentSettings = Pick<
  RpcTenantPaymentSettings,
  "currency" | "currencyLocked" | "enabled" | "fields" | "provider" | "ready"
>;

type RawFieldState = Pick<
  RpcTenantPaymentSettings["fields"][number],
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

const toTenantPaymentSettings = (
  settings?: RawTenantPaymentSettings
): TenantPaymentSettings => ({
  currency: settings?.currency?.trim() ?? "",
  currencyLocked: Boolean(settings?.currencyLocked),
  enabled: Boolean(settings?.enabled),
  fields: toFieldStates(settings?.fields),
  provider: settings?.provider?.trim() ?? "",
  ready: Boolean(settings?.ready),
});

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

const requestPaymentProviders = async (
  tenantId: string,
  sessionId: string
): Promise<PaymentProvider[]> => {
  const response = await apiClient.paymentSettings.listPaymentProviders(
    { tenant: { tenantId } },
    withSessionHeaders(sessionId)
  );

  return (response.providers ?? []).map(toPaymentProvider);
};

const listTenantPaymentProvidersForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantPaymentProvidersResult>> => {
  "use cache: private";
  // As for the single-provider settings: the default currency and its lock
  // change without this app.
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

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

  cacheTag(tenantPaymentSettingsCacheTag(normalizedTenantId));

  try {
    const response = await apiClient.paymentSettings.listTenantPaymentProviders(
      { tenant: { tenantId: normalizedTenantId } },
      withSessionHeaders(sessionId)
    );

    return { held: toTenantPaymentProviders(response), ok: true };
  } catch (error) {
    dropFailedCacheEntry();

    // The previous release's server has no such RPC, and an install may run
    // it beside this console while it upgrades.
    if (rpcErrorCode(error) === Code.Unimplemented) {
      return {
        message: t("admin.settings.payment.load_failed"),
        ok: false,
        unsupported: true,
      };
    }

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.payment.load_failed"),
        locale,
        t
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/** Every payment provider the tenant holds, removed ones included. */
export const listTenantPaymentProviders = async (
  tenantId: string,
  locale: Locale
): Promise<TenantPaymentProvidersResult> =>
  settleCachedRead(
    await listTenantPaymentProvidersForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
  );

const getTenantPaymentSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantPaymentSettingsResult>> => {
  "use cache: private";
  // The currency of a tenant that has saved no settings is the platform's
  // default, which publira server and publiractl change without this app, and
  // the currency locks once a reader buys on the storefront, so a browser asks
  // again once its copy is a minute old.
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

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

  cacheTag(tenantPaymentSettingsCacheTag(normalizedTenantId));

  try {
    const response = await apiClient.paymentSettings.getTenantPaymentSettings(
      {
        tenant: { tenantId: normalizedTenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      ok: true,
      settings: toTenantPaymentSettings(response.settings),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.payment.load_failed"),
        locale,
        t
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const getTenantPaymentSettings = async (
  tenantId: string,
  locale: Locale
): Promise<TenantPaymentSettingsResult> =>
  settleCachedRead(
    await getTenantPaymentSettingsForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
  );

const listPaymentProvidersForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<PaymentProvidersResult>> => {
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

  cacheTag(tenantPaymentSettingsCacheTag(normalizedTenantId));

  try {
    return {
      ok: true,
      providers: await requestPaymentProviders(normalizedTenantId, sessionId),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.payment.load_failed"),
        locale,
        t
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/** The providers the server registers, for the provider select. */
export const listPaymentProviders = async (
  tenantId: string,
  locale: Locale
): Promise<PaymentProvidersResult> =>
  settleCachedRead(
    await listPaymentProvidersForSession(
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
export const getPaymentProvider = async (
  tenantId: string,
  providerId: string,
  locale: Locale
): Promise<PaymentProviderResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const providers = await requestPaymentProviders(
      normalizedTenantId,
      sessionId
    );

    const provider = providers.find((candidate) => candidate.id === providerId);

    return provider
      ? { ok: true, provider }
      : {
          message: t("admin.settings.payment.validation.provider_invalid"),
          ok: false,
        };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.payment.save_failed"),
        locale,
        t,
        paymentSaveRefusals
      ),
      ok: false,
    };
  }
};

export const updateTenantPaymentSettings = async (
  input: UpdateTenantPaymentSettingsInput,
  locale: Locale
): Promise<TenantPaymentSettingsResult> => {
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
      await apiClient.paymentSettings.updateTenantPaymentSettings(
        {
          currency: input.currency,
          enabled: input.enabled,
          fields: input.fields,
          provider: input.provider,
          tenant: { tenantId: normalizedTenantId },
        },
        await stepUpCallOptions(sessionId)
      );

    return {
      ok: true,
      settings: toTenantPaymentSettings(response.settings),
    };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.payment.save_failed"),
        locale,
        t,
        paymentSaveRefusals
      ),
      ok: false,
    };
  }
};

/** Adds `input.provider` beside the others, or saves the one the tenant holds. */
export const upsertTenantPaymentProvider = async (
  input: UpsertTenantPaymentProviderInput,
  locale: Locale
): Promise<TenantPaymentProvidersResult> => {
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
      await apiClient.paymentSettings.upsertTenantPaymentProvider(
        {
          currency: input.currency,
          enabled: input.enabled,
          fields: input.fields,
          provider: input.provider,
          tenant: { tenantId: normalizedTenantId },
        },
        await stepUpCallOptions(sessionId)
      );

    return { held: toTenantPaymentProviders(response), ok: true };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.payment.save_failed"),
        locale,
        t,
        paymentSaveRefusals
      ),
      ok: false,
    };
  }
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
      await apiClient.paymentSettings.removeTenantPaymentProvider(
        { provider: input.provider, tenant: { tenantId: normalizedTenantId } },
        withSessionHeaders(sessionId)
      );

    return {
      held: toTenantPaymentProviders(response),
      ok: true,
      retired: Boolean(response.retired),
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.payment.remove_failed"),
        locale,
        t,
        paymentRemoveRefusals
      ),
      ok: false,
    };
  }
};
