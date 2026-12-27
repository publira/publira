import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import {
  readSettings,
  requestSettings,
  settleSettingsRead,
} from "./settings-request";
import type {
  SettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";

/** Whether the tenant shows Author pages, and whether those include sales. */
export interface TenantCreatorPageSettings {
  creatorPagesEnabled: boolean;
  creatorPagesShowSales: boolean;
}

export type GetTenantCreatorPageSettingsResult =
  SettingsReadResult<TenantCreatorPageSettings>;

export type UpdateTenantCreatorPageSettingsResult =
  SettingsRequestResult<TenantCreatorPageSettings>;

/**
 * Tag the settings screen's cached read carries, so `updateTag` in the Server
 * Action makes the saved switches visible in the same session instead of
 * leaving the previous ones in the private cache.
 */
export const tenantCreatorPageSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "creator-page-settings");

const getTenantCreatorPageSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetTenantCreatorPageSettingsResult>> => {
  "use cache: private";

  return await readSettings({
    locale,
    sessionId,
    failed: (t) => t("admin.settings.creator_pages.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantCreatorPageSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantCreatorPageSettingsCacheTag(tenantId)],
    toData: (response) => ({
      creatorPagesEnabled: response.creatorPagesEnabled,
      creatorPagesShowSales: response.creatorPagesShowSales,
    }),
  });
};

export const getTenantCreatorPageSettings = (
  tenantId: string,
  locale: Locale
): Promise<GetTenantCreatorPageSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantCreatorPageSettingsForSession(tenantId, locale, sessionId)
  );

export const updateTenantCreatorPageSettings = (
  input: {
    tenantId: string;
  } & TenantCreatorPageSettings,
  locale: Locale
): Promise<UpdateTenantCreatorPageSettingsResult> =>
  requestSettings({
    locale,
    failed: (t) => t("admin.settings.creator_pages.save_failed"),
    request: (options) =>
      apiClient.tenantSettings.updateTenantCreatorPageSettings(
        {
          creatorPagesEnabled: input.creatorPagesEnabled,
          creatorPagesShowSales: input.creatorPagesShowSales,
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => ({
      creatorPagesEnabled: response.creatorPagesEnabled,
      creatorPagesShowSales: response.creatorPagesShowSales,
    }),
  });
