import type { Locale } from "@publira/i18n";
import { currentWeekday, parseInstant, WEEKDAY_NUMBERS } from "@publira/utils";
import { cachedReadFailure } from "@publira/utils/cached-read";
import type { CachedReadResult } from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import type { RestrictedAgeRating } from "./age-rating";
import {
  creatorsCacheTag,
  getSeriesDetail,
  labelsCacheTag,
  listMyRecommendedSeries,
  listPublishedEpisodes,
  listPublishedLabels,
  listPublishedSeries,
  listRankedSeries,
  listRecommendedSeries,
  seriesDetailCacheTag,
} from "./catalog";
import type {
  CreatorCredit,
  EpisodeItem,
  EyeCatchImageVariant,
  LabelListItem,
  RankedSeriesItem,
  SeriesListItem,
} from "./catalog";
import { listPublishedCreators } from "./creators";
import { seriesListCacheTag } from "./published-tag-table";
import { resolveAccessToken } from "./session";

export interface CatalogTopEpisodeItem {
  ageRating?: RestrictedAgeRating;
  episodeId: string;
  episodeOrderIndex: number;
  episodeTitle: string;
  /**
   * The episode's own eye-catch, or the series' where the episode has none.
   * The row stands next to episodes of other series, so a picture is always
   * drawn there to tell one row from the next.
   */
  eyeCatchImageVariants?: EyeCatchImageVariant[];
  /** The end of the free reading period open on it, as on `EpisodeItem`. */
  freeUntil?: string;
  publishedAt: string;
  seriesId: string;
  seriesTitle: string;
}

export interface CatalogTopUpdatedSeriesItem {
  ageRating?: RestrictedAgeRating;
  credits: CreatorCredit[];
  eyeCatchImageVariants?: EyeCatchImageVariant[];
  latestEpisodeId: string;
  latestEpisodeOrderIndex: number;
  latestEpisodeTitle: string;
  latestPublishedAt: string;
  seriesId: string;
  seriesTitle: string;
}

/** The work the top page opens with, and the episode its one button offers. */
export interface CatalogTopFeaturedWork {
  ageRating?: RestrictedAgeRating;
  credits: CreatorCredit[];
  eyeCatchImageVariants?: EyeCatchImageVariant[];
  /** Absent while the series has no published episode: then there is nothing to read yet. */
  latestEpisode?: { episodeId: string } & Pick<
    EpisodeItem,
    | "campaign"
    | "freeUntil"
    | "orderIndex"
    | "price"
    | "publishedAt"
    | "purchaseSurface"
    | "title"
  >;
  seriesId: string;
  seriesTitle: string;
}

export interface CatalogTopFeaturedCreator {
  id: string;
  name: string;
  seriesCount: number;
}

/**
 * The popularity module's two states: the weekly chart, and the cold-start
 * shelf a tenant sees until the ranking batch has run for it.
 */
export type CatalogTopPopularSeries =
  | { kind: "ranked"; rankedSeries: RankedSeriesItem[] }
  | { kind: "recommended"; series: SeriesListItem[] };

interface CatalogTopDataOptions {
  /** Part of every cache key here, because the failure copy is worded in it. */
  locale: Locale;
  maxCreators?: number;
  maxFreeSeries?: number;
  maxLabels?: number;
  maxNewEpisodes?: number;
  maxRanked?: number;
  maxRecommended?: number;
  maxScheduledSeries?: number;
  maxUpdatedSeries?: number;
}

/**
 * The schedule module's own options. `timeZone` is required and belongs to
 * this read alone: it is the tenant's calendar, and no other module on the top
 * page asks what day it is.
 */
type CatalogTopScheduleOptions = CatalogTopDataOptions & { timeZone: string };

/**
 * A series' episodes, newest first by absolute time. `Date.parse` would fall
 * back to the host zone for zone-less values; unparseable timestamps sort last
 * instead of silently becoming the epoch.
 *
 * Episodes that went out together carry the same time, and the later one in
 * the series is the newer: without that, the first of them would be named as
 * the latest while "Recently updated" names the last.
 */
