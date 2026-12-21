import type { Locale } from "@publira/i18n";
import { ChevronDownIcon, ChevronUpIcon } from "@publira/icons";
import { Badge } from "@publira/ui-components/badge";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { cn, formatDateTime } from "@publira/utils";
import type { CachedReadResult } from "@publira/utils/cached-read";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { AgeRatingBadge } from "#components/age-rating-badge";
import * as AgeRatingGate from "#components/age-rating-gate";
import { CHIP } from "#components/chip";
import { CreatorCredits } from "#components/creator-credits";
import { EyeCatchThumbnail } from "#components/eye-catch-thumbnail";
import * as ListPagination from "#components/list-pagination";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { ageVerificationCovers } from "#lib/age-rating";
import type { NamedAgeRating } from "#lib/age-rating";
import { resolveAccessToken } from "#lib/api-client";
import {
  listPublishedGenres,
  listRankedSeries,
  listReaderRankedSeries,
} from "#lib/catalog";
import type {
  PublishedGenreItem,
  RankedSeriesPage,
  RankingAgeRatingName,
  RankingPeriodName,
} from "#lib/catalog";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { pageOpenGraphMetadata } from "#lib/open-graph";
import { getPageAlternates } from "#lib/page-alternates";
import { DEFAULT_RANKING_PERIOD, rankingHref } from "#lib/ranking-href";
import {
  ageRatingLeftToConfirm,
  getReaderProvenAgeRating,
  readerHasBirthDate,
} from "#lib/reader-age";
import { getSiteOpenGraphCard } from "#lib/site-open-graph-card";
import {
  getTenantAgeVerification,
  getTenantDisplayTimeZone,
} from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

import { RankingAgeGate } from "./_components/ranking-age-gate";
import { rankMovement } from "./_lib/rank-movement";
import { rankingAgeRatingsFor } from "./_lib/ranking-age-ratings";
import {
  parseRankingSearchParams,
  rankingGenreFor,
} from "./_lib/search-params";

const RANKING_PAGE_SIZE = 20;

type RankingPageProps = PageProps<"/[tenant_id]/[locale]/ranking">;

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id");

/**
 * The genre a chart URL names, or `null` when it names none of this tenant's.
 * The genre list is the whole classification and is read under the same
 * arguments by the metadata, the title, the tabs, and the chart, so all of
 * them share one `"use cache"` entry and one RPC.
 */
const findRankingGenre = (
  genres: readonly PublishedGenreItem[],
  genreId: string
): PublishedGenreItem | null =>
  genres.find((genre) => genre.publicId === genreId) ?? null;

/**
 * A rated chart is its own page rather than a duplicate of the all-ages one,
 * and what a crawler reads there is the age gate, so it stays out of the index.
 */
export const generateMetadata = async ({
  searchParams,
}: RankingPageProps): Promise<Metadata> => {
  const [resolvedSearchParams, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const { genre: genreId, rating } =
    parseRankingSearchParams(resolvedSearchParams);

  const [t, alternates, genres, site] = await Promise.all([
    getMessages(),
    getPageAlternates(
      rankingHref({ genre: genreId, period: DEFAULT_RANKING_PERIOD, rating })
    ),
    genreId
      ? listPublishedGenres(tenantId, locale)
      : { ok: true as const, value: [] },
    getSiteOpenGraphCard(),
  ]);

  const rankingMetadata = (title: string): Metadata => {
    const description = t("storefront.ranking.description");

    return {
      ...pageOpenGraphMetadata({ alternates, description, site, title }),
      alternates,
      description,
      title,
    };
  };

  if (genreId) {
    // An unavailable genre reads as "not found" for the `<title>` alone; the
    // chart below says what actually happened.
    const genre =
      genres.ok && rankingGenreFor(rating, genreId)
        ? findRankingGenre(genres.value, genreId)
        : null;

    return genre
      ? rankingMetadata(
          t("storefront.ranking.list_title_genre", { genre: genre.name })
        )
      : { title: t("storefront.genres.not_found_title") };
  }

  if (rating === "all") {
    return rankingMetadata(t("storefront.ranking.list_title"));
  }

  return {
    ...rankingMetadata(
      rating === "r18"
        ? t("storefront.ranking.list_title_r18")
        : t("storefront.ranking.list_title_r15")
    ),
    robots: { index: false },
  };
};

/**
 * What a position did since the period before it.
 *
 * Every state is a sentence rather than an arrow alone: an arrow says which
 * direction but not how far, and says nothing at all to a reader who cannot
 * see it. The chevrons are decoration on top of that sentence.
 */
const RankMovementMarker = ({
  previousRank,
  rank,
}: {
  previousRank: number | undefined;
  rank: number;
}) => {
  const movement = rankMovement(rank, previousRank);

  if (movement.kind === "new") {
    return (
      <Badge tone="info">
        <Suspense fallback={<SkeletonLine className="h-4 w-8" />}>
          <Message message="storefront.ranking.movement_new" />
        </Suspense>
      </Badge>
    );
  }

  if (movement.kind === "same") {
    return (
      <span className="text-xs text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
          <Message message="storefront.ranking.movement_none" />
        </Suspense>
      </span>
    );
  }

  if (movement.kind === "up") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-success">
        <ChevronUpIcon aria-hidden="true" className="size-3.5" />
        <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
          <Message
            message="storefront.ranking.movement_up"
            values={{ count: movement.steps }}
          />
        </Suspense>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
      <ChevronDownIcon aria-hidden="true" className="size-3.5" />
      <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
        <Message
          message="storefront.ranking.movement_down"
          values={{ count: movement.steps }}
        />
      </Suspense>
    </span>
  );
};

