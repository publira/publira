import {
  GoogleTagConsentMode as RpcGoogleTagConsentMode,
  GoogleTagServingMode as RpcGoogleTagServingMode,
} from "@publira/api-client/admin/types";
import type { TenantAnalyticsSettings as RpcTenantAnalyticsSettings } from "@publira/api-client/admin/types";
import { rpcErrorHasFieldViolation } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import { findEnumValue } from "@publira/utils/enum-table";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { getMessagesFor } from "./messages";
import {
  readSettings,
  requestSettings,
  settleSettingsRead,
} from "./settings-request";
import type {
  SettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";
import type {
  GoogleTagConsentMode,
  GoogleTagServingMode,
  TenantAnalyticsSettings,
} from "./tenant-analytics-settings-shared";

export interface UpdateTenantAnalyticsSettingsInput {
  tenantId: string;
  settings: Omit<TenantAnalyticsSettings, "gatewayPath">;
  /** Replaces the gateway path, after which the old one no longer answers. */
  regenerateGatewayPath: boolean;
}

export type TenantAnalyticsSettingsField =
  | "consentMode"
  | "ga4MeasurementId"
  | "gtmContainerId"
  | "serverContainerUrl"
  | "servingMode";

export type TenantAnalyticsSettingsFieldErrors = Partial<
  Record<TenantAnalyticsSettingsField, string>
>;

export type GetTenantAnalyticsSettingsResult = SettingsReadResult<{
  settings: TenantAnalyticsSettings;
}>;

export type UpdateTenantAnalyticsSettingsResult = SettingsRequestResult<
  { settings: TenantAnalyticsSettings },
  {
    fieldErrors: TenantAnalyticsSettingsFieldErrors;
  }
>;

export const tenantAnalyticsSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "console-analytics-settings");

type RawTenantAnalyticsSettings = Pick<
  RpcTenantAnalyticsSettings,
  | "consentMode"
  | "enforceScriptCsp"
  | "gatewayPath"
  | "ga4MeasurementId"
  | "gtmContainerId"
  | "serverContainerUrl"
  | "servingMode"
>;

const SERVING_MODE_ENUM: Record<GoogleTagServingMode, RpcGoogleTagServingMode> =
  {
    gateway: RpcGoogleTagServingMode.GATEWAY,
    google: RpcGoogleTagServingMode.GOOGLE,
    server_container: RpcGoogleTagServingMode.SERVER_CONTAINER,
  };

const CONSENT_MODE_ENUM: Record<GoogleTagConsentMode, RpcGoogleTagConsentMode> =
  {
    external: RpcGoogleTagConsentMode.EXTERNAL,
    not_required: RpcGoogleTagConsentMode.NOT_REQUIRED,
    opt_in: RpcGoogleTagConsentMode.OPT_IN,
  };

/**
 * `GOOGLE_TAG_SERVING_MODE_UNSPECIFIED` names no mode, so it resolves to
 * nothing rather than to `google`: the API never answers it on a read, and
 * reporting it as Google's own servers would put a mode in front of the
 * operator that the tenant may not have chosen.
 */
const toServingMode = (
  mode: RpcGoogleTagServingMode | undefined
): GoogleTagServingMode | undefined => findEnumValue(SERVING_MODE_ENUM, mode);

/**
 * `GOOGLE_TAG_CONSENT_MODE_UNSPECIFIED` resolves to nothing, as an unspecified
 * serving mode does: the API never answers it on a read.
 */
const toConsentMode = (
  mode: RpcGoogleTagConsentMode | undefined
): GoogleTagConsentMode | undefined => findEnumValue(CONSENT_MODE_ENUM, mode);

const toTenantAnalyticsSettings = (
  settings: RawTenantAnalyticsSettings | undefined
): TenantAnalyticsSettings | undefined => {
  const consentMode = toConsentMode(settings?.consentMode);
  const servingMode = toServingMode(settings?.servingMode);

  if (consentMode === undefined || servingMode === undefined) {
    return;
  }

  return {
    consentMode,
    servingMode,
    enforceScriptCsp: settings?.enforceScriptCsp,
    ga4MeasurementId: settings?.ga4MeasurementId ?? "",
    gatewayPath: settings?.gatewayPath ?? "",
    gtmContainerId: settings?.gtmContainerId ?? "",
    serverContainerUrl: settings?.serverContainerUrl ?? "",
  };
};

const getTenantAnalyticsSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetTenantAnalyticsSettingsResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.google_tag.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantAnalyticsSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantAnalyticsSettingsCacheTag(tenantId)],
    toData: (response) => {
      const settings = toTenantAnalyticsSettings(response.settings);

      if (settings === undefined) {
        return;
      }

      return { settings };
    },
  });
};

export const getTenantAnalyticsSettings = (
  tenantId: string,
  locale: Locale
): Promise<GetTenantAnalyticsSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantAnalyticsSettingsForSession(tenantId, locale, sessionId)
  );

/** The fields the API refused, in the words the form uses for them. */
const refusedFieldErrors = async (
  cause: unknown,
  input: UpdateTenantAnalyticsSettingsInput,
  locale: Locale
): Promise<TenantAnalyticsSettingsFieldErrors | undefined> => {
  const t = await getMessagesFor(locale);

  const fieldErrors: TenantAnalyticsSettingsFieldErrors = {};

  if (rpcErrorHasFieldViolation(cause, "settings.ga4_measurement_id")) {
    fieldErrors.ga4MeasurementId = /^ua-/iu.test(
      input.settings.ga4MeasurementId
    )
      ? t("admin.settings.google_tag.validation.universal_analytics_id")
      : t("admin.settings.google_tag.validation.measurement_id_invalid");
  }

  if (rpcErrorHasFieldViolation(cause, "settings.gtm_container_id")) {
    fieldErrors.gtmContainerId =
      input.settings.gtmContainerId === "" &&
      input.settings.consentMode === "external"
        ? t("admin.settings.google_tag.validation.container_id_required")
        : t("admin.settings.google_tag.validation.container_id_invalid");
  }

  if (rpcErrorHasFieldViolation(cause, "settings.serving_mode")) {
    fieldErrors.servingMode =
      input.settings.enforceScriptCsp &&
      input.settings.gtmContainerId &&
      input.settings.servingMode !== "gateway"
        ? t(
            "admin.settings.google_tag.validation.script_policy_gateway_required"
          )
        : t("admin.settings.google_tag.validation.serving_mode_invalid");
  }

  if (rpcErrorHasFieldViolation(cause, "settings.consent_mode")) {
    fieldErrors.consentMode = t(
      "admin.settings.google_tag.validation.consent_mode_invalid"
    );
  }

  if (rpcErrorHasFieldViolation(cause, "settings.server_container_url")) {
    fieldErrors.serverContainerUrl = input.settings.serverContainerUrl
      ? t("admin.settings.google_tag.validation.server_container_url_invalid")
      : t("admin.settings.google_tag.validation.server_container_url_required");
  }

  return Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined;
};

/** Writes every field but the gateway path, which the API generates. */
export const updateTenantAnalyticsSettings = async (
  input: UpdateTenantAnalyticsSettingsInput,
  locale: Locale
): Promise<UpdateTenantAnalyticsSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.google_tag.save_failed"),
    refused: async (error) => {
      const fieldErrors = await refusedFieldErrors(error, input, locale);

      if (fieldErrors) {
        return { fieldErrors, message: t("errors.validation") };
      }
    },
    request: (options) =>
      apiClient.tenantSettings.updateTenantAnalyticsSettings(
        {
          regenerateGatewayPath: input.regenerateGatewayPath,
          settings: {
            consentMode: CONSENT_MODE_ENUM[input.settings.consentMode],
            enforceScriptCsp: input.settings.enforceScriptCsp,
            ga4MeasurementId: input.settings.ga4MeasurementId,
            gtmContainerId: input.settings.gtmContainerId,
            serverContainerUrl: input.settings.serverContainerUrl,
            servingMode: SERVING_MODE_ENUM[input.settings.servingMode],
          },
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => {
      const settings = toTenantAnalyticsSettings(response.settings);

      if (settings === undefined) {
        return;
      }

      return { settings };
    },
  });
};
