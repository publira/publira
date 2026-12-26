import { Badge } from "@publira/ui-components/badge";
import { LinkButton } from "@publira/ui-components/button";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { formatDate, formatWeekdayName } from "@publira/utils";
import type { CachedReadResult } from "@publira/utils/cached-read";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import type { Metadata } from "next";
import { Suspense } from "react";

import { AgeRatedVisibility } from "#components/age-rated-visibility";
import { AgeRatingBadge } from "#components/age-rating-badge";
import { CreatorCredits } from "#components/creator-credits";
import { EyeCatchFrame } from "#components/eye-catch-frame";
import { EyeCatchThumbnail } from "#components/eye-catch-thumbnail";
import { FreeUntilBadge } from "#components/free-until-badge";
import { GenreChips } from "#components/genre-chips";
import { JsonLd } from "#components/json-ld";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { RelativeTime } from "#components/relative-time";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import * as SeriesShelf from "#components/series-shelf";
import { listPublishedGenres } from "#lib/catalog";
import type { SeriesListItem } from "#lib/catalog";
import {
  getCatalogTopFeaturedCreators,
  getCatalogTopFeaturedLabels,
  getCatalogTopFeaturedWork,
  getCatalogTopFreeSeries,
  getCatalogTopNewEpisodes,
  getCatalogTopPopularSeries,
  getCatalogTopUpdatedSeries,
  getCatalogTopWeeklySchedule,
} from "#lib/catalog-top";
import type {
  CatalogTopEpisodeItem,
  CatalogTopPopularSeries,
  CatalogTopUpdatedSeriesItem,
} from "#lib/catalog-top";
import { episodePath } from "#lib/episode-path";
import { organizationJsonLd, websiteJsonLd } from "#lib/json-ld";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { pageOpenGraphMetadata } from "#lib/open-graph";
import { listMyRecentSeries } from "#lib/reading-progress";
import { getSiteOpenGraphCard } from "#lib/site-open-graph-card";
import { getTenantDisplayTimeZone } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";
import { tenantLocaleAlternates } from "#lib/tenant-locale-path";

import { CampaignBannersSection } from "./_components/campaign-banners";
import * as WeeklySchedule from "./_components/weekly-schedule";

type EpisodeLinkSource = CatalogTopEpisodeItem & {
  episodePublicId?: string;
  seriesPublicId?: string;
};

type UpdatedSeriesLinkSource = CatalogTopUpdatedSeriesItem & {
  latestEpisodePublicId?: string;
  seriesPublicId?: string;
};

const resolveEpisodeLinkIds = (
  episode: EpisodeLinkSource
): { episodeId: string; seriesId: string } | null => {
  const episodeId =
    ("episodeId" in episode ? episode.episodeId : undefined) ??
    ("episodePublicId" in episode ? episode.episodePublicId : undefined) ??
    "";

  const seriesId =
    ("seriesId" in episode ? episode.seriesId : undefined) ??
    ("seriesPublicId" in episode ? episode.seriesPublicId : undefined) ??
    "";

  if (!episodeId || !seriesId) {
    return null;
  }

  return { episodeId, seriesId };
};

const resolveUpdatedSeriesLinkIds = (
  item: UpdatedSeriesLinkSource
): { latestEpisodeId: string; seriesId: string } | null => {
  const latestEpisodeId =
    ("latestEpisodeId" in item ? item.latestEpisodeId : undefined) ??
    ("latestEpisodePublicId" in item
      ? item.latestEpisodePublicId
      : undefined) ??
    "";

  const seriesId =
    ("seriesId" in item ? item.seriesId : undefined) ??
    ("seriesPublicId" in item ? item.seriesPublicId : undefined) ??
    "";

  if (!latestEpisodeId || !seriesId) {
    return null;
  }

  return { latestEpisodeId, seriesId };
};

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

export const generateMetadata = async (): Promise<Metadata> => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [site, t, alternates] = await Promise.all([
    getSiteOpenGraphCard(),
    getMessagesFor(locale),
    tenantLocaleAlternates(tenantId, locale, "/"),
  ]);

  // This page shares a route segment with `(site)/layout.tsx`, so Next.js does
  // not apply that layout's `title.template`. Compose the full tab title here.
  // The card is the site's own, which this page is.
  return {
    ...pageOpenGraphMetadata({ alternates, site, title: site.siteName }),
    alternates,
    title: {
      absolute: `${t("storefront.top.metadata_title")} | ${site.siteName}`,
    },
  };
};

