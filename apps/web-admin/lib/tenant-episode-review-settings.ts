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

export type GetTenantEpisodeReviewSettingsResult = SettingsReadResult<{
  episodeReviewRequired: boolean;
}>;

export type UpdateTenantEpisodeReviewSettingsResult = SettingsRequestResult<{
  episodeReviewRequired: boolean;
}>;

/**
 * Tag the screens' cached read of the setting carries, so `updateTag` in the
 * Server Action makes the saved choice visible in the same session instead of
 * leaving the previous one in the private cache.
 */
export const tenantEpisodeReviewSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "episode-review-settings");

const getTenantEpisodeReviewSettingsForSession = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetTenantEpisodeReviewSettingsResult>> => {
  "use cache: private";

  return await readSettings({
    locale,
    sessionId,
    failed: (t) => t("admin.settings.episode_review.load_failed"),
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
export const getTenantEpisodeReviewSettings = (
  tenantId: string,
  locale: Locale
): Promise<GetTenantEpisodeReviewSettingsResult> =>
  settleSettingsRead((sessionId) =>
    getTenantEpisodeReviewSettingsForSession(tenantId, locale, sessionId)
  );

export const updateTenantEpisodeReviewSettings = (
  input: { tenantId: string; episodeReviewRequired: boolean },
  locale: Locale
): Promise<UpdateTenantEpisodeReviewSettingsResult> =>
  requestSettings({
    locale,
    failed: (t) => t("admin.settings.episode_review.save_failed"),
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
