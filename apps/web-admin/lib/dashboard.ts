import { rpcErrorMessage } from "@publira/api-client/error-messages";
import { rpcErrorDisposition } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { verifyAdminPageSession } from "./admin-page-session";
import { apiClient, withServiceHeaders } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { episodePublicationCacheTag, episodesCacheTag } from "./episode";
import type { EpisodeReviewStateValue } from "./episode-review-state";
import { toEpisodeReviewStateValue } from "./episode-review-state-enum";
import { getMessagesFor } from "./messages";

export interface DashboardStats {
  publishedSeriesCount: number;
  draftEpisodeCount: number;
  scheduledEpisodeCount: number;
  /** Scheduled episodes waiting for a Tenant admin's decision. */
  inReviewEpisodeCount: number;
}

export interface DashboardQueueItem {
  seriesPublicId: string;
  seriesTitle: string;
  episodePublicId: string;
  episodeTitle: string;
  status: "draft" | "scheduled";
  scheduledAt: string;
  /** Where its latest round of review left it, empty for one never submitted. */
  reviewState: "" | EpisodeReviewStateValue;
}

export type GetDashboardResult =
  | { ok: true; stats: DashboardStats; queue: DashboardQueueItem[] }
  | { ok: false; message: string };

/**
 * Tag the dashboard's cached read carries, so `updateTag` in a Server Action
 * that writes what it reports — a series' publish state or title, an episode's
 * schedule — makes the new counts and publishing queue visible on the next
 * read instead of leaving the numbers from before the save in the shared
 * cache.
 */
export const tenantDashboardCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "dashboard");

const mapErrorToMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  return rpcErrorMessage(cause, t("admin.dashboard.load_error"), { locale });
};

const getDashboardForTenant = async (
  tenantId: string,
  locale: Locale
): Promise<CachedRead<GetDashboardResult>> => {
  "use cache";
  cacheTag(tenantDashboardCacheTag(tenantId));
  cacheTag(episodesCacheTag(tenantId));
  cacheTag(episodePublicationCacheTag(tenantId));

  try {
    const response = await apiClient.dashboard.getDashboard(
      { tenant: { tenantId } },
      withServiceHeaders()
    );

    const stats: DashboardStats = {
      draftEpisodeCount: response.stats?.draftEpisodeCount ?? 0,
      inReviewEpisodeCount: response.stats?.inReviewEpisodeCount ?? 0,
      publishedSeriesCount: response.stats?.publishedSeriesCount ?? 0,
      scheduledEpisodeCount: response.stats?.scheduledEpisodeCount ?? 0,
    };

    const queue: DashboardQueueItem[] = (response.queue ?? []).map((item) => ({
      episodePublicId: item.episodePublicId,
      episodeTitle: item.episodeTitle,
      reviewState: toEpisodeReviewStateValue(item.reviewState),
      scheduledAt: item.scheduledAt,
      seriesPublicId: item.seriesPublicId,
      seriesTitle: item.seriesTitle,
      status: item.status === "scheduled" ? "scheduled" : "draft",
    }));

    return { ok: true, queue, stats };
  } catch (error) {
    // A `"use cache"` scope cannot rethrow: the fill would fail the whole
    // request. The entry is dropped instead, so the answer comes back as soon
    // as the API does, and an unexpected failure is thrown by the caller.
    dropFailedCacheEntry();

    return {
      message: await mapErrorToMessage(error, locale),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The tenant's publishing overview, read with the service credential: the same
 * for every operator of the tenant, so one entry serves all of them. Its queue
 * lists episodes, so it carries the episode tags as well — an episode saved,
 * or gone live on its schedule, leaves the queue it was in.
 */
export const getDashboard = async (): Promise<GetDashboardResult> => {
  const { locale, tenantId } = await verifyAdminPageSession();

  return settleCachedRead(await getDashboardForTenant(tenantId, locale));
};