const FeaturedWorkSkeleton = () => (
  <div className="grid gap-5">
    <Skeleton className="aspect-16/7 w-full rounded-surface" />
    <div className="grid gap-3">
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-10 w-48" />
    </div>
  </div>
);

const ShelfSkeleton = ({ count = 6 }: { count?: number }) => (
  <div className="grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-6">
    {Array.from({ length: count }, (_, index) => (
      <div className="grid gap-2" key={index}>
        <Skeleton className="aspect-3/4 w-full rounded-surface" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-3 w-2/3" />
      </div>
    ))}
  </div>
);

/**
 * The popularity shelf's own frame, since that section draws its heading from
 * the same read as its cards: without the heading here, the row below it would
 * jump into place under a line that appeared a moment later.
 */
const PopularSectionSkeleton = () => (
  <section>
    <div className="flex items-baseline justify-between gap-4 border-b border-border pb-2">
      <SkeletonLine className="h-5 w-32" />
      <SkeletonLine className="h-4 w-16" />
    </div>
    <div className="mt-6">
      <ShelfSkeleton />
    </div>
  </section>
);

const EpisodeRowsSkeleton = ({ count = 6 }: { count?: number }) => (
  <div className="divide-y divide-border">
    {Array.from({ length: count }, (_, index) => (
      <div className="flex items-center gap-4 py-3" key={index}>
        <Skeleton className="size-14 shrink-0 rounded-control" />
        <div className="flex-1 sm:flex sm:items-baseline sm:gap-4">
          <Skeleton className="h-4 w-2/3 sm:flex-1" />
          <div className="mt-2 flex items-baseline justify-between gap-3 sm:mt-0 sm:w-64 sm:shrink-0">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-3 w-16" />
          </div>
        </div>
      </div>
    ))}
  </div>
);

const NameListSkeleton = ({ count = 6 }: { count?: number }) => (
  <div className="divide-y divide-border">
    {Array.from({ length: count }, (_, index) => (
      <div
        className="flex items-baseline justify-between gap-4 py-3"
        key={index}
      >
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-3 w-20" />
      </div>
    ))}
  </div>
);

/** As many offers as the other rows on this page show. */
const maxContinueReading = 6;

/**
 * The reader's own "continue reading" row.
 *
 * It owns its heading rather than receiving one from the page, because a guest
 * and a reader who is in the middle of nothing must see the home page they
 * have always seen — heading included. It reads the session inside its own
 * `<Suspense>` so the static shell is unaffected, which is the same footing the
 * popularity shelf below stands on when it has a reader's recommendations to
 * show.
 */
const ContinueReadingSection = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const result = await listMyRecentSeries(tenantId, {
    limit: maxContinueReading,
    locale,
  });

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.continue_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  if (result.series.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="continue-reading">
      <div className="border-b border-border pb-2">
        <h2 className="font-serif text-xl leading-tight" id="continue-reading">
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="storefront.top.continue_heading" />
          </Suspense>
        </h2>
      </div>
      <ol className="mt-2 divide-y divide-border">
        {result.series.map(({ episode, series }) => (
          <AgeRatedVisibility key={series.publicId} rating={series.ageRating}>
            <li>
              <LocaleLink
                className="group flex items-center gap-4 py-3"
                href={episodePath(series.publicId, episode.publicId)}
              >
                <EyeCatchThumbnail
                  alt={series.title}
                  variants={series.eyeCatchImageVariants}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-10" />}
                      >
                        <Message
                          message="storefront.common.episode_number"
                          values={{ number: episode.orderIndex }}
                        />
                      </Suspense>
                    </span>
                    <span className="truncate underline-offset-4 group-hover:underline">
                      {episode.title}
                    </span>
                  </span>
                  <span className="block truncate text-sm text-muted-foreground">
                    {series.title}
                  </span>
                </span>
              </LocaleLink>
            </li>
          </AgeRatedVisibility>
        ))}
      </ol>
    </section>
  );
};