const RankingRowsSkeleton = ({ count = 10 }: { count?: number }) => (
  <div className="divide-y divide-border">
    {Array.from({ length: count }, (_, index) => (
      <div className="flex items-center gap-3 py-3 sm:gap-4" key={index}>
        <Skeleton className="h-6 w-16 shrink-0" />
        <Skeleton className="size-14 shrink-0 rounded-control" />
        <div className="flex-1">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="mt-2 h-3 w-1/3" />
        </div>
      </div>
    ))}
  </div>
);

const RankingTabsSkeleton = () => (
  <div className="flex gap-2">
    <Skeleton className="h-9 w-24 rounded-control" />
    <Skeleton className="h-9 w-24 rounded-control" />
  </div>
);

const rankingTabClassName = (isCurrent: boolean): string =>
  cn(
    "rounded-control border px-4 py-2 text-sm",
    isCurrent
      ? "border-primary bg-primary/10 text-primary"
      : "border-border text-muted-foreground hover:text-foreground"
  );

/**
 * A genre chip, marked the way the current period tab is when it is the chart
 * on screen.
 */
const rankingGenreChipClassName = (isCurrent: boolean): string =>
  cn(CHIP, isCurrent && "border-primary bg-primary/10 text-primary");

/**
 * The ratings this reader may open. The session is read only where the
 * tenant's rule covers a rating, since that is the only case it decides.
 */
const getReaderRankingAgeRatings = async (
  tenantId: string
): Promise<RankingAgeRatingName[]> => {
  const rule = await getTenantAgeVerification(tenantId);

  const provenAgeRating =
    rule === "none" ? undefined : await getReaderProvenAgeRating(tenantId);

  return rankingAgeRatingsFor(rule, provenAgeRating);
};

/**
 * The charts, as links rather than as a control: which one is shown is part
 * of the address, so a reader can bookmark the chart they follow.
 *
 * The ratings come first, because each is a chart of its own with both
 * periods, and they are drawn only where the reader has more than all-ages to
 * choose from. A rated chart is tenant-wide, so its tab leaves the genre out.
 *
 * The genres follow the periods, on the all-ages chart alone since that is the
 * only one a genre has. Changing genre drops the token and starts at the top
 * of the chart it switches to, the way a tab does.
 */
