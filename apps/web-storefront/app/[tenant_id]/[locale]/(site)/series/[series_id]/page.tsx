import type { Locale } from "@publira/i18n";
import { Badge } from "@publira/ui-components/badge";
import type { BadgeTone } from "@publira/ui-components/badge";
import * as EmptyState from "@publira/ui-components/empty-state";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import {
  formatDate,
  formatDateTimeWithWeekday,
  formatDuration,
  formatList,
  formatWeekdayName,
} from "@publira/utils";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import { parseRouteParams } from "@publira/utils/route-params";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { AgeRatingBadge } from "#components/age-rating-badge";
import * as AgeRatingGate from "#components/age-rating-gate";
import { CHIP, TAG_CHIP } from "#components/chip";
import { ContentViewTracker } from "#components/content-view-tracker";
import { CreatorCredits } from "#components/creator-credits";
import { EpisodePrice } from "#components/episode-price";
import { EyeCatchFrame } from "#components/eye-catch-frame";
import {
  FollowControlSkeleton,
  FollowControl,
} from "#components/follow-control";
import { JsonLd } from "#components/json-ld";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { PageLoadError } from "#components/page-load-error";
import { Prose } from "#components/prose";
import {
  RelatedSeries,
  RelatedSeriesSkeleton,
} from "#components/related-series";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { ShareControl } from "#components/share-control";
import { ShareMenuSkeleton } from "#components/share-menu";
import { adultContentMetadata } from "#lib/age-rating";
import type { RestrictedAgeRating } from "#lib/age-rating";
import type { TenantSales } from "#lib/app-payments";
import { getSeriesDetail } from "#lib/catalog";
import type {
  EpisodeItem,
  SeriesDetail,
  SeriesSerializationStatus,
} from "#lib/catalog";
import { episodePath } from "#lib/episode-path";
import { breadcrumbJsonLd, jsonLdSiteIn, seriesJsonLd } from "#lib/json-ld";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import {
  openGraphMetadata,
  resolveSeriesOpenGraphImage,
} from "#lib/open-graph";
import { tenantOpenGraphCardPath } from "#lib/open-graph-card-subject";
import { publicIdSchema } from "#lib/public-id";
import { ageRatingLeftToConfirm } from "#lib/reader-age";
import { fallbackLanguage } from "#lib/served-locale";
import { shareText } from "#lib/share-text";
import {
  getTenantDisplayTimeZone,
  getTenantSiteInfo,
  getTenantSiteLabel,
  tenantAcceptsPromotionCodes,
  tenantSales,
} from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";
import { tenantPublishedLocaleAlternates } from "#lib/tenant-locale-path";

import {
  EpisodeReadMark,
  EpisodeReadMarkPlaceholder,
  EpisodeReadMarker,
} from "./_components/episode-read-state";
import { EpisodeRowErrorCatch } from "./_components/episode-row-error-catch";
import { ReaderEpisodePrice } from "./_components/reader-episode-price";
import { SeriesCheckoutNotice } from "./_components/series-checkout-notice";
import { SeriesRating, MySeriesRating } from "./_components/series-rating";
import {
  ReadingActionLink,
  SeriesReadingAction,
} from "./_components/series-reading-action";
import { SeriesRemainderOffer } from "./_components/series-remainder-offer";
import { SeriesVolumes } from "./_components/series-volumes";
import { SeriesWaitFreeTicket } from "./_components/series-wait-free-ticket";

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id", "series_id");

const seriesDetailParamsSchema = z.object({
  series_id: publicIdSchema,
});

/**
 * The card a link to this series unfurls into, and the `<title>` above it.
 *
 * `getSeriesDetail` is a `"use cache"` read keyed on its arguments, so passing
 * the same three values the page body does costs one RPC for both.
 */
