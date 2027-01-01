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

export type GetTenantEpisodeReviewSettingsResult = SharedSettingsReadResult<{
  episodeReviewRequired: boolean;
}>;

export type UpdateTenantEpisodeReviewSettingsResult = SettingsRequestResult<{
  episodeReviewRequired: boolean;
}>;

/**
 * Tag the screens' cached read of the setting carries, so `updateTag` in the
 * Server Action makes the saved choice visible at once instead of
 * leaving the previous one in the shared cache.
 */
export const tenantEpisodeReviewSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "episode-review-settings");

const getTenantEpisodeReviewSettingsForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<GetTenantEpisodeReviewSettingsResult>> => {
  "use cache";

  const t = await getMessagesFor(locale);

  return await readSharedSettings({
    locale,
    failed: t("admin.settings.episode_review.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantEpisodeReviewSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantEpisodeReviewSettingsCacheTag(tenantId)],
    toData: (response) => ({
      episodeReviewRequired: response.episodeReviewRequired,
    }),
  });
};

/** Whether the tenant requires a Tenant admin to approve an episode before it is published. */
export const getTenantEpisodeReviewSettings =
  (): Promise<GetTenantEpisodeReviewSettingsResult> =>
    settleSharedSettingsRead(getTenantEpisodeReviewSettingsForTenant);

export const updateTenantEpisodeReviewSettings = async (
  input: { tenantId: string; episodeReviewRequired: boolean },
  locale: Locale
): Promise<UpdateTenantEpisodeReviewSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.episode_review.save_failed"),
    request: (options) =>
      apiClient.tenantSettings.updateTenantEpisodeReviewSettings(
        {
          episodeReviewRequired: input.episodeReviewRequired,
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => ({
      episodeReviewRequired: response.episodeReviewRequired,
    }),
  });
};
