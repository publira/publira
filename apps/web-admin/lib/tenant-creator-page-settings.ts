import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { getMessagesFor } from "./messages";
import {
  readSharedSettings,
  requestSettings,
  settleSharedSettingsRead,
} from "./settings-request";
import type {
  SharedSettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";

/** Whether the tenant shows Author pages, and whether those include sales. */
export interface TenantCreatorPageSettings {
  creatorPagesEnabled: boolean;
  creatorPagesShowSales: boolean;
}

export type GetTenantCreatorPageSettingsResult =
  SharedSettingsReadResult<TenantCreatorPageSettings>;

export type UpdateTenantCreatorPageSettingsResult =
  SettingsRequestResult<TenantCreatorPageSettings>;

/**
 * Tag the settings screen's cached read carries, so `updateTag` in the Server
 * Action makes the saved switches visible at once instead of
 * leaving the previous ones in the shared cache.
 */
export const tenantCreatorPageSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "creator-page-settings");

const getTenantCreatorPageSettingsForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<GetTenantCreatorPageSettingsResult>> => {
  "use cache";

  const t = await getMessagesFor(locale);

  return await readSharedSettings({
    locale,
    failed: t("admin.settings.creator_pages.load_failed"),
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

export const getTenantCreatorPageSettings =
  (): Promise<GetTenantCreatorPageSettingsResult> =>
    settleSharedSettingsRead(getTenantCreatorPageSettingsForTenant);

export const updateTenantCreatorPageSettings = async (
  input: {
    tenantId: string;
  } & TenantCreatorPageSettings,
  locale: Locale
): Promise<UpdateTenantCreatorPageSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.creator_pages.save_failed"),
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
};