/**
 * The way into the catalogue that is neither a shelf nor a search box: the
 * tenant's own classification, as one row of links.
 *
 * A tenant that curates no genre draws nothing at all, heading included, the
 * way the continue-reading module does for a reader with no history: a heading
 * over an empty row would announce a classification this site does not have.
 */
const GenresSection = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const result = await listPublishedGenres(tenantId, locale);

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.genres_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  if (result.value.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="browse-genres">
      <div className="flex items-baseline justify-between gap-4 border-b border-border pb-2">
        <h2 className="font-serif text-xl leading-tight" id="browse-genres">
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="storefront.top.genres_heading" />
          </Suspense>
        </h2>
        <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
          <LocaleLink
            className="text-sm text-primary underline underline-offset-4"
            href="/genres"
          >
            <Message message="storefront.top.view_all" />
          </LocaleLink>
        </Suspense>
      </div>
      <div className="mt-4">
        <GenreChips genres={result.value} />
      </div>
    </section>
  );
};

/**
 * The serials of the week, one day at a time, opened on the day it is where
 * the tenant publishes.
 *
 * Which day that is comes out of the read rather than off this page's clock:
 * the module is prerendered like every other one here, so a weekday resolved
 * at render time would be the day the shell was built on. It is resolved
 * inside the cached read instead, under a tag the `roll-tenant-day` batch
 * drops when the tenant's calendar day turns — once a day, and only this
 * module's entry. Making the page itself request-time would answer the same
 * question by giving up the prerender of everything on it.
 *
 * The zone is the tenant's rather than the server's: which day it is where the
 * process happens to run says nothing about when the next episode arrives.
 *
 * A tenant whose series keep no weekly schedule draws nothing at all, heading
 * included, the way the genre module does — seven empty days would present a
 * schedule this site does not keep.
 */
const WeeklyScheduleSection = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [timeZone, t] = await Promise.all([
    getTenantDisplayTimeZone(tenantId),
    getMessagesFor(locale),
  ]);

  const result = await getCatalogTopWeeklySchedule(tenantId, {
    locale,
    timeZone,
  });

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.schedule_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const { days, openWeekday } = result.value;

  if (days.every((day) => day.series.length === 0)) {
    return null;
  }

  return (
    <section aria-labelledby="weekly-schedule">
      <div className="border-b border-border pb-2">
        <h2 className="font-serif text-xl leading-tight" id="weekly-schedule">
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="storefront.top.schedule_heading" />
          </Suspense>
        </h2>
      </div>
      <div className="mt-4">
        <WeeklySchedule.Root defaultWeekday={openWeekday}>
          <WeeklySchedule.Days
            aria-label={t("storefront.top.schedule_days_aria")}
          >
            {days.map((day) => (
              <WeeklySchedule.Day key={day.weekday} weekday={day.weekday}>
                {/* A weekday is calendar data, so it comes from `Intl` in the
                    reader's language rather than from the catalog. */}
                {formatWeekdayName(day.weekday, { locale, style: "short" })}
              </WeeklySchedule.Day>
            ))}
          </WeeklySchedule.Days>
          {days.map((day) => (
            <WeeklySchedule.DayPanel key={day.weekday} weekday={day.weekday}>
              {day.series.length > 0 ? (
                <SeriesShelf.Root
                  hideUntilConfirmed
                  locale={locale}
                  series={day.series}
                />
              ) : (
                <EmptyState.Root>
                  <EmptyState.Description>
                    <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                      <Message message="storefront.top.schedule_day_empty" />
                    </Suspense>
                  </EmptyState.Description>
                </EmptyState.Root>
              )}
            </WeeklySchedule.DayPanel>
          ))}
        </WeeklySchedule.Root>
      </div>
    </section>
  );
};

/**
 * The work the page opens with.
 *
 * Its title is the page's `<h1>`: a reader arrives for a work, so the first
 * thing the page names is one, rather than the site they are already looking
 * at. An empty catalogue has no work to open with and draws nothing — the
 * recommendation section below it is what says the catalogue is empty.
 */
