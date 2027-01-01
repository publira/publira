import type { TenantFcmSettings as RpcTenantFcmSettings } from "@publira/api-client/admin/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";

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

/** What the console shows of the stored credentials; never the key itself. */
export interface TenantFcmSettings {
  configured: boolean;
  projectId: string;
  clientEmail: string;
  /** RFC 3339, empty while nothing is stored. */
  updatedAt: string;
}

export type GetTenantFcmSettingsResult = SettingsReadResult<{
  settings: TenantFcmSettings;
}>;

export type UpdateTenantFcmSettingsResult = SettingsRequestResult<{
  settings: TenantFcmSettings;
}>;

export const tenantFcmSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "fcm-settings");

/**
 * The generated fields {@link toTenantFcmSettings} reads, named against the
 * message type so a proto rename fails here.
 */
type RawTenantFcmSettings = Pick<
  RpcTenantFcmSettings,
  "clientEmail" | "configured" | "projectId" | "updatedAt"
>;

const toTenantFcmSettings = (
  settings?: RawTenantFcmSettings
): TenantFcmSettings =>
  settings?.configured
    ? {
        clientEmail: settings.clientEmail,
        configured: true,
        projectId: settings.projectId,
        updatedAt: settings.updatedAt,
      }
    : { clientEmail: "", configured: false, projectId: "", updatedAt: "" };

const getTenantFcmSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetTenantFcmSettingsResult>> => {
  "use cache: private";

  const t = await getMessagesFor(locale);

  return await readSettings({
    locale,
    sessionId,
    failed: t("admin.settings.mobile_push.load_failed"),
    request: (options) =>
      apiClient.fcmSettings.getTenantFcmSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantFcmSettingsCacheTag(tenantId)],
    toData: (response) => ({
      settings: toTenantFcmSettings(response.settings),
    }),
  });
};

export const getTenantFcmSettings = (
  tenantId: string,
  locale: Locale
): Promise<GetTenantFcmSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantFcmSettingsForSession(tenantId, locale, sessionId)
  );

export interface SaveTenantFcmCredentialsInput {
  tenantId: string;
  projectId: string;
  serviceAccountJson: string;
}

/**
 * The server's refusal names the field at fault in English, so a refusal is
 * answered with the console's own copy instead: the form has already checked
 * everything it can, and what is left is a key the server could not use.
 */
export const saveTenantFcmCredentials = async (
  input: SaveTenantFcmCredentialsInput,
  locale: Locale
): Promise<UpdateTenantFcmSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.mobile_push.save_failed"),
    overrides: () => ({
      "invalid-argument": t("admin.settings.mobile_push.errors.key_invalid"),
      precondition: t(
        "admin.settings.mobile_push.errors.encryption_unavailable"
      ),
    }),
    request: (options) =>
      apiClient.fcmSettings.saveTenantFcmCredentials(
        {
          projectId: input.projectId,
          serviceAccountJson: input.serviceAccountJson,
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    stepUp: true,
    toData: (response) => ({
      settings: toTenantFcmSettings(response.settings),
    }),
  });
};

export const deleteTenantFcmCredentials = async (
  tenantId: string,
  locale: Locale
): Promise<UpdateTenantFcmSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.mobile_push.delete_failed"),
    request: (options) =>
      apiClient.fcmSettings.deleteTenantFcmCredentials(
        { tenant: { tenantId } },
        options
      ),
    toData: (response) => ({
      settings: toTenantFcmSettings(response.settings),
    }),
  });
};
