import { Badge } from "@publira/ui-components/badge";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import type { CachedReadResult } from "@publira/utils/cached-read";
import { Suspense } from "react";

import { AgeRatedVisibility } from "#components/age-rated-visibility";
import { AgeRatingBadge } from "#components/age-rating-badge";
import { CreatorCredits } from "#components/creator-credits";
import { EyeCatchFrame } from "#components/eye-catch-frame";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import type { SeriesListItem } from "#lib/catalog";
import { getCatalogTopPopularSeries } from "#lib/catalog-top";
import type { CatalogTopPopularSeries } from "#lib/catalog-top";
import { getLocale } from "#lib/locale";
import { getTenantId } from "#lib/tenant-id";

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
const PopularSeries = async () => {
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

export const PopularSeriesSection = () => (
  <SectionErrorBoundary
    title={
      <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
        <Message message="storefront.top.recommended_error" />
      </Suspense>
    }
  >
    <Suspense fallback={<PopularSectionSkeleton />}>
      <PopularSeries />
    </Suspense>
  </SectionErrorBoundary>
);