const FeaturedWorkSection = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [result, timeZone] = await Promise.all([
    getCatalogTopFeaturedWork(tenantId, { locale }),
    getTenantDisplayTimeZone(tenantId),
  ]);

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.featured_work_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const featured = result.value;

  if (!featured) {
    return null;
  }

  const { latestEpisode } = featured;

  return (
    <AgeRatedVisibility rating={featured.ageRating}>
      <section>
        <LocaleLink
          className="group block"
          href={`/series/${featured.seriesId}`}
        >
          <EyeCatchFrame
            alt={featured.seriesTitle}
            className="aspect-16/7 w-full rounded-surface"
            fetchPriority="high"
            loading="eager"
            preferredType="landscape"
            sizes="(max-width: 1200px) 100vw, 1152px"
            variants={featured.eyeCatchImageVariants}
          >
            <span className="font-serif text-2xl leading-tight text-muted-foreground">
              {featured.seriesTitle}
            </span>
          </EyeCatchFrame>
          <h1 className="mt-5 font-serif text-3xl leading-tight underline-offset-4 group-hover:underline">
            {featured.seriesTitle}
          </h1>
        </LocaleLink>
        {featured.ageRating ? (
          <div className="mt-2">
            <AgeRatingBadge rating={featured.ageRating} />
          </div>
        ) : null}
        {featured.credits.length > 0 && (
          <p className="mt-2">
            <CreatorCredits credits={featured.credits} locale={locale} />
          </p>
        )}
        {latestEpisode && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
            <p className="text-sm text-muted-foreground">
              <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                <Message message="storefront.top.latest_update" />
              </Suspense>{" "}
              <span className="text-foreground tabular-nums">
                <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                  <Message
                    message="storefront.common.episode_number"
                    values={{ number: latestEpisode.orderIndex }}
                  />
                </Suspense>
              </span>{" "}
              <span className="text-foreground">{latestEpisode.title}</span>{" "}
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message
                  message="storefront.top.published_on"
                  values={{
                    date: formatDate(latestEpisode.publishedAt, {
                      fallback: "",
                      locale,
                      timeZone,
                    }),
                  }}
                />
              </Suspense>
            </p>
            <Suspense fallback={<SkeletonButton className="w-40" size="lg" />}>
              <LinkButton
                render={
                  <LocaleLink
                    href={episodePath(
                      featured.seriesId,
                      latestEpisode.episodeId
                    )}
                  />
                }
                size="lg"
                variant="secondary"
              >
                <Message
                  message="storefront.top.read_episode"
                  values={{ number: latestEpisode.orderIndex }}
                />
              </LinkButton>
            </Suspense>
          </div>
        )}
      </section>
    </AgeRatedVisibility>
  );
};

/** One card of the popularity shelf, with or without a position above it. */
const PopularSeriesCard = async ({
  rank,
  series,
}: {
  rank?: number;
  series: SeriesListItem;
}) => {
  const locale = await getLocale();

  return (
    <LocaleLink className="group block" href={`/series/${series.publicId}`}>
      <EyeCatchFrame
        alt={series.title}
        className="aspect-3/4 w-full rounded-surface"
        preferredType="portrait"
        sizes="(max-width: 640px) 33vw, 16vw"
        variants={series.eyeCatchImageVariants}
      >
        <span className="line-clamp-4 font-serif text-xs leading-tight text-muted-foreground">
          {series.title}
        </span>
      </EyeCatchFrame>
      {rank !== undefined && (
        <span className="mt-2 block font-serif text-sm leading-tight text-primary tabular-nums">
          <Suspense fallback={<SkeletonLine className="h-4 w-10" />}>
            <Message
              message="storefront.ranking.rank_position"
              values={{ rank }}
            />
          </Suspense>
        </span>
      )}
      <span className="mt-2 block font-serif text-sm leading-tight underline-offset-4 group-hover:underline">
        {series.title}
      </span>
      {series.credits.length > 0 && (
        <span className="mt-1 line-clamp-2 block text-xs">
          <CreatorCredits credits={series.credits} locale={locale} />
        </span>
      )}
      {(series.ageRating || series.freeEpisodeCount > 0) && (
        <span className="mt-2 flex flex-wrap gap-2">
          <AgeRatingBadge rating={series.ageRating} />
          {series.freeEpisodeCount > 0 && (
            <Badge tone="success">
              <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                <Message
                  message="storefront.common.free_episode_count"
                  values={{ count: series.freeEpisodeCount }}
                />
              </Suspense>
            </Badge>
          )}
        </span>
      )}
    </LocaleLink>
  );
};

