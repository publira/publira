import type {
  RetentionPeriods,
  TenantRetentionOverrides as TenantRetentionOverridesMessage,
} from "@publira/api-client/admin/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import { cacheLife } from "next/cache";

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

/** How long each kind of record is kept, in whole days. */
export interface TenantRetentionPeriods {
  contentEventDays: number;
  dailyRankingSnapshotDays: number;
  weeklyRankingSnapshotDays: number;
  withdrawnCommentDays: number;
}

/** What the tenant has saved. An absent field follows the platform default. */
export type TenantRetentionOverrides = Partial<TenantRetentionPeriods>;

export interface TenantRetentionSettings {
  overrides: TenantRetentionOverrides;
  platformDefaults: TenantRetentionPeriods;
  /** The revision the screen sends back with its save; `0n` means nothing saved yet. */
  revision: bigint;
}

export type GetTenantRetentionSettingsResult =
  SharedSettingsReadResult<TenantRetentionSettings>;

export type UpdateTenantRetentionSettingsResult = SettingsRequestResult;

/**
 * Tag the screen's cached read carries, so `updateTag` in the Server Action
 * shows the saved periods and their new revision in the same session.
 */
export const tenantRetentionSettingsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "retention-settings");

type RawRetentionPeriods = Pick<
  RetentionPeriods,
  | "contentEventDays"
  | "dailyRankingSnapshotDays"
  | "weeklyRankingSnapshotDays"
  | "withdrawnCommentDays"
>;

type RawTenantRetentionOverrides = Pick<
  TenantRetentionOverridesMessage,
  | "contentEventDays"
  | "dailyRankingSnapshotDays"
  | "weeklyRankingSnapshotDays"
  | "withdrawnCommentDays"
>;

const toRetentionPeriods = (
  periods: RawRetentionPeriods | undefined
): TenantRetentionPeriods => ({
  contentEventDays: periods?.contentEventDays ?? 0,
  dailyRankingSnapshotDays: periods?.dailyRankingSnapshotDays ?? 0,
  weeklyRankingSnapshotDays: periods?.weeklyRankingSnapshotDays ?? 0,
  withdrawnCommentDays: periods?.withdrawnCommentDays ?? 0,
});

const toRetentionOverrides = (
  overrides: RawTenantRetentionOverrides | undefined
): TenantRetentionOverrides => ({
  contentEventDays: overrides?.contentEventDays,
  dailyRankingSnapshotDays: overrides?.dailyRankingSnapshotDays,
  weeklyRankingSnapshotDays: overrides?.weeklyRankingSnapshotDays,
  withdrawnCommentDays: overrides?.withdrawnCommentDays,
});

const getTenantRetentionSettingsForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<GetTenantRetentionSettingsResult>> => {
  "use cache";
  // The platform's own periods are written outside this console, and nothing
  // clears this tag when they are.
  cacheLife("minutes");

  const t = await getMessagesFor(locale);

  return await readSharedSettings({
    locale,
    failed: t("admin.settings.policy.retention.load_failed"),
    request: (options) =>
      apiClient.tenantSettings.getTenantRetentionSettings(
        { tenant: { tenantId } },
        options
      ),
    tags: [tenantRetentionSettingsCacheTag(tenantId)],
    toData: (response) => ({
      overrides: toRetentionOverrides(response.overrides),
      platformDefaults: toRetentionPeriods(response.platformDefaults),
      revision: response.revision,
    }),
  });
};

export const getTenantRetentionSettings =
  (): Promise<GetTenantRetentionSettingsResult> =>
    settleSharedSettingsRead(getTenantRetentionSettingsForTenant);

export const updateTenantRetentionSettings = async (
  input: {
    expectedRevision: bigint;
    overrides: TenantRetentionOverrides;
    tenantId: string;
  },
  locale: Locale
): Promise<UpdateTenantRetentionSettingsResult> => {
  const t = await getMessagesFor(locale);

  return requestSettings({
    locale,
    failed: t("admin.settings.policy.retention.save_failed"),
    overrides: () => ({
      precondition: t("admin.settings.policy.errors.save_conflict"),
    }),
    request: (options) =>
      apiClient.tenantSettings.updateTenantRetentionSettings(
        {
          expectedRevision: input.expectedRevision,
          // Every field is written: one left out clears that override.
          overrides: {
            contentEventDays: input.overrides.contentEventDays,
            dailyRankingSnapshotDays: input.overrides.dailyRankingSnapshotDays,
            weeklyRankingSnapshotDays:
              input.overrides.weeklyRankingSnapshotDays,
            withdrawnCommentDays: input.overrides.withdrawnCommentDays,
          },
          tenant: { tenantId: input.tenantId },
        },
        options
      ),
    toData: () => ({}),
  });
};