export const generateMetadata = async (
  props: PageProps<"/[tenant_id]/[locale]/series/[series_id]">
): Promise<Metadata> => {
  const [rawParams, tenantId, locale] = await Promise.all([
    props.params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(seriesDetailParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const { series_id } = parsedParams;

  const [result, siteLabel] = await Promise.all([
    getSeriesDetail(tenantId, series_id, locale),
    getTenantSiteLabel(tenantId, locale),
  ]);

  // A series that is missing, hidden, or unreadable keeps the site label the
  // `(site)` layout already puts in the document title: the page body below
  // says which of those happened, and a card for a page nobody can open has
  // nothing true to put on it.
  const series = result.ok ? result.value?.series : undefined;

  if (!series) {
    return {};
  }

  // Alternates wait on the series: only a language it has a translation in is
  // a language of this URL, and the canonical one is the language served.
  const [alternates, cardPath] = await Promise.all([
    tenantPublishedLocaleAlternates(
      tenantId,
      `/series/${series_id}`,
      series.publishedLocales,
      series.locale
    ),
    tenantOpenGraphCardPath(tenantId, locale, {
      kind: "series",
      seriesId: series_id,
    }),
  ]);

  const description = series.synopsis.trim() || undefined;

  // Relative, like the alternates, so both need the same `metadataBase`.
  const image = cardPath
    ? resolveSeriesOpenGraphImage(
        {
          ageRating: series.ageRating,
          alt: series.title,
          variants: series.eyeCatchImageVariants,
        },
        cardPath
      )
    : undefined;

  return {
    ...adultContentMetadata(series.ageRating),
    ...openGraphMetadata({
      description,
      image,
      siteName: siteLabel,
      title: series.title,
      type: "website",
      url: alternates?.canonical,
    }),
    alternates,
    description,
    title: series.title,
  };
};

/** Half a screen of rows, which is what a phone shows of the list at once. */
const EPISODE_SKELETON_COUNT = 5;

/**
 * Six covers of what to read next: one full shelf on a desktop, and two full
 * rows on a phone. The shelf is three across at that width, so a count that is
 * not a multiple of three leaves the last row short.
 */
const RELATED_SERIES_COUNT = 6;

const SeriesDetailSkeleton = () => (
  <div className="mx-auto grid max-w-6xl gap-10 px-6 py-10">
    <div className="grid gap-6 sm:grid-cols-[15rem_minmax(0,1fr)] sm:items-start sm:gap-8">
      <Skeleton className="aspect-3/4 w-40 rounded-surface sm:w-full" />
      <div className="grid gap-5">
        <div className="grid gap-2">
          <Skeleton className="h-8 w-2/3" />
          <Skeleton className="h-5 w-1/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
        <Skeleton className="h-20 w-full max-w-measure-prose" />
        <Skeleton className="h-10 w-48" />
      </div>
    </div>
    <div className="grid gap-4">
      <Skeleton className="h-6 w-32" />
      <div className="divide-y divide-border">
        {Array.from({ length: EPISODE_SKELETON_COUNT }, (_, index) => (
          <div className="flex items-center gap-3 py-3" key={index}>
            <EpisodeReadMarkPlaceholder />
            <Skeleton className="aspect-16/9 w-24 shrink-0 rounded-control" />
            <Skeleton className="h-4 flex-1" />
          </div>
        ))}
      </div>
    </div>
  </div>
);

/**
 * Whether the series is still gaining episodes, in the tenant's own words. A
 * series whose status the tenant has not set says nothing at all rather than
 * standing a placeholder where the answer would be.
 */
const SeriesStatusText = ({
  status,
}: {
  status: SeriesSerializationStatus;
}) => {
  switch (status) {
    case "ongoing": {
      return <Message message="storefront.series.status_ongoing" />;
    }

    case "completed": {
      return <Message message="storefront.series.status_completed" />;
    }

    default: {
      return <Message message="storefront.series.status_hiatus" />;
    }
  }
};

/** When the next episode is to be published; nothing while none is scheduled. */
const NextEpisodeTime = ({
  locale,
  scheduledAt,
  timeZone,
}: {
  locale: Locale;
  scheduledAt: string | undefined;
  timeZone: string;
}) => {
  const date = formatDateTimeWithWeekday(scheduledAt ?? "", {
    fallback: "",
    locale,
    timeZone,
  });

  return date ? (
    <span className="tabular-nums">
      <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
        <Message
          message="storefront.series.next_episode_scheduled"
          values={{ date }}
        />
      </Suspense>
    </span>
  ) : null;
};

/**
 * What each state looks like at a glance, before the word is read: a series
 * still running is the ordinary case, one that has ended is settled, and a
 * pause is the state a reader waiting for the next episode has to notice.
 */
const SERIES_STATUS_TONES = {
  completed: "muted",
  hiatus: "warning",
  ongoing: "info",
} as const satisfies Record<SeriesSerializationStatus, BadgeTone>;

/**
 * The share control, with the message it hands over already worded.
 *
 * A component of its own so that the catalog is awaited behind the boundary the
 * control already sits in: a share sheet takes a string rather than a node, and
 * resolving it in the page body would hold the cover, the episode list, and the
 * shelf back on a sentence none of them depend on.
 */
const SeriesShareControl = async ({
  series,
  tenantId,
}: {
  series: SeriesDetail;
  tenantId: string;
}) => {
  const locale = await getLocale();

  return (
    <ShareControl
      path={`/series/${series.publicId}`}
      tenantId={tenantId}
      text={await shareText(locale, series.title, series.credits)}
      title={series.title}
    />
  );
};

/** The rating interstitial, whose way out leads back to the home page. */
const SeriesAgeRatingConfirmation = ({
  rating,
  series,
}: {
  rating: RestrictedAgeRating;
  series: SeriesDetail;
}) => (
  <AgeRatingGate.Root rating={rating}>
    <AgeRatingGate.Heading>
      <AgeRatingGate.Title>
        <Suspense fallback={<SkeletonLine className="mx-auto h-5 w-56" />}>
          {rating === "r15" && (
            <Message
              message="storefront.series.age_gate.r15_title"
              values={{ title: series.title }}
            />
          )}
          {rating === "r18" && (
            <Message
              message="storefront.series.age_gate.r18_title"
              values={{ title: series.title }}
            />
          )}
          {rating === "unknown" && (
            <Message
              message="storefront.series.age_gate.unknown_title"
              values={{ title: series.title }}
            />
          )}
        </Suspense>
      </AgeRatingGate.Title>
      <AgeRatingGate.Description />
    </AgeRatingGate.Heading>
    <AgeRatingGate.Actions>
      <AgeRatingGate.Confirm />
      <Suspense fallback={<SkeletonButton className="w-32" />}>
        <AgeRatingGate.Back href="/">
          <Message message="storefront.common.back_to_top" />
        </AgeRatingGate.Back>
      </Suspense>
    </AgeRatingGate.Actions>
  </AgeRatingGate.Root>
);

/**
 * What a reader browsing in one language is told when the series has no title
 * or synopsis written in it, worded as a page's note is. `null` renders
 * nothing, which is the series shown in the reader's own language.
 */
const SeriesFallbackNotice = ({ language }: { language: string | null }) =>
  language ? (
    <p className="text-sm leading-6 text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-5 w-full max-w-xl" />}>
        <Message
          message="storefront.series.fallback_notice"
          values={{ language }}
        />
      </Suspense>
    </p>
  ) : null;

/**
 * The price on one row of the episode list. Every reader's shared render quotes
 * it, and what the reader already holds takes its place once that is read.
 */
const EpisodeRowPrice = ({
  episode,
  locale,
  sales,
  seriesId,
  tenantId,
  timeZone,
}: {
  episode: EpisodeItem;
  locale: Locale;
  sales: TenantSales;
  seriesId: string;
  tenantId: string;
  timeZone: string;
}) => {
  const price = (
    <EpisodePrice
      campaign={episode.campaign}
      freeUntil={episode.freeUntil}
      locale={locale}
      price={episode.price}
      purchaseSurface={episode.purchaseSurface}
      sales={sales}
      timeZone={timeZone}
    />
  );

  return (
    <EpisodeRowErrorCatch fallback={price}>
      <Suspense fallback={price}>
        <ReaderEpisodePrice
          episodePublicId={episode.publicId}
          isFreePeriodOpen={Boolean(episode.freeUntil)}
          seriesId={seriesId}
          tenantId={tenantId}
        >
          {price}
        </ReaderEpisodePrice>
      </Suspense>
    </EpisodeRowErrorCatch>
  );
};

const SeriesDetailContent = async (
  props: PageProps<"/[tenant_id]/[locale]/series/[series_id]">
) => {
  const [rawParams, tenantId, locale] = await Promise.all([
    props.params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(seriesDetailParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const { series_id } = parsedParams;

  // Missing / unpublished / other-tenant series all resolve to `null`, and the
  // public site must not tell those apart. A failed read is a value as well:
  // a `"use cache"` fill that throws fails the whole request, so neither this
  // page nor any boundary would get to render anything.
  const [result, timeZone, tenant] = await Promise.all([
    getSeriesDetail(tenantId, series_id, locale),
    getTenantDisplayTimeZone(tenantId),
    getTenantSiteInfo(tenantId),
  ]);

  if (!result.ok) {
    return <PageLoadError description={result.message} />;
  }

  if (!result.value) {
    notFound();
  }

  const { episodes, series, volumes } = result.value;
  const [firstEpisode] = episodes;
  const sales = tenantSales(tenant);
  const waitFreeExcludedIds = new Set(series.waitFree?.excludedEpisodeIds);

  const ageGate = await ageRatingLeftToConfirm(tenantId, series.ageRating);

  return (
    <>
      {/* Outside the gate, beside the metadata that already describes a rated
      work: the gate keeps the body out of a first-time visitor's response,
      and a crawler is always one. */}
      <Suspense fallback={null}>
        <JsonLd build={(site) => seriesJsonLd(site, series)} />
        <JsonLd
          build={async (site) => {
            const t = await getMessagesFor(locale);

            // The trail ends at the page's canonical URL, which is that of
            // the language the series' title is written in.
            return breadcrumbJsonLd(jsonLdSiteIn(site, series.locale), [
              { href: "/series", name: t("storefront.series.list_title") },
              { href: `/series/${series.publicId}`, name: series.title },
            ]);
          }}
        />
      </Suspense>
      {ageGate ? (
        <SeriesAgeRatingConfirmation rating={ageGate} series={series} />
      ) : (
        <div className="mx-auto grid max-w-6xl gap-10 px-6 py-10">
          <ContentViewTracker id={series.id} kind="series" />
          <SeriesFallbackNotice
            language={fallbackLanguage(locale, series.locale)}
          />
          <Suspense fallback={null}>
            <SeriesCheckoutNotice
              episodes={episodes}
              locale={locale}
              searchParams={props.searchParams}
              seriesId={series.id}
              tenantId={tenantId}
              volumes={volumes}
            />
          </Suspense>

          <div className="grid gap-6 sm:grid-cols-[15rem_minmax(0,1fr)] sm:items-start sm:gap-8">
            {/* The one image a series page is about, so it keeps its title as its
              alt text: the cover is what a reader recognizes the work by. */}
            <EyeCatchFrame
              alt={series.title}
              className="aspect-3/4 w-40 rounded-surface sm:w-full"
              fetchPriority="high"
              loading="eager"
              preferredType="portrait"
              sizes="(max-width: 640px) 160px, 240px"
              variants={series.eyeCatchImageVariants}
            >
              <span
                className="line-clamp-6 font-serif text-sm leading-tight text-muted-foreground"
                lang={series.locale}
              >
                {series.title}
              </span>
            </EyeCatchFrame>

            <div className="grid gap-5">
              <div className="grid gap-2">
                <h1
                  className="font-serif text-3xl leading-tight"
                  lang={series.locale}
                >
                  {series.title}
                </h1>
                <SeriesRating
                  average={series.ratingAverage}
                  count={series.ratingCount}
                  locale={locale}
                >
                  <SectionErrorBoundary
                    title={
                      <Suspense fallback={null}>
                        <Message message="storefront.series.rating.failed" />
                      </Suspense>
                    }
                  >
                    <Suspense fallback={null}>
                      <MySeriesRating
                        tenantId={tenantId}
                        seriesId={series.id}
                        locale={locale}
                      />
                    </Suspense>
                  </SectionErrorBoundary>
                </SeriesRating>
                {series.credits.length > 0 && (
                  <p>
                    {/* A credit on a published series is what gives a
                      creator a page, so every one of them has one. */}
                    <CreatorCredits
                      credits={series.credits}
                      linkedCreatorIds={
                        new Set(series.credits.map((credit) => credit.publicId))
                      }
                      locale={locale}
                    />
                  </p>
                )}
                <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  {series.labelName &&
                    (series.labelPublicId ? (
                      <LocaleLink
                        className="text-primary underline underline-offset-4"
                        href={`/labels/${series.labelPublicId}`}
                      >
                        {series.labelName}
                      </LocaleLink>
                    ) : (
                      <span>{series.labelName}</span>
                    ))}
                  {series.ageRating ? (
                    <AgeRatingBadge rating={series.ageRating} />
                  ) : null}
                  {series.status && (
                    <Badge tone={SERIES_STATUS_TONES[series.status]}>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-16" />}
                      >
                        <SeriesStatusText status={series.status} />
                      </Suspense>
                    </Badge>
                  )}
                  {series.scheduleWeekdays.length > 0 && (
                    <span>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-40" />}
                      >
                        <Message
                          message="storefront.series.schedule"
                          values={{
                            // The days are named by `Intl` and joined the way the
                            // reader's language joins a list, so the sentence the
                            // catalog holds is the wording around them and nothing
                            // else.
                            weekdays: formatList(
                              series.scheduleWeekdays.map((weekday) =>
                                formatWeekdayName(weekday, { locale })
                              ),
                              { locale }
                            ),
                          }}
                        />
                      </Suspense>
                    </span>
                  )}
                  <NextEpisodeTime
                    locale={locale}
                    scheduledAt={series.nextEpisodeScheduledAt}
                    timeZone={timeZone}
                  />
                  <span className="tabular-nums">
                    <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                      <Message
                        message="storefront.series.episode_count"
                        values={{ count: episodes.length }}
                      />
                    </Suspense>
                  </span>
                </p>
              </div>

              {/* Where a reader goes next when this work is not the one: the
                tenant's own genres first, then the words an editor wrote on the
                series itself. Both are links out of the page rather than labels,
                so the row is a list. */}
              {(series.genres.length > 0 || series.tags.length > 0) && (
                <ul className="flex flex-wrap gap-2">
                  {series.genres.map((genre) => (
                    <li key={genre.publicId}>
                      <LocaleLink
                        className={CHIP}
                        href={`/genres/${genre.publicId}`}
                        lang={genre.locale}
                      >
                        {genre.name}
                      </LocaleLink>
                    </li>
                  ))}
                  {series.tags.map((tag) => (
                    <li key={tag.slug}>
                      <LocaleLink
                        className={TAG_CHIP}
                        href={`/tags/${tag.slug}`}
                      >
                        {tag.name}
                      </LocaleLink>
                    </li>
                  ))}
                </ul>
              )}

              {series.synopsis && (
                <Prose locale={series.locale}>{series.synopsis}</Prose>
              )}

              <div className="flex flex-wrap items-center gap-3">
                {firstEpisode && (
                  <SectionErrorBoundary
                    title={
                      <Suspense
                        fallback={<SkeletonLine className="h-5 w-64" />}
                      >
                        <Message message="storefront.series.progress_error" />
                      </Suspense>
                    }
                  >
                    <Suspense
                      fallback={
                        <ReadingActionLink
                          episodePublicId={firstEpisode.publicId}
                          isContinuation={false}
                          seriesPublicId={series.publicId}
                        />
                      }
                    >
                      <SeriesReadingAction
                        episodes={episodes}
                        seriesId={series.id}
                        seriesPublicId={series.publicId}
                        tenantId={tenantId}
                      />
                    </Suspense>
                  </SectionErrorBoundary>
                )}
                <SectionErrorBoundary
                  title={
                    <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                      <Message message="storefront.follow.control_error" />
                    </Suspense>
                  }
                >
                  <Suspense fallback={<FollowControlSkeleton />}>
                    <FollowControl
                      targetId={series.id}
                      returnTo={`/series/${series.publicId}`}
                      targetKind="series"
                      targetName={series.title}
                      tenantId={tenantId}
                    />
                  </Suspense>
                </SectionErrorBoundary>
                <Suspense fallback={<ShareMenuSkeleton />}>
                  <SeriesShareControl series={series} tenantId={tenantId} />
                </Suspense>
              </div>
            </div>
          </div>

          {/* Around the whole section rather than each card: every card asks
            the one read of what the reader holds, so a throw there reaches all
            of them at once. */}
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="storefront.series.volumes_error" />
              </Suspense>
            }
          >
            <SeriesVolumes
              acceptsPromotionCodes={tenantAcceptsPromotionCodes(tenant)}
              locale={locale}
              sales={sales}
              searchParams={props.searchParams}
              seriesEyeCatchImageVariants={series.eyeCatchImageVariants}
              seriesId={series.id}
              seriesPublicId={series.publicId}
              tenantId={tenantId}
              volumes={volumes}
            />
          </SectionErrorBoundary>

          <section className="grid gap-4">
            <h2 className="border-b border-border pb-2 font-serif text-xl leading-tight">
              <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
                <Message message="storefront.series.episodes_heading" />
              </Suspense>
            </h2>
            <SectionErrorBoundary
              title={
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="storefront.series.remainder_error" />
                </Suspense>
              }
            >
              <Suspense fallback={null}>
                <SeriesRemainderOffer
                  episodes={episodes}
                  locale={locale}
                  sales={sales}
                  seriesId={series.id}
                  seriesPublicId={series.publicId}
                  tenantId={tenantId}
                />
              </Suspense>
            </SectionErrorBoundary>
            {/* The rule in the reader's terms, above the list it applies to,
              and which of the episodes below it does not reach. It is the
              same for every reader, so it is part of the shared page; this
              reader's own ticket streams in under it. */}
            {series.waitFree ? (
              <div className="grid gap-1">
                <p className="text-sm text-muted-foreground">
                  <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
                    <Message
                      message="storefront.series.wait_free_rule"
                      values={{
                        access: formatDuration(
                          { hours: series.waitFree.accessHours },
                          { locale }
                        ),
                        recharge: formatDuration(
                          { hours: series.waitFree.rechargeHours },
                          { locale }
                        ),
                      }}
                    />
                    {series.waitFree.excludedEpisodeIds.length > 0 ? (
                      <>
                        {" "}
                        <Message message="storefront.series.wait_free_excluded_note" />
                      </>
                    ) : null}
                  </Suspense>
                </p>
                <SectionErrorBoundary
                  title={
                    <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                      <Message message="storefront.wait_free.state_error" />
                    </Suspense>
                  }
                >
                  <Suspense fallback={null}>
                    <SeriesWaitFreeTicket
                      locale={locale}
                      seriesId={series.id}
                      tenantId={tenantId}
                      timeZone={timeZone}
                    />
                  </Suspense>
                </SectionErrorBoundary>
              </div>
            ) : null}
            {episodes.length === 0 ? (
              <EmptyState.Root>
                <EmptyState.Description>
                  <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                    <Message message="storefront.series.episodes_empty" />
                  </Suspense>
                </EmptyState.Description>
              </EmptyState.Root>
            ) : (
              <ol className="divide-y divide-border">
                {episodes.map((episode) => (
                  <li key={episode.publicId}>
                    <LocaleLink
                      className="group flex items-center gap-3 py-3 has-data-finished:text-muted-foreground"
                      href={episodePath(series.publicId, episode.publicId)}
                    >
                      <EpisodeRowErrorCatch
                        fallback={<EpisodeReadMarkPlaceholder />}
                      >
                        <Suspense fallback={<EpisodeReadMarkPlaceholder />}>
                          <EpisodeReadMark
                            episodePublicId={episode.publicId}
                            episodes={episodes}
                            seriesId={series.id}
                            tenantId={tenantId}
                          />
                        </Suspense>
                      </EpisodeRowErrorCatch>
                      {/* An episode without artwork of its own shows the work's,
                        so no row is left with a gap where its picture would
                        be. */}
                      <EyeCatchFrame
                        alt=""
                        className="aspect-16/9 w-24 shrink-0 rounded-control"
                        preferredType="landscape"
                        sizes="96px"
                        variants={
                          episode.eyeCatchImageVariants ??
                          series.eyeCatchImageVariants
                        }
                      />
                      <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-4">
                        <span className="flex min-w-0 flex-1 items-baseline gap-2">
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
                          {/* Wrapped rather than truncated: the title is what a
                            reader picks an episode by, and on a phone the row
                            leaves it too little width to clip it there. The
                            wait-for-free mark goes under it for the same
                            reason, rather than beside it. */}
                          <span className="grid min-w-0 justify-items-start gap-1">
                            <span
                              className="line-clamp-2 underline-offset-4 group-hover:underline"
                              lang={episode.locale}
                            >
                              {episode.title}
                            </span>
                            {waitFreeExcludedIds.has(episode.id) ? (
                              <Badge tone="muted">
                                <Suspense
                                  fallback={
                                    <SkeletonLine className="h-4 w-20" />
                                  }
                                >
                                  <Message message="storefront.series.wait_free_excluded" />
                                </Suspense>
                              </Badge>
                            ) : null}
                          </span>
                        </span>
                        <span className="mt-1 flex items-baseline justify-between gap-3 text-sm text-muted-foreground sm:mt-0 sm:w-56 sm:shrink-0">
                          <span className="flex items-baseline gap-3">
                            <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular-nums">
                              <EpisodeRowPrice
                                episode={episode}
                                locale={locale}
                                sales={sales}
                                seriesId={series.id}
                                tenantId={tenantId}
                                timeZone={timeZone}
                              />
                            </span>
                            <EpisodeRowErrorCatch fallback={null}>
                              <Suspense fallback={null}>
                                <EpisodeReadMarker
                                  episodePublicId={episode.publicId}
                                  seriesId={series.id}
                                  tenantId={tenantId}
                                />
                              </Suspense>
                            </EpisodeRowErrorCatch>
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {formatDate(episode.publishedAt, {
                              fallback: "",
                              locale,
                              timeZone,
                            })}
                          </span>
                        </span>
                      </span>
                    </LocaleLink>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {/* The section renders its own heading, because a read that fails takes
            the whole thing with it rather than leaving a heading over nothing.
            The boundary is still here for a throw, which is a defect rather than
            the unreachable API the section answers by disappearing. */}
          <SectionErrorBoundary
            title={
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="storefront.related.list_error" />
              </Suspense>
            }
          >
            <Suspense
              fallback={<RelatedSeriesSkeleton count={RELATED_SERIES_COUNT} />}
            >
              <RelatedSeries
                limit={RELATED_SERIES_COUNT}
                seriesId={series.id}
                seriesPublicId={series.publicId}
                tenantId={tenantId}
              />
            </Suspense>
          </SectionErrorBoundary>

          <p>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <LocaleLink
                className="text-sm text-primary underline underline-offset-4"
                href="/series"
              >
                <Message message="storefront.series.back_to_list" />
              </LocaleLink>
            </Suspense>
          </p>
        </div>
      )}
    </>
  );
};

const Page = (props: PageProps<"/[tenant_id]/[locale]/series/[series_id]">) => (
  <Suspense fallback={<SeriesDetailSkeleton />}>
    <SeriesDetailContent {...props} />
  </Suspense>
);

export default Page;