/**
 * What stands under the popularity heading: the chart, the cold-start shelf,
 * or what went wrong. It takes the result rather than reading again, so the
 * heading above it and the cards below it cannot disagree about which of the
 * two the tenant has.
 */
const PopularSeriesShelf = ({
  result,
}: {
  result: CachedReadResult<CatalogTopPopularSeries>;
}) => {
  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.recommended_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const popular = result.value;

  if (popular.kind === "ranked") {
    return (
      <ul className="grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-6">
        {popular.rankedSeries.map(({ rank, series }) => (
          <li key={series.publicId}>
            <PopularSeriesCard rank={rank} series={series} />
          </li>
        ))}
      </ul>
    );
  }

  if (popular.series.length === 0) {
    return (
      <EmptyState.Root>
        <EmptyState.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="storefront.top.recommended_empty" />
          </Suspense>
        </EmptyState.Description>
      </EmptyState.Root>
    );
  }

  return (
    <ul className="grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-6">
      {popular.series.map((series) => (
        <AgeRatedVisibility key={series.publicId} rating={series.ageRating}>
          <li>
            <PopularSeriesCard series={series} />
          </li>
        </AgeRatedVisibility>
      ))}
    </ul>
  );
};

/**
 * The popularity shelf: the week's chart where the ranking batch has run, and
 * the recommendation order where it has not.
 *
 * It owns its heading and its "view all" link, because both of them say which
 * of the two the reader is looking at — a chart is headed "Top 10 this week"
 * and leads to `/ranking`, a cold-start shelf keeps the wording and the
 * destination the page has always had. A failed read is the cold-start shape
 * too: `/series` is a list that always exists.
 *
 * The cold-start shelf is ordered for the signed-in reader and shared only
 * with guests, so on a tenant the ranking batch has not reached this section
 * reads the session; a ranked tenant's chart never does.
 */
const PopularSeriesSection = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const result = await getCatalogTopPopularSeries(tenantId, { locale });
  const ranked = result.ok && result.value.kind === "ranked";

  return (
    <section aria-labelledby="popular-works">
      <div className="flex items-baseline justify-between gap-4 border-b border-border pb-2">
        <h2 className="font-serif text-xl leading-tight" id="popular-works">
          <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
            {ranked ? (
              <Message message="storefront.top.ranking_heading" />
            ) : (
              <Message message="storefront.top.recommended_heading" />
            )}
          </Suspense>
        </h2>
        <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
          <LocaleLink
            className="text-sm text-primary underline underline-offset-4"
            href={ranked ? "/ranking" : "/series"}
          >
            <Message message="storefront.top.view_all" />
          </LocaleLink>
        </Suspense>
      </div>
      <div className="mt-6">
        <PopularSeriesShelf result={result} />
      </div>
    </section>
  );
};

/**
 * Where a reader can start without paying.
 *
 * The shelf is the same one the series list draws, so the free-episode count on
 * each cover is the one every other list shows; what this module adds is that
 * every cover on it has such a count.
 */
const FreeSeriesSection = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const result = await getCatalogTopFreeSeries(tenantId, { locale });

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.free_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const freeSeries = result.value;

  if (freeSeries.length === 0) {
    return (
      <EmptyState.Root>
        <EmptyState.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="storefront.top.free_empty" />
          </Suspense>
        </EmptyState.Description>
      </EmptyState.Root>
    );
  }

  return (
    <SeriesShelf.Root hideUntilConfirmed locale={locale} series={freeSeries} />
  );
};