const RankingTabs = async ({
  searchParams,
}: {
  searchParams: RankingPageProps["searchParams"];
}) => {
  const [resolvedSearchParams, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const { genre, period, rating } =
    parseRankingSearchParams(resolvedSearchParams);

  const [t, ratings, genres] = await Promise.all([
    getMessagesFor(locale),
    getReaderRankingAgeRatings(tenantId),
    listPublishedGenres(tenantId, locale),
  ]);

  // The genres are a way into the chart rather than the chart itself, so a
  // failed read leaves the row out and the tabs above it standing.
  const genreItems = genres.ok ? genres.value : [];

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-x-6 gap-y-3">
        {ratings.length > 1 ? (
          <nav
            aria-label={t("storefront.ranking.rating_nav")}
            className="flex gap-2"
          >
            <LocaleLink
              aria-current={rating === "all" ? "page" : undefined}
              className={rankingTabClassName(rating === "all")}
              href={rankingHref({ genre, period, rating: "all" })}
            >
              {t("storefront.ranking.rating_all")}
            </LocaleLink>
            {ratings.includes("r15") ? (
              <LocaleLink
                aria-current={rating === "r15" ? "page" : undefined}
                className={rankingTabClassName(rating === "r15")}
                href={rankingHref({ period, rating: "r15" })}
              >
                {t("storefront.common.age_rating_r15")}
              </LocaleLink>
            ) : null}
            {ratings.includes("r18") ? (
              <LocaleLink
                aria-current={rating === "r18" ? "page" : undefined}
                className={rankingTabClassName(rating === "r18")}
                href={rankingHref({ period, rating: "r18" })}
              >
                {t("storefront.common.age_rating_r18")}
              </LocaleLink>
            ) : null}
          </nav>
        ) : null}
        <nav
          aria-label={t("storefront.ranking.period_nav")}
          className="flex gap-2"
        >
          <LocaleLink
            aria-current={period === "daily" ? "page" : undefined}
            className={rankingTabClassName(period === "daily")}
            href={rankingHref({ genre, rating, period: "daily" })}
          >
            {t("storefront.ranking.period_daily")}
          </LocaleLink>
          <LocaleLink
            aria-current={period === "weekly" ? "page" : undefined}
            className={rankingTabClassName(period === "weekly")}
            href={rankingHref({ genre, rating, period: "weekly" })}
          >
            {t("storefront.ranking.period_weekly")}
          </LocaleLink>
        </nav>
      </div>
      {rating === "all" && genreItems.length > 0 ? (
        <nav aria-label={t("storefront.ranking.genre_nav")}>
          <ul className="flex flex-wrap gap-2">
            <li>
              <LocaleLink
                aria-current={genre === "" ? "page" : undefined}
                className={rankingGenreChipClassName(genre === "")}
                href={rankingHref({ period, rating })}
              >
                {t("storefront.ranking.genre_all")}
              </LocaleLink>
            </li>
            {genreItems.map((item) => (
              <li key={item.publicId}>
                <LocaleLink
                  aria-current={genre === item.publicId ? "page" : undefined}
                  className={rankingGenreChipClassName(genre === item.publicId)}
                  href={rankingHref({ genre: item.publicId, period, rating })}
                  lang={item.locale}
                >
                  {item.name}
                </LocaleLink>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </div>
  );
};

/**
 * The pagination's `<nav>`, and the one component on this screen that resolves
 * the accessor: an `aria-label` cannot be a node. The key stays written out
 * here, beside the call that reads it.
 */
const RankingPaginationNav = async ({ children }: { children: ReactNode }) => {
  const t = await getMessages();

  return (
    <ListPagination.Root aria-label={t("storefront.ranking.pagination_aria")}>
      {children}
    </ListPagination.Root>
  );
};

/** The two directions, written once for both places this screen shows them. */
const RankingPagination = ({
  genre,
  nextToken,
  period,
  previousToken,
  rating,
}: {
  genre: string;
  nextToken: string;
  period: RankingPeriodName;
  previousToken: string;
  rating: RankingAgeRatingName;
}) => (
  <Suspense fallback={<ListPagination.Skeleton />}>
    <RankingPaginationNav>
      <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
        <ListPagination.Step
          href={
            previousToken
              ? rankingHref({ genre, period, rating, token: previousToken })
              : ""
          }
        >
          <Message message="storefront.common.previous_page" />
        </ListPagination.Step>
      </Suspense>
      <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
        <ListPagination.Step
          href={
            nextToken
              ? rankingHref({ genre, period, rating, token: nextToken })
              : ""
          }
        >
          <Message message="storefront.common.next_page" />
        </ListPagination.Step>
      </Suspense>
    </RankingPaginationNav>
  </Suspense>
);

/** One page of a chart, or what stands in its place. */
const RankingChart = async ({
  genre,
  locale,
  period,
  rating,
  result,
  tenantId,
}: {
  genre: string;
  locale: Locale;
  period: RankingPeriodName;
  rating: RankingAgeRatingName;
  result: CachedReadResult<RankedSeriesPage>;
  tenantId: string;
}) => {
  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.ranking.list_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const { computedAt, nextToken, previousToken, rankedSeries } = result.value;

  // No snapshot at all: the batch has not ranked this tenant yet, which the
  // empty `computedAt` is what says. A page of a chart that does exist is a
  // different answer, and gets the way back into the chart instead.
  if (!computedAt) {
    return (
      <EmptyState.Root>
        <EmptyState.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="storefront.ranking.list_empty" />
          </Suspense>
        </EmptyState.Description>
      </EmptyState.Root>
    );
  }

  if (rankedSeries.length === 0) {
    return (
      <div className="grid gap-8">
        <div className="grid gap-4 py-20 text-center">
          <p className="text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="mx-auto h-4 w-56" />}>
              <Message message="storefront.ranking.page_empty" />
            </Suspense>
          </p>
          {previousToken || nextToken ? null : (
            <p>
              <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
                <LocaleLink
                  className="text-sm text-primary underline-offset-4 hover:underline"
                  href={rankingHref({ genre, period, rating })}
                >
                  <Message message="storefront.ranking.first_page" />
                </LocaleLink>
              </Suspense>
            </p>
          )}
        </div>
        {previousToken || nextToken ? (
          <RankingPagination
            genre={genre}
            nextToken={nextToken}
            period={period}
            previousToken={previousToken}
            rating={rating}
          />
        ) : null}
      </div>
    );
  }

  const timeZone = await getTenantDisplayTimeZone(tenantId);

  return (
    <div className="grid gap-8">
      <div>
        <p className="text-sm text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
            <Message
              message="storefront.ranking.computed_at"
              values={{
                datetime: formatDateTime(computedAt, {
                  fallback: "",
                  locale,
                  timeZone,
                }),
              }}
            />
          </Suspense>
        </p>
        <ol className="mt-4 divide-y divide-border">
          {rankedSeries.map(({ previousRank, rank, series }) => (
            <li key={series.publicId}>
              <LocaleLink
                className="group flex items-center gap-3 py-3 sm:gap-4"
                href={`/series/${series.publicId}`}
              >
                {/* Wide enough for two digits: "No. 10" wrapping would put the
                  column out of line with every row above it. */}
                <span className="w-16 shrink-0 font-serif text-lg leading-tight whitespace-nowrap tabular-nums">
                  <Suspense fallback={<SkeletonLine className="h-5 w-14" />}>
                    <Message
                      message="storefront.ranking.rank_position"
                      values={{ rank }}
                    />
                  </Suspense>
                </span>
                <EyeCatchThumbnail
                  alt={series.title}
                  variants={series.eyeCatchImageVariants}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-serif underline-offset-4 group-hover:underline">
                    {series.title}
                  </span>
                  {series.credits.length > 0 && (
                    <span className="line-clamp-2 block text-sm">
                      <CreatorCredits
                        credits={series.credits}
                        locale={locale}
                      />
                    </span>
                  )}
                  {series.ageRating ? (
                    <span className="mt-1 block">
                      <AgeRatingBadge rating={series.ageRating} />
                    </span>
                  ) : null}
                </span>
                <span className="shrink-0">
                  <RankMovementMarker previousRank={previousRank} rank={rank} />
                </span>
              </LocaleLink>
            </li>
          ))}
        </ol>
      </div>

      <RankingPagination
        genre={genre}
        nextToken={nextToken}
        period={period}
        previousToken={previousToken}
        rating={rating}
      />
    </div>
  );
};

/**
 * The browser's own confirmation in front of a rated chart, the one a rated
 * series page asks for. Its way out is the all-ages chart of the same period.
 */
const RankingAgeRatingConfirmation = ({
  period,
  rating,
}: {
  period: RankingPeriodName;
  rating: NamedAgeRating;
}) => (
  <AgeRatingGate.Root rating={rating}>
    <AgeRatingGate.Heading>
      <AgeRatingGate.Title>
        <Suspense fallback={<SkeletonLine className="mx-auto h-5 w-56" />}>
          {rating === "r18" ? (
            <Message message="storefront.ranking.age_gate.r18_title" />
          ) : (
            <Message message="storefront.ranking.age_gate.r15_title" />
          )}
        </Suspense>
      </AgeRatingGate.Title>
      <AgeRatingGate.Description>
        <Suspense fallback={<SkeletonLine className="mx-auto h-4 w-72" />}>
          {rating === "r18" ? (
            <Message message="storefront.ranking.age_gate.r18_description" />
          ) : (
            <Message message="storefront.ranking.age_gate.r15_description" />
          )}
        </Suspense>
      </AgeRatingGate.Description>
    </AgeRatingGate.Heading>
    <AgeRatingGate.Actions>
      <AgeRatingGate.Confirm />
      <Suspense fallback={<SkeletonButton className="w-48" />}>
        <AgeRatingGate.Back href={rankingHref({ period, rating: "all" })}>
          <Message message="storefront.ranking.back_to_all_ages" />
        </AgeRatingGate.Back>
      </Suspense>
    </AgeRatingGate.Actions>
  </AgeRatingGate.Root>
);

/**
 * The chart the URL names. A rated chart the tenant's rule covers is read with
 * the reader's session, and a reader the server refuses it to is offered the
 * way to prove an age instead of an empty list.
 */
const RankingList = async ({
  searchParams,
}: {
  searchParams: RankingPageProps["searchParams"];
}) => {
  const [resolvedSearchParams, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const { genre, period, rating, token } =
    parseRankingSearchParams(resolvedSearchParams);

  const query = {
    ageRating: rating,
    limit: RANKING_PAGE_SIZE,
    locale,
    period,
    token,
  };

  if (genre) {
    if (!rankingGenreFor(rating, genre)) {
      notFound();
    }

    // A failed read is a value, not a throw: a `"use cache"` fill that throws
    // fails the whole request, so no boundary would get to render anything.
    const genres = await listPublishedGenres(tenantId, locale);

    if (!genres.ok) {
      return (
        <RankingChart
          genre={genre}
          locale={locale}
          period={period}
          rating={rating}
          result={genres}
          tenantId={tenantId}
        />
      );
    }

    if (!findRankingGenre(genres.value, genre)) {
      notFound();
    }
  }

  if (rating === "all") {
    return (
      <RankingChart
        genre={genre}
        locale={locale}
        period={period}
        rating={rating}
        result={await listRankedSeries(tenantId, {
          ...query,
          genrePublicId: genre,
        })}
        tenantId={tenantId}
      />
    );
  }

  let result: CachedReadResult<RankedSeriesPage>;
  const rule = await getTenantAgeVerification(tenantId);

  if (ageVerificationCovers(rule, rating)) {
    const accessToken = await resolveAccessToken();

    const readerResult = await listReaderRankedSeries(
      tenantId,
      accessToken,
      query
    );

    if (!readerResult.ok) {
      result = readerResult;
    } else if (readerResult.value.access === "age_restricted") {
      const signedIn = accessToken !== "";

      return (
        <RankingAgeGate
          hasBirthDate={signedIn && (await readerHasBirthDate(tenantId))}
          period={period}
          rating={rating}
          signedIn={signedIn}
        />
      );
    } else {
      result = { ok: true, value: readerResult.value.page };
    }
  } else {
    result = await listRankedSeries(tenantId, query);
  }

  const ageGate = await ageRatingLeftToConfirm(tenantId, rating);

  if (ageGate) {
    return <RankingAgeRatingConfirmation period={period} rating={rating} />;
  }

  return (
    <RankingChart
      genre=""
      locale={locale}
      period={period}
      rating={rating}
      result={result}
      tenantId={tenantId}
    />
  );
};

/**
 * The page heading, which names the chart the `<title>` names, branching the
 * way `generateMetadata` does: the genre's when the chart is one genre's, then
 * the rating's when it is a rated one. A genre that cannot be resolved keeps
 * the plain heading: the chart below is what says it is missing.
 */
const RankingTitle = async ({
  searchParams,
}: {
  searchParams: RankingPageProps["searchParams"];
}) => {
  const [resolvedSearchParams, tenantId, locale] = await Promise.all([
    searchParams,
    getTenantId(),
    getLocale(),
  ]);

  const { genre: genreParam, rating } =
    parseRankingSearchParams(resolvedSearchParams);

  const genreId = rankingGenreFor(rating, genreParam);

  if (genreId) {
    const genres = await listPublishedGenres(tenantId, locale);
    const genre = genres.ok ? findRankingGenre(genres.value, genreId) : null;

    if (genre) {
      return (
        <Message
          message="storefront.ranking.list_title_genre"
          values={{ genre: genre.name }}
        />
      );
    }
  }

  if (rating === "r18") {
    return <Message message="storefront.ranking.list_title_r18" />;
  }

  if (rating === "r15") {
    return <Message message="storefront.ranking.list_title_r15" />;
  }

  return <Message message="storefront.ranking.list_title" />;
};

const RankingPage = ({ searchParams }: RankingPageProps) => (
  <div className="mx-auto max-w-4xl px-6 py-12">
    <h1 className="mb-2 font-serif text-4xl font-bold">
      <Suspense fallback={<SkeletonLine className="h-9 w-40" />}>
        <RankingTitle searchParams={searchParams} />
      </Suspense>
    </h1>
    <p className="mb-6 text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-5 w-80" />}>
        <Message message="storefront.ranking.description" />
      </Suspense>
    </p>

    <div className="mb-8">
      <Suspense fallback={<RankingTabsSkeleton />}>
        <RankingTabs searchParams={searchParams} />
      </Suspense>
    </div>

    <SectionErrorBoundary
      title={
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          <Message message="storefront.ranking.list_error" />
        </Suspense>
      }
    >
      <Suspense fallback={<RankingRowsSkeleton />}>
        <RankingList searchParams={searchParams} />
      </Suspense>
    </SectionErrorBoundary>
  </div>
);

export default RankingPage;
