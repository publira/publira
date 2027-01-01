import type { TenantEpisodeImageSettings as RpcTenantEpisodeImageSettings } from "@publira/api-client/admin/types";
import { RPC_ERROR_REASON } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import { cacheLife } from "next/cache";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { getMessagesFor } from "./messages";
import { settingsRefusal } from "./settings-error";
import {
  readSharedSettings,
  requestSettings,
  settleSharedSettingsRead,
} from "./settings-request";
import type {
  SharedSettingsReadResult,
  SettingsRequestResult,
} from "./settings-request";

/** How the pages of the tenant's episodes are delivered. */
export interface TenantEpisodeImageSettings {
  /** Whether every client is sent a page as shuffled tiles. */
  pagesShuffled: boolean;
  /** Revision of the saved row, or zero when no row has been saved. */
  revision: bigint;
}

export type GetTenantEpisodeImageSettingsResult = SharedSettingsReadResult<{
  /**
   * Whether the install has the image processing service. Without it the
   * setting cannot be turned on, and pages are delivered whole.
   */
  pageShufflingAvailable: boolean;
  settings: TenantEpisodeImageSettings;
}>;

export type UpdateTenantEpisodeImageSettingsResult = SettingsRequestResult<{
  settings: TenantEpisodeImageSettings;
}>;

/**
 * Tag the settings screen's cached read carries, and every read that reports
 * the URL of an episode page, which changes with the setting.
 */
export const tenantEpisodeImageSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "episode-image-settings");

type RawTenantEpisodeImageSettings = Pick<
  RpcTenantEpisodeImageSettings,
  "pagesShuffled"
>;

const toTenantEpisodeImageSettings = (
  settings?: RawTenantEpisodeImageSettings,
  revision = 0n
): TenantEpisodeImageSettings => ({
  pagesShuffled: settings?.pagesShuffled ?? false,
  revision,
});

const getTenantEpisodeImageSettingsForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<GetTenantEpisodeImageSettingsResult>> => {
  "use cache";
  // Whether the install has the image processing service changes with the
  // server's environment, and nothing clears this tag when it does.
  cacheLife("minutes");

  const t = await getMessagesFor(locale);

  return await readSharedSettings({
    locale,
    failed: t("admin.settings.episode_images.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantEpisodeImageSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantEpisodeImageSettingsCacheTag(tenantId)],
    toData: (response) => ({
      pageShufflingAvailable: response.pageShufflingAvailable,
      settings: toTenantEpisodeImageSettings(
        response.settings,
        response.revision
      ),
    }),
  });
};

/** Read by every role the console admits, and saved by a tenant admin alone. */
export const getTenantEpisodeImageSettings =
  (): Promise<GetTenantEpisodeImageSettingsResult> =>
    settleSharedSettingsRead(getTenantEpisodeImageSettingsForTenant);

export const updateTenantEpisodeImageSettings = async (
  input: { expectedRevision: bigint; pagesShuffled: boolean; tenantId: string },
  locale: Locale
): Promise<UpdateTenantEpisodeImageSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.episode_images.save_failed"),
    refused: (error) =>
      settingsRefusal(error, [
        {
          message: t("admin.settings.episode_images.errors.conflict"),
          reason: RPC_ERROR_REASON.tenantSettingsChanged,
        },
        {
          message: t(
            "admin.settings.episode_images.errors.processor_not_configured"
          ),
          reason: RPC_ERROR_REASON.imageProcessorNotConfigured,
        },
      ]),
    request: (options) =>
      apiClient.tenantSettings.updateTenantEpisodeImageSettings(
        {
          expectedRevision: input.expectedRevision,
          settings: { pagesShuffled: input.pagesShuffled },
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => ({
      settings: toTenantEpisodeImageSettings(
        response.settings,
        response.revision
      ),
    }),
  });
};