const NewEpisodesSection = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [result, timeZone] = await Promise.all([
    getCatalogTopNewEpisodes(tenantId, { locale }),
    getTenantDisplayTimeZone(tenantId),
  ]);

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.new_episodes_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const newEpisodes = result.value;

  if (newEpisodes.length === 0) {
    return (
      <EmptyState.Root>
        <EmptyState.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="storefront.top.new_episodes_empty" />
          </Suspense>
        </EmptyState.Description>
      </EmptyState.Root>
    );
  }

  return (
    <ol className="divide-y divide-border">
      {newEpisodes.map((episode) => {
        const ids = resolveEpisodeLinkIds(episode);

        if (!ids) {
          return null;
        }

        return (
          <AgeRatedVisibility
            key={`${ids.seriesId}-${ids.episodeId}`}
            rating={episode.ageRating}
          >
            <li>
              <LocaleLink
                className="group flex items-center gap-4 py-3"
                href={episodePath(ids.seriesId, ids.episodeId)}
              >
                <EyeCatchThumbnail
                  alt={episode.seriesTitle}
                  variants={episode.eyeCatchImageVariants}
                />
                <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-4">
                  {/* The badge of a free period takes a line of its own, so
                  that on a phone it does not squeeze the title to nothing. */}
                  <span className="grid min-w-0 flex-1 justify-items-start gap-1">
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-10" />}
                        >
                          <Message
                            message="storefront.common.episode_number"
                            values={{ number: episode.episodeOrderIndex }}
                          />
                        </Suspense>
                      </span>
                      <span className="truncate underline-offset-4 group-hover:underline">
                        {episode.episodeTitle}
                      </span>
                    </span>
                    {episode.freeUntil ? (
                      <FreeUntilBadge
                        freeUntil={episode.freeUntil}
                        locale={locale}
                        timeZone={timeZone}
                      />
                    ) : null}
                  </span>
                  <span className="flex items-baseline justify-between gap-3 text-sm text-muted-foreground sm:w-64 sm:shrink-0">
                    <span className="truncate">{episode.seriesTitle}</span>
                    <span className="shrink-0">
                      <RelativeTime
                        absolute={formatDate(episode.publishedAt, {
                          fallback: "",
                          locale,
                          timeZone,
                        })}
                        timeZone={timeZone}
                        value={episode.publishedAt}
                      />
                    </span>
                  </span>
                </span>
              </LocaleLink>
            </li>
          </AgeRatedVisibility>
        );
      })}
    </ol>
  );
};

const UpdatedSeriesSection = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [result, timeZone] = await Promise.all([
    getCatalogTopUpdatedSeries(tenantId, { locale }),
    getTenantDisplayTimeZone(tenantId),
  ]);

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.updated_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const updatedSeries = result.value;

  if (updatedSeries.length === 0) {
    return (
      <EmptyState.Root>
        <EmptyState.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="storefront.top.updated_empty" />
          </Suspense>
        </EmptyState.Description>
      </EmptyState.Root>
    );
  }

  return (
    <ol className="divide-y divide-border">
      {updatedSeries.map((item) => {
        const ids = resolveUpdatedSeriesLinkIds(item);

        if (!ids) {
          return null;
        }

        return (
          <AgeRatedVisibility key={ids.seriesId} rating={item.ageRating}>
            <li>
              <LocaleLink
                className="group flex items-center gap-4 py-3"
                href={episodePath(ids.seriesId, ids.latestEpisodeId)}
              >
                <EyeCatchThumbnail
                  alt={item.seriesTitle}
                  variants={item.eyeCatchImageVariants}
                />
                <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-4">
                  <span className="flex min-w-0 flex-1 items-baseline gap-2">
                    <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-10" />}
                      >
                        <Message
                          message="storefront.common.episode_number"
                          values={{ number: item.latestEpisodeOrderIndex }}
                        />
                      </Suspense>
                    </span>
                    <span className="truncate underline-offset-4 group-hover:underline">
                      {item.latestEpisodeTitle}
                    </span>
                  </span>
                  <span className="flex items-baseline justify-between gap-3 text-sm text-muted-foreground sm:w-64 sm:shrink-0">
                    <span className="truncate">{item.seriesTitle}</span>
                    <span className="shrink-0">
                      <RelativeTime
                        absolute={formatDate(item.latestPublishedAt, {
                          fallback: "",
                          locale,
                          timeZone,
                        })}
                        timeZone={timeZone}
                        value={item.latestPublishedAt}
                      />
                    </span>
                  </span>
                </span>
              </LocaleLink>
            </li>
          </AgeRatedVisibility>
        );
      })}
    </ol>
  );
};

