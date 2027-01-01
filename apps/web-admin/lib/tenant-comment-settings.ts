import type { CommentMode } from "@publira/api-client/admin/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import { findEnumValue } from "@publira/utils/enum-table";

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
import { TENANT_COMMENT_MODE_ENUM } from "./tenant-comment-mode-enum";
import type { TenantCommentMode } from "./tenant-comment-settings-shared";

/** What the tenant has decided about the comments its readers write. */
export interface TenantCommentSettings {
  commentMode: TenantCommentMode;
  /** Open reports that remove a comment; 0 leaves every removal to staff. */
  autoHideReportThreshold: number;
}

export type GetTenantCommentSettingsResult =
  SharedSettingsReadResult<TenantCommentSettings>;

export type UpdateTenantCommentSettingsResult =
  SettingsRequestResult<TenantCommentSettings>;

/**
 * Tag the settings screen's cached read carries, so `updateTag` in the Server
 * Action makes the saved values visible at once instead of leaving
 * the previous ones in the shared cache.
 */
export const tenantCommentSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "comment-settings");

/**
 * `COMMENT_MODE_UNSPECIFIED` names no mode, so it resolves to nothing rather
 * than to `disabled`: a response that answered with the enum's zero value is a
 * read that failed to say anything, and reporting it as "commenting is off"
 * would put that in front of an operator as the tenant's own choice.
 */
const toTenantCommentMode = (
  mode: CommentMode | undefined
): TenantCommentMode | undefined =>
  findEnumValue(TENANT_COMMENT_MODE_ENUM, mode);

const getTenantCommentSettingsForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<GetTenantCommentSettingsResult>> => {
  "use cache";

  const t = await getMessagesFor(locale);

  return await readSharedSettings({
    locale,
    failed: t("admin.settings.comments.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantCommentSettings(
        {
          tenant: { tenantId },
        },
        options
      ),
    tags: [tenantCommentSettingsCacheTag(tenantId)],
    toData: (response) => {
      const commentMode = toTenantCommentMode(response.commentMode);

      if (commentMode === undefined) {
        return;
      }

      return {
        commentMode,
        autoHideReportThreshold: response.autoHideReportThreshold,
      };
    },
  });
};

export const getTenantCommentSettings =
  (): Promise<GetTenantCommentSettingsResult> =>
    settleSharedSettingsRead(getTenantCommentSettingsForTenant);

export const updateTenantCommentSettings = async (
  input: {
    tenantId: string;
  } & TenantCommentSettings,
  locale: Locale
): Promise<UpdateTenantCommentSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.comments.save_failed"),
    request: (options) =>
      apiClient.tenantSettings.updateTenantCommentSettings(
        {
          autoHideReportThreshold: input.autoHideReportThreshold,
          commentMode: TENANT_COMMENT_MODE_ENUM[input.commentMode],
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: (response) => {
      const saved = toTenantCommentMode(response.commentMode);

      if (saved === undefined) {
        return;
      }

      return {
        autoHideReportThreshold: response.autoHideReportThreshold,
        commentMode: saved,
      };
    },
  });
};