const byNewestEpisode = (
  left: Pick<EpisodeItem, "orderIndex" | "publishedAt">,
  right: Pick<EpisodeItem, "orderIndex" | "publishedAt">
): number => {
  const leftAt = parseInstant(left.publishedAt);
  const rightAt = parseInstant(right.publishedAt);
  const byOrder = right.orderIndex - left.orderIndex;

  if (!(leftAt || rightAt)) {
    return byOrder;
  }

  if (!leftAt) {
    return 1;
  }

  if (!rightAt) {
    return -1;
  }

  return Temporal.Instant.compare(rightAt, leftAt) || byOrder;
};

/**
 * The recommendation slot: the first page of the recommendation order.
 *
 * The server orders the whole catalogue, so the slot asks for one page of it
 * rather than slicing a list fetched here, and a screen that wants more keeps
 * paging with the tokens {@link listRecommendedSeries} returns.
 */
export const getCatalogTopRecommendedSeries = async (
  tenantId: string,
  { locale, maxRecommended = 6 }: CatalogTopDataOptions
): Promise<CachedReadResult<SeriesListItem[]>> => {
  "use cache";

  // The read below tags itself, and Next.js copies an inner entry's tags onto
  // the one around it, so these add nothing at runtime today. Every loader in
  // this file states them anyway: they are what drops its entry, and stating
  // them here keeps that true after a change that reads past the tagged read.
  cacheTag(seriesListCacheTag(tenantId));
  cacheTag(creatorsCacheTag(tenantId));

  const page = await listRecommendedSeries(tenantId, {
    limit: maxRecommended,
    locale,
  });

  if (!page.ok) {
    return cachedReadFailure(page.message);
  }

  return { ok: true, value: page.value.series };
};

/**
 * The recommendation slot as the reader in front of it gets it: ordered from
 * their own reading when they are signed in, and the shared shelf of
 * {@link getCatalogTopRecommendedSeries} when they are not.
 *
 * Uncached here because which of the two applies is a question about the
 * session, and the session is read outside every cache scope. The signed-in
 * half is a private entry keyed on the session and the guest half is the
 * shared one every visitor reads, so neither reader's shelf is ever served to
 * the other. A session the API rejects is a guest's too: a stale cookie should
 * not cost a reader the shelf a signed-out visitor would have seen.
 */
export const getCatalogTopReaderRecommendedSeries = async (
  tenantId: string,
  { locale, maxRecommended = 6 }: CatalogTopDataOptions
): Promise<CachedReadResult<SeriesListItem[]>> => {
  const accessToken = await resolveAccessToken();

  if (accessToken) {
    const mine = await listMyRecommendedSeries(tenantId, accessToken, {
      limit: maxRecommended,
      locale,
    });

    if (!mine.ok) {
      return mine;
    }

    if (mine.value.access === "signed_in") {
      return { ok: true, value: mine.value.page.series };
    }
  }

  return await getCatalogTopRecommendedSeries(tenantId, {
    locale,
    maxRecommended,
  });
};

/**
 * The free-to-read slot: published series a reader can start without paying,
 * newest first.
 *
 * Which series those are is the server's `has_free_episodes` filter rather than
 * a count compared here, so a series whose last free window closes leaves the
 * shelf the moment it does, and the badge each card draws is the same number
 * the filter selected on.
 */
export const getCatalogTopFreeSeries = async (
  tenantId: string,
  { locale, maxFreeSeries = 6 }: CatalogTopDataOptions
): Promise<CachedReadResult<SeriesListItem[]>> => {
  "use cache";

  cacheTag(seriesListCacheTag(tenantId));
  cacheTag(creatorsCacheTag(tenantId));

  const page = await listPublishedSeries(tenantId, {
    hasFreeEpisodes: true,
    limit: maxFreeSeries,
    locale,
  });

  if (!page.ok) {
    return cachedReadFailure(page.message);
  }

  return { ok: true, value: page.value.series };
};