const FeaturedLabelsSection = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const result = await getCatalogTopFeaturedLabels(tenantId, { locale });

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.featured_labels_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const featuredLabels = result.value;

  if (featuredLabels.length === 0) {
    return (
      <EmptyState.Root>
        <EmptyState.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="storefront.top.featured_labels_empty" />
          </Suspense>
        </EmptyState.Description>
      </EmptyState.Root>
    );
  }

  return (
    <ul className="divide-y divide-border">
      {featuredLabels.map((label) => (
        <li key={label.publicId}>
          <LocaleLink
            className="group flex items-baseline justify-between gap-4 py-3"
            href={`/labels/${label.publicId}`}
          >
            <span className="truncate underline-offset-4 group-hover:underline">
              {label.name}
            </span>
            <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
              <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                <Message
                  message="storefront.common.series_count"
                  values={{ count: label.seriesCount }}
                />
              </Suspense>
            </span>
          </LocaleLink>
        </li>
      ))}
    </ul>
  );
};

const FeaturedCreatorsSection = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const result = await getCatalogTopFeaturedCreators(tenantId, { locale });

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.featured_creators_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const featuredCreators = result.value;

  if (featuredCreators.length === 0) {
    return (
      <EmptyState.Root>
        <EmptyState.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="storefront.top.featured_creators_empty" />
          </Suspense>
        </EmptyState.Description>
      </EmptyState.Root>
    );
  }

  return (
    <ul className="divide-y divide-border">
      {featuredCreators.map((creator) => (
        <li key={creator.id}>
          <LocaleLink
            className="group flex items-baseline justify-between gap-4 py-3"
            href={`/creators/${creator.id}`}
          >
            <span className="truncate underline-offset-4 group-hover:underline">
              {creator.name}
            </span>
            <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
              <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                <Message
                  message="storefront.common.series_count"
                  values={{ count: creator.seriesCount }}
                />
              </Suspense>
            </span>
          </LocaleLink>
        </li>
      ))}
    </ul>
  );
};

