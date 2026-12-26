import type {
  InboundEmailProvider as RpcInboundEmailProvider,
  TenantInboundEmailSettings as RpcTenantInboundEmailSettings,
} from "@publira/api-client/admin/types";
import {
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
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
  InboundEmailProvider,
  TenantInboundEmailSettings,
} from "./inbound-email-settings-shared";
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

export type TenantInboundEmailSettingsResult =
  | { ok: true; settings: TenantInboundEmailSettings }
  | {
      ok: false;
      message: string;
      /**
       * The API rejected the session while reading the settings — the page
       * raises the login redirect. The update path throws instead, so only
       * {@link getTenantInboundEmailSettings} ever sets it.
       */
      requiresSignIn?: boolean;
    };

export type TenantInboundEmailReadinessResult =
  | { ok: true; ready: boolean }
  | { ok: false; message: string; requiresSignIn: boolean };

export type UpdateTenantInboundEmailSettingsResult =
  | { ok: true; settings: TenantInboundEmailSettings }
  | {
      ok: false;
      message: string;
      /** Set when the server refused the domain as not a domain name. */
      domainInvalid?: boolean;
    };

export type InboundEmailProvidersResult =
  | { ok: true; providers: InboundEmailProvider[] }
  | { ok: false; message: string; requiresSignIn?: boolean };

export type InboundEmailProviderResult =
  | { ok: true; provider: InboundEmailProvider }
  | { ok: false; message: string };

/**
 * Tag the email screen's inbound email reads carry, so `updateTag` in the
 * Server Action makes the saved domain and hints visible in the same session
 * instead of leaving the previous public view in the private cache.
 */
export const tenantInboundEmailSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "inbound-email-settings");

const inboundEmailSaveRefusals = (t: AdminMessageAccessor) =>
  [
    secretEncryptionUnavailableCopy(t),
    {
      field: "provider",
      message: t("admin.settings.inbound_email.validation.provider_invalid"),
    },
    {
      field: "fields",
      fieldReason: RPC_FIELD_VIOLATION_REASON.credentialRequired,
      message: t(
        "admin.settings.inbound_email.validation.credentials_required"
      ),
    },
    {
      field: "fields",
      fieldReason: RPC_FIELD_VIOLATION_REASON.credentialTooShort,
      message: t(
        "admin.settings.inbound_email.validation.credentials_too_short"
      ),
    },
    {
      field: "fields",
      message: t("admin.settings.inbound_email.validation.credentials_invalid"),
    },
  ] satisfies readonly SettingsRefusalCopy[];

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

const requestInboundEmailProviders = async (
  tenantId: string,
  sessionId: string
): Promise<InboundEmailProvider[]> => {
  const response =
    await apiClient.inboundEmailSettings.listInboundEmailProviders(
      { tenant: { tenantId } },
      withSessionHeaders(sessionId)
    );

  return (response.providers ?? []).map(toInboundEmailProvider);
};

const getTenantInboundEmailSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<TenantInboundEmailSettingsResult>> => {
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

  cacheTag(tenantInboundEmailSettingsCacheTag(normalizedTenantId));

  try {
    const response =
      await apiClient.inboundEmailSettings.getTenantInboundEmailSettings(
        { tenant: { tenantId: normalizedTenantId } },
        withSessionHeaders(sessionId)
      );

    return {
      ok: true,
      settings: toTenantInboundEmailSettings(response.settings),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.inbound_email.load_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const getTenantInboundEmailSettings = async (
  tenantId: string,
  locale: Locale
): Promise<TenantInboundEmailSettingsResult> =>
  settleCachedRead(
    await getTenantInboundEmailSettingsForSession(
      tenantId,
      locale,
      await getAccessToken()
    )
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
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: !sessionId,
    };
  }

  try {
    const response =
      await apiClient.inboundEmailSettings.getTenantInboundEmailSettings(
        { tenant: { tenantId: normalizedTenantId } },
        withSessionHeaders(sessionId)
      );

    return { ok: true, ready: Boolean(response.settings?.ready) };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.inbound_email.load_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
    };
  }
};

const listInboundEmailProvidersForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<InboundEmailProvidersResult>> => {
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

  cacheTag(tenantInboundEmailSettingsCacheTag(normalizedTenantId));

  try {
    return {
      ok: true,
      providers: await requestInboundEmailProviders(
        normalizedTenantId,
        sessionId
      ),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.inbound_email.load_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/** The providers the server registers, for the provider select. */
export const listInboundEmailProviders = async (
  tenantId: string,
  locale: Locale
): Promise<InboundEmailProvidersResult> =>
  settleCachedRead(
    await listInboundEmailProvidersForSession(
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
export const getInboundEmailProvider = async (
  tenantId: string,
  providerId: string,
  locale: Locale
): Promise<InboundEmailProviderResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  const normalizedTenantId = tenantId.trim();

  if (!normalizedTenantId || !sessionId) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const providers = await requestInboundEmailProviders(
      normalizedTenantId,
      sessionId
    );

    const provider = providers.find((candidate) => candidate.id === providerId);

    return provider
      ? { ok: true, provider }
      : {
          message: t(
            "admin.settings.inbound_email.validation.provider_invalid"
          ),
          ok: false,
        };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.inbound_email.save_failed"),
        locale,
        inboundEmailSaveRefusals(t)
      ),
      ok: false,
    };
  }
};

export const updateTenantInboundEmailSettings = async (
  input: UpdateTenantInboundEmailSettingsInput,
  locale: Locale
): Promise<UpdateTenantInboundEmailSettingsResult> => {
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
      await apiClient.inboundEmailSettings.updateTenantInboundEmailSettings(
        {
          domain: input.domain,
          enabled: input.enabled,
          fields: input.fields,
          provider: input.provider,
          tenant: { tenantId: normalizedTenantId },
        },
        await stepUpCallOptions(sessionId)
      );

    return {
      ok: true,
      settings: toTenantInboundEmailSettings(response.settings),
    };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    if (
      rpcErrorDisposition(error) === "invalid-argument" &&
      rpcErrorHasFieldViolation(error, "domain")
    ) {
      return {
        domainInvalid: true,
        message: t("errors.validation"),
        ok: false,
      };
    }

    return {
      message: settingsFailureMessage(
        error,
        t("admin.settings.inbound_email.save_failed"),
        locale,
        inboundEmailSaveRefusals(t)
      ),
      ok: false,
    };
  }
};