/** One day of the weekly schedule module, with the series expected on it. */
export interface CatalogTopScheduledDay {
  /** `EXTRACT(DOW)`: 0 is Sunday and 6 is Saturday. */
  weekday: number;
  /** Empty where the tenant publishes nothing that day. */
  series: SeriesListItem[];
}

/** The whole week, and the day of it the module opens on. */
export interface CatalogTopWeeklySchedule {
  /** The day it was where the tenant publishes when this entry was filled. */
  openWeekday: number;
  days: CatalogTopScheduledDay[];
}

/**
 * What a cached read carries when its answer depends on what day it is where
 * the tenant publishes — the weekday the storefront's schedule module opens
 * on, and nothing else so far.
 *
 * Such an answer goes stale at the tenant's own midnight rather than on an
 * edit, so the `ticker.roll_tenant_day` job drops this tag when that tenant's
 * calendar day turns (`server/cmd/publira/README.md`). It is a tag of its own
 * for exactly that reason: a daily drop aimed at the catalog's tags would take
 * every series list and every series page with it, for a value that is one
 * number on one module.
 */
export const tenantTodayCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:today`;

/**
 * The weekly schedule module: the whole week at once, each day holding the
 * series that expect an episode on it, the most recently updated first.
 *
 * All seven days rather than the one being shown, because the module has to
 * answer two questions with one read. Which day is open is one of them, and
 * whether the module exists at all — whether any series keeps a schedule — is
 * the other; a day-by-day read would have to ask the server six more times to
 * find that out.
 *
 * `openWeekday` is read from the clock inside this cache scope, so it is the
 * day this entry was filled on rather than the day of the request being
 * served. That is the whole point: resolving it per request would make the
 * home page dynamic, and the page is prerendered so that every module on it
 * arrives without a round trip. What keeps the number true is the tag — the
 * `ticker.roll_tenant_day` job drops {@link tenantTodayCacheTag} when the
 * tenant's calendar day turns, which is the only moment this answer changes.
 *
 * `timeZone` is the tenant's, and it is an argument rather than a read so it
 * is part of the cache key: a tenant that moves zones gets its own entry
 * instead of the one filled under the old one.
 */
export const getCatalogTopWeeklySchedule = async (
  tenantId: string,
  { locale, maxScheduledSeries = 6, timeZone }: CatalogTopScheduleOptions
): Promise<CachedReadResult<CatalogTopWeeklySchedule>> => {
  "use cache";

  cacheTag(seriesListCacheTag(tenantId));
  cacheTag(creatorsCacheTag(tenantId));
  cacheTag(tenantTodayCacheTag(tenantId));

  const pages = await Promise.all(
    WEEKDAY_NUMBERS.map(async (weekday) => ({
      page: await listPublishedSeries(tenantId, {
        limit: maxScheduledSeries,
        order: "updated",
        locale,
        weekday,
      }),
      weekday,
    }))
  );

  const days: CatalogTopScheduledDay[] = [];

  for (const { page, weekday } of pages) {
    // One unreadable day makes the whole strip wrong: the reader would page
    // through a week with a silent hole in it and read the gap as "nothing
    // published that day".
    if (!page.ok) {
      return cachedReadFailure(page.message);
    }

    days.push({ series: page.value.series, weekday });
  }

  return { ok: true, value: { days, openWeekday: currentWeekday(timeZone) } };
};

/**
 * What the top page's popularity module shows: the weekly chart when the batch
 * has ranked this tenant, and the recommendation order when it has not.
 *
 * The two are one module rather than two, because they answer the same
 * question and only one of them can be answered at a time. Which one it is
 * decides the module's heading and where its link goes, so the shape is a
 * union the section reads once instead of two lists it would have to compare.
 *
 * A tenant with no snapshot is the cold start every tenant begins in: the
 * batch runs daily, and until it has, `ListRecommendedSeries` answers the
 * newest published series first.
 *
 * The recommendation order is the reader's own, so this is not one cache
 * entry: the chart is the same for everyone and stays a shared read, and only
 * a tenant without one goes on to ask who is looking. That keeps a ranked
 * tenant's module free of the session altogether.
 */
export const getCatalogTopPopularSeries = async (
  tenantId: string,
  { locale, maxRanked = 10, maxRecommended = 6 }: CatalogTopDataOptions
): Promise<CachedReadResult<CatalogTopPopularSeries>> => {
  const ranking = await listRankedSeries(tenantId, {
    locale,
    ageRating: "all",
    limit: maxRanked,
    period: "weekly",
  });

  if (!ranking.ok) {
    return ranking;
  }

  if (ranking.value.rankedSeries.length > 0) {
    return {
      ok: true,
      value: { kind: "ranked", rankedSeries: ranking.value.rankedSeries },
    };
  }

  const recommended = await getCatalogTopReaderRecommendedSeries(tenantId, {
    locale,
    maxRecommended,
  });

  if (!recommended.ok) {
    return recommended;
  }

  return {
    ok: true,
    value: { kind: "recommended", series: recommended.value },
  };
};

/**
 * The work the page opens with: the head of the recommendation order, with the
 * latest episode its reading button offers.
 *
 * Which work that is has no tenant setting behind it yet, so "the first
 * recommended series" is the rule. A `null` value is an empty catalogue rather
 * than a failure — the recommendation section below says so in its own words,
 * and the opening block simply has nothing to open with.
 */
export const getCatalogTopFeaturedWork = async (
  tenantId: string,
  { locale, maxRecommended = 6 }: CatalogTopDataOptions
): Promise<CachedReadResult<CatalogTopFeaturedWork | null>> => {
  "use cache";

  cacheTag(seriesListCacheTag(tenantId));
  cacheTag(seriesDetailCacheTag(tenantId));
  cacheTag(creatorsCacheTag(tenantId));

  const recommended = await getCatalogTopRecommendedSeries(tenantId, {
    locale,
    maxRecommended,
  });

  if (!recommended.ok) {
    return cachedReadFailure(recommended.message);
  }

  const [series] = recommended.value;

  if (!series) {
    return { ok: true, value: null };
  }

  const detail = await getSeriesDetail(tenantId, series.publicId, locale);

  if (!detail.ok) {
    return cachedReadFailure(detail.message);
  }

  const [latestEpisode] = (detail.value?.episodes ?? [])
    .filter((episode) => episode.publishedAt.trim().length > 0)
    .toSorted(byNewestEpisode);

  const work: CatalogTopFeaturedWork = {
    credits: series.credits,
    eyeCatchImageVariants: series.eyeCatchImageVariants,
    latestEpisode: latestEpisode
      ? {
          campaign: latestEpisode.campaign,
          episodeId: latestEpisode.publicId,
          freeUntil: latestEpisode.freeUntil,
          orderIndex: latestEpisode.orderIndex,
          price: latestEpisode.price,
          publishedAt: latestEpisode.publishedAt,
          purchaseSurface: latestEpisode.purchaseSurface,
          title: latestEpisode.title,
        }
      : undefined,
    seriesId: series.publicId,
    seriesTitle: series.title,
  };

  if (series.ageRating) {
    work.ageRating = series.ageRating;
  }

  return { ok: true, value: work };
};

/**
 * The newest episodes of the whole catalogue, so a series that releases
 * several at once takes several rows.
 */
export const getCatalogTopNewEpisodes = async (
  tenantId: string,
  { locale, maxNewEpisodes = 6 }: CatalogTopDataOptions
): Promise<CachedReadResult<CatalogTopEpisodeItem[]>> => {
  "use cache";

  cacheTag(seriesListCacheTag(tenantId));
  cacheTag(seriesDetailCacheTag(tenantId));
  cacheTag(creatorsCacheTag(tenantId));

  const published = await listPublishedEpisodes(tenantId, {
    limit: maxNewEpisodes,
    locale,
  });

  if (!published.ok) {
    return cachedReadFailure(published.message);
  }

  const episodes = published.value.map(({ episode, series }) => {
    const item: CatalogTopEpisodeItem = {
      episodeId: episode.publicId,
      episodeOrderIndex: episode.orderIndex,
      episodeTitle: episode.title,
      eyeCatchImageVariants:
        episode.eyeCatchImageVariants ?? series.eyeCatchImageVariants,
      publishedAt: episode.publishedAt,
      seriesId: series.publicId,
      seriesTitle: series.title,
    };

    if (series.ageRating) {
      item.ageRating = series.ageRating;
    }

    if (episode.freeUntil) {
      item.freeUntil = episode.freeUntil;
    }

    return item;
  });

  return { ok: true, value: episodes };
};

/** The series that released an episode most recently, each with that episode. */
export const getCatalogTopUpdatedSeries = async (
  tenantId: string,
  { locale, maxUpdatedSeries = 6 }: CatalogTopDataOptions
): Promise<CachedReadResult<CatalogTopUpdatedSeriesItem[]>> => {
  "use cache";

  cacheTag(seriesListCacheTag(tenantId));
  cacheTag(seriesDetailCacheTag(tenantId));
  cacheTag(creatorsCacheTag(tenantId));

  const published = await listPublishedEpisodes(tenantId, {
    latestPerSeries: true,
    limit: maxUpdatedSeries,
    locale,
  });

  if (!published.ok) {
    return cachedReadFailure(published.message);
  }

  const updatedSeries = published.value.map(({ episode, series }) => {
    const item: CatalogTopUpdatedSeriesItem = {
      credits: series.credits,
      eyeCatchImageVariants: series.eyeCatchImageVariants,
      latestEpisodeId: episode.publicId,
      latestEpisodeOrderIndex: episode.orderIndex,
      latestEpisodeTitle: episode.title,
      latestPublishedAt: episode.publishedAt,
      seriesId: series.publicId,
      seriesTitle: series.title,
    };

    if (series.ageRating) {
      item.ageRating = series.ageRating;
    }

    return item;
  });

  return { ok: true, value: updatedSeries };
};

/**
 * The labels the top page features: the newest ones with a series a reader can
 * open. The label list keeps a label with none so its address keeps answering,
 * but featuring one would send the reader to a label with nothing in it, so the
 * server narrows the page rather than this dropping rows from it — a page of
 * six filtered here would come up short while later labels qualify.
 */
export const getCatalogTopFeaturedLabels = async (
  tenantId: string,
  { locale, maxLabels = 6 }: CatalogTopDataOptions
): Promise<CachedReadResult<LabelListItem[]>> => {
  "use cache";

  cacheTag(labelsCacheTag(tenantId));
  cacheTag(seriesListCacheTag(tenantId));

  const labels = await listPublishedLabels(tenantId, {
    hasPublishedSeries: true,
    limit: maxLabels,
    locale,
  });

  if (!labels.ok) {
    // Re-marking the outer entry is deliberate: the inner cache life does
    // propagate, but this scope owning its own drop keeps the guarantee local.
    return cachedReadFailure(labels.message);
  }

  return { ok: true, value: labels.value.labels };
};

export const getCatalogTopFeaturedCreators = async (
  tenantId: string,
  { locale, maxCreators = 6 }: CatalogTopDataOptions
): Promise<CachedReadResult<CatalogTopFeaturedCreator[]>> => {
  "use cache";

  cacheTag(creatorsCacheTag(tenantId));

  const creatorsResult = await listPublishedCreators(tenantId, {
    limit: maxCreators,
    locale,
  });

  if (!creatorsResult.ok) {
    return cachedReadFailure(creatorsResult.message);
  }

  return { ok: true, value: creatorsResult.value.creators };
};