const Page = () => (
  /* Four times the largest space a section keeps inside itself, so a boundary
     reads before its heading does. */
  <div className="mx-auto grid max-w-6xl gap-24 px-6 py-10">
    {/* The site and the tenant behind it, for a search engine. */}
    <Suspense fallback={null}>
      <JsonLd build={websiteJsonLd} />
      <JsonLd build={organizationJsonLd} />
    </Suspense>

    {/* No fallback: a tenant with no campaign on keeps no space for one. */}
    <SectionErrorBoundary
      title={
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="storefront.top.campaign_banners_error" />
        </Suspense>
      }
    >
      <Suspense fallback={null}>
        <CampaignBannersSection />
      </Suspense>
    </SectionErrorBoundary>

    <SectionErrorBoundary
      title={
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="storefront.top.featured_work_error" />
        </Suspense>
      }
    >
      <Suspense fallback={<FeaturedWorkSkeleton />}>
        <FeaturedWorkSection />
      </Suspense>
    </SectionErrorBoundary>

    <SectionErrorBoundary
      title={
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="storefront.top.continue_error" />
        </Suspense>
      }
    >
      <Suspense fallback={null}>
        <ContinueReadingSection />
      </Suspense>
    </SectionErrorBoundary>

    <SectionErrorBoundary
      title={
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="storefront.top.genres_error" />
        </Suspense>
      }
    >
      <Suspense fallback={null}>
        <GenresSection />
      </Suspense>
    </SectionErrorBoundary>

    <SectionErrorBoundary
      title={
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="storefront.top.schedule_error" />
        </Suspense>
      }
    >
      <Suspense fallback={null}>
        <WeeklyScheduleSection />
      </Suspense>
    </SectionErrorBoundary>

    <section aria-labelledby="new-episodes">
      <div className="border-b border-border pb-2">
        <h2 className="font-serif text-xl leading-tight" id="new-episodes">
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="storefront.top.new_episodes_heading" />
          </Suspense>
        </h2>
      </div>
      <div className="mt-2">
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.new_episodes_error" />
            </Suspense>
          }
        >
          <Suspense fallback={<EpisodeRowsSkeleton />}>
            <NewEpisodesSection />
          </Suspense>
        </SectionErrorBoundary>
      </div>
    </section>

    <SectionErrorBoundary
      title={
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="storefront.top.recommended_error" />
        </Suspense>
      }
    >
      <Suspense fallback={<PopularSectionSkeleton />}>
        <PopularSeriesSection />
      </Suspense>
    </SectionErrorBoundary>

    <section aria-labelledby="free-series">
      <div className="flex items-baseline justify-between gap-4 border-b border-border pb-2">
        <h2 className="font-serif text-xl leading-tight" id="free-series">
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="storefront.top.free_heading" />
          </Suspense>
        </h2>
        {/* The same shelf as a full list: the series a reader can start
            without paying, which is what this module shows six of. */}
        <Suspense fallback={<SkeletonLine className="inline-block h-4 w-16" />}>
          <LocaleLink
            className="text-sm text-primary underline underline-offset-4"
            href="/series?free=1"
          >
            <Message message="storefront.top.view_all" />
          </LocaleLink>
        </Suspense>
      </div>
      <div className="mt-6">
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.free_error" />
            </Suspense>
          }
        >
          <Suspense fallback={<SeriesShelf.Skeleton />}>
            <FreeSeriesSection />
          </Suspense>
        </SectionErrorBoundary>
      </div>
    </section>

    <section aria-labelledby="updated-series">
      <div className="flex items-baseline justify-between gap-4 border-b border-border pb-2">
        <h2 className="font-serif text-xl leading-tight" id="updated-series">
          <Suspense fallback={<SkeletonLine className="h-5 w-36" />}>
            <Message message="storefront.top.updated_heading" />
          </Suspense>
        </h2>
        <Suspense fallback={<SkeletonLine className="inline-block h-4 w-16" />}>
          <LocaleLink
            className="text-sm text-primary underline underline-offset-4"
            href="/series"
          >
            <Message message="storefront.top.view_all" />
          </LocaleLink>
        </Suspense>
      </div>
      <div className="mt-2">
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.updated_error" />
            </Suspense>
          }
        >
          <Suspense fallback={<EpisodeRowsSkeleton />}>
            <UpdatedSeriesSection />
          </Suspense>
        </SectionErrorBoundary>
      </div>
    </section>

    <div className="grid gap-24 md:grid-cols-2 md:gap-12">
      <section aria-labelledby="featured-labels">
        <div className="flex items-baseline justify-between gap-4 border-b border-border pb-2">
          <h2 className="font-serif text-xl leading-tight" id="featured-labels">
            <Suspense fallback={<SkeletonLine className="h-5 w-36" />}>
              <Message message="storefront.top.featured_labels_heading" />
            </Suspense>
          </h2>
          <Suspense
            fallback={<SkeletonLine className="inline-block h-4 w-16" />}
          >
            <LocaleLink
              className="text-sm text-primary underline underline-offset-4"
              href="/labels"
            >
              <Message message="storefront.top.view_all" />
            </LocaleLink>
          </Suspense>
        </div>
        <div className="mt-2">
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="storefront.top.featured_labels_error" />
              </Suspense>
            }
          >
            <Suspense fallback={<NameListSkeleton />}>
              <FeaturedLabelsSection />
            </Suspense>
          </SectionErrorBoundary>
        </div>
      </section>

      <section aria-labelledby="featured-creators">
        <div className="flex items-baseline justify-between gap-4 border-b border-border pb-2">
          <h2
            className="font-serif text-xl leading-tight"
            id="featured-creators"
          >
            <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
              <Message message="storefront.top.featured_creators_heading" />
            </Suspense>
          </h2>
          <Suspense
            fallback={<SkeletonLine className="inline-block h-4 w-16" />}
          >
            <LocaleLink
              className="text-sm text-primary underline underline-offset-4"
              href="/creators"
            >
              <Message message="storefront.top.view_all" />
            </LocaleLink>
          </Suspense>
        </div>
        <div className="mt-2">
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="storefront.top.featured_creators_error" />
              </Suspense>
            }
          >
            <Suspense fallback={<NameListSkeleton />}>
              <FeaturedCreatorsSection />
            </Suspense>
          </SectionErrorBoundary>
        </div>
      </section>
    </div>
  </div>
);

export default Page;
