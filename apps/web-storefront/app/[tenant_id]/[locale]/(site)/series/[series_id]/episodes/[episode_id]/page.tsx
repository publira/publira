import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import { cn, formatDateTime } from "@publira/utils";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import { parseRouteParams } from "@publira/utils/route-params";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import type { ReactNode } from "react";
import { z } from "zod";

import { ContentViewTracker } from "#components/content-view-tracker";
import { CreatorCredits } from "#components/creator-credits";
import { EpisodePrice } from "#components/episode-price";
import { JsonLd } from "#components/json-ld";
import { Message } from "#components/message";
import { PageLoadError } from "#components/page-load-error";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { adultContentMetadata } from "#lib/age-rating";
import { getEpisodeDetail, getSeriesDetail } from "#lib/catalog";
import { episodePath } from "#lib/episode-path";
import { episodeDisplayTitle } from "#lib/episode-title";
import { breadcrumbJsonLd, episodeJsonLd, jsonLdSiteIn } from "#lib/json-ld";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import {
  openGraphMetadata,
  resolveEpisodeOpenGraphImage,
} from "#lib/open-graph";
import { tenantOpenGraphCardPath } from "#lib/open-graph-card-subject";
import { publicIdSchema } from "#lib/public-id";
import { shareText } from "#lib/share-text";
import {
  getTenantDisplayTimeZone,
  getTenantSiteInfo,
  getTenantSiteLabel,
  tenantAcceptsPromotionCodes,
  tenantSales,
} from "#lib/tenant";
import { resolveTenantBrandMarkVariant } from "#lib/tenant-brand-mark";
import { getTenantId } from "#lib/tenant-id";
import { tenantPublishedLocaleAlternates } from "#lib/tenant-locale-path";

import { EpisodeRowErrorCatch } from "../../_components/episode-row-error-catch";
import { CheckoutNotice } from "./_components/checkout-notice";
import { CoinsNotice } from "./_components/coins-notice";
import { EpisodeAccessReason } from "./_components/episode-access-reason";
import { EpisodeBody } from "./_components/episode-body";
import { EpisodeCredits } from "./_components/episode-credits";
import { EpisodeEndPanel } from "./_components/episode-end-panel";
import { EpisodeRatingGate } from "./_components/episode-rating-gate";
import { EpisodeReadingPeriod } from "./_components/episode-reading-period";
import { TipNotice } from "./_components/tip-notice";
import { WaitFreeNotice } from "./_components/wait-free-notice";
import {
  COMMENT_TOKEN_PARAM,
  parseCommentSearchParams,
} from "./_lib/comment-search-params";
import { parsePurchaseSearchParams } from "./_lib/purchase-search-params";
import { VIEWER_HEIGHT_CLASS } from "./_lib/viewer-layout";

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id", "series_id", "episode_id");

const episodeDetailParamsSchema = z.object({
  episode_id: publicIdSchema,
  series_id: publicIdSchema,
});

/** Both neighbours, which is the most the section under the pages holds. */
const NEIGHBOR_SKELETON_COUNT = 2;

/**
 * The card a link to this episode unfurls into, and the `<title>` above it.
 *
 * The episode names itself the way its running head does, and the work's own
 * words stand behind it: an episode carries no synopsis of its own. Its picture
 * is its own eye-catch, else the work's, else the card the storefront draws
 * for it. Both reads are `"use cache"` and keyed on their arguments, so passing
 * what the page body passes costs one RPC each for the two of them.
 */
export const generateMetadata = async (
  props: PageProps<"/[tenant_id]/[locale]/series/[series_id]/episodes/[episode_id]">
): Promise<Metadata> => {
  const [rawParams, tenantId, locale] = await Promise.all([
    props.params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(episodeDetailParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const { episode_id, series_id } = parsedParams;

  const [result, seriesResult, siteLabel] = await Promise.all([
    getEpisodeDetail(tenantId, series_id, episode_id, locale),
    getSeriesDetail(tenantId, series_id, locale),
    getTenantSiteLabel(tenantId, locale),
  ]);

  // As on the series page: an episode that is missing, unpublished, or
  // unreadable keeps the site label the `(site)` layout puts in the document
  // title, and unfurls no card of its own.
  const detail = result.ok ? result.value : undefined;

  if (!detail) {
    return {};
  }

  const { episode, publishedLocales, series } = detail;

  // Alternates wait on the episode, as a series page's do on the series: its
  // own title is what the languages of this URL are decided by.
  const [alternates, cardPath, title] = await Promise.all([
    tenantPublishedLocaleAlternates(
      tenantId,
      episodePath(series_id, episode_id),
      publishedLocales,
      episode.locale
    ),
    tenantOpenGraphCardPath(tenantId, locale, {
      episodeId: episode_id,
      kind: "episode",
      seriesId: series_id,
    }),
    episodeDisplayTitle(locale, episode),
  ]);

  // The description is the series': an episode carries no synopsis of its
  // own. `GetEpisodeDetail` answers with the work's id, title, and rating
  // rather than its artwork, so the card falls back on the series detail too.
  const work = seriesResult.ok ? seriesResult.value?.series : undefined;
  const description = work?.synopsis.trim() || undefined;

  const image = cardPath
    ? resolveEpisodeOpenGraphImage(
        { alt: title, variants: episode.eyeCatchImageVariants },
        {
          ageRating: series.ageRating,
          alt: series.title,
          variants: work?.eyeCatchImageVariants,
        },
        cardPath
      )
    : undefined;

  return {
    ...adultContentMetadata(series.ageRating),
    ...openGraphMetadata({
      description,
      image,
      title,
      siteName: siteLabel,
      type: "article",
      url: alternates?.canonical,
    }),
    alternates,
    description,
    title,
  };
};

/** The page under the reader, which is one column of ordinary text. */
const EpisodeColumn = ({ children }: { children: ReactNode }) => (
  <div className="mx-auto grid max-w-6xl gap-10 px-6 py-10">{children}</div>
);

const EpisodeBodySkeleton = () => (
  <div
    aria-busy="true"
    className={cn(
      VIEWER_HEIGHT_CLASS,
      "w-full bg-foreground motion-safe:animate-pulse"
    )}
  />
);

const EpisodeSkeleton = () => (
  <div>
    <EpisodeBodySkeleton />
    <EpisodeColumn>
      <div className="grid gap-2">
        <SkeletonLine className="h-4 w-40" />
        <Skeleton className="h-9 w-2/3" />
        <SkeletonLine className="h-4 w-1/2" />
      </div>
      <div className="grid gap-4">
        <SkeletonLine className="h-6 w-40" />
        <div className="divide-y divide-border border-y border-border">
          {Array.from({ length: NEIGHBOR_SKELETON_COUNT }, (_, index) => (
            <div className="flex items-center gap-3 py-3" key={index}>
              <span className="w-2 shrink-0" />
              <Skeleton className="aspect-16/9 w-24 shrink-0 rounded-control" />
              <SkeletonLine className="h-4 flex-1" />
            </div>
          ))}
        </div>
      </div>
    </EpisodeColumn>
  </div>
);

/**
 * What the episode page takes from the series read beside its own, with the
 * answer each one falls back to when that read failed.
 */
const fromSeriesRead = (
  seriesResult: Awaited<ReturnType<typeof getSeriesDetail>>
) => {
  const work = seriesResult.ok ? seriesResult.value?.series : undefined;

  return {
    // GetSeriesDetail resolves a series override against the tenant default.
    // If that read failed, do not offer a form whose submission might be
    // rejected; the next request retries the uncached failure value.
    commentMode: work?.commentMode ?? "disabled",
    // A plan of labels is matched against the label the series read names, so
    // while that read is failing the gate offers only the plans that open the
    // whole site or this series by name.
    labelPublicId: work?.labelPublicId ?? "",
    nextEpisodeScheduledAt: work?.nextEpisodeScheduledAt,
    // A ticket is offered only where the rule is known to hold. The episode's
    // own access is unaffected: a failed read leaves the gate as it was.
    waitFree: work?.waitFree,
    // A share names the work, not the instalment — which one it is, is what
    // the address and the card carry. `GetEpisodeDetail` answers with the
    // work's id, title, and rating rather than its credits, so the names come
    // from the series read beside it, and a read that failed leaves the title
    // on its own.
    workCredits: work?.credits ?? [],
  };
};

const EpisodeContent = async (
  props: PageProps<"/[tenant_id]/[locale]/series/[series_id]/episodes/[episode_id]">
) => {
  const [rawParams, tenantId, locale] = await Promise.all([
    props.params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(episodeDetailParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const { episode_id, series_id } = parsedParams;

  // Missing / unpublished / other-series / other-tenant episodes resolve to
  // `null`, and the public site must not tell those apart. The lookup needs
  // the path alone and runs before `searchParams` is awaited: a `notFound()`
  // that runs while the route is prerendered answers 404, and one behind
  // request data streams into a response already sent with 200. A failed read
  // is a value as well: a `"use cache"` fill that throws fails the whole
  // request, so nothing downstream would get to render.
  //
  // The catalog is awaited here for one string: the body section names itself
  // as a landmark, and an `aria-label` cannot be a node. Everything else on
  // this page streams its own copy in through `<Message>`.
  const [result, seriesResult, timeZone, tenant, t] = await Promise.all([
    getEpisodeDetail(tenantId, series_id, episode_id, locale),
    getSeriesDetail(tenantId, series_id, locale),
    getTenantDisplayTimeZone(tenantId),
    getTenantSiteInfo(tenantId),
    getMessagesFor(locale),
  ]);

  if (!result.ok) {
    return <PageLoadError description={result.message} />;
  }

  if (!result.value) {
    notFound();
  }

  const searchParams = await props.searchParams;
  const purchaseSearchParams = parsePurchaseSearchParams(searchParams);
  const commentSearchParams = parseCommentSearchParams(searchParams);

  const checkoutSessionId =
    purchaseSearchParams.checkout === "success"
      ? purchaseSearchParams.session_id
      : "";

  const {
    access,
    episode,
    images,
    nextEpisode,
    nextFreeEpisode,
    previewImages,
    previewPages,
    previousEpisode,
    series,
    tipAmounts,
  } = result.value;

  const {
    commentMode,
    labelPublicId,
    nextEpisodeScheduledAt,
    waitFree,
    workCredits,
  } = fromSeriesRead(seriesResult);

  // A tenant that could not be read sells nowhere, in the app as on the site.
  const appPayments = tenant?.appPayments ?? {
    appStore: false,
    googlePlay: false,
  };

  const sales = tenantSales(tenant);
  const episodeTitle = await episodeDisplayTitle(locale, episode);

  const appStoreBadge =
    resolveTenantBrandMarkVariant(tenant, "app_store_badge") ?? undefined;

  const googlePlayBadge =
    resolveTenantBrandMarkVariant(tenant, "google_play_badge") ?? undefined;

  // Empty where the episode carries no such moment, and the colophon leaves
  // the fact out rather than standing "Not set" where a date would be.
  const publishedAt = formatDateTime(episode.publishedAt, {
    fallback: "",
    locale,
    timeZone,
  });

  // What every reader is quoted. What this reader already holds takes its place
  // once that is read.
  const price = (
    <span className="tabular-nums">
      <EpisodePrice
        campaign={episode.campaign}
        sales={sales}
        freeUntil={episode.freeUntil}
        locale={locale}
        price={episode.price}
        purchaseSurface={episode.purchaseSurface}
        timeZone={timeZone}
      />
    </span>
  );

  return (
    <>
      {/* Outside the rating gate, for the reason the series page gives. */}
      <Suspense fallback={null}>
        <JsonLd
          build={(site) => episodeJsonLd(site, { access, episode, series })}
        />
        <JsonLd
          build={(site) =>
            // The trail ends at the page's canonical URL, which is that of
            // the language the episode's title is written in.
            breadcrumbJsonLd(jsonLdSiteIn(site, episode.locale), [
              { href: "/series", name: t("storefront.series.list_title") },
              { href: `/series/${series.publicId}`, name: series.title },
              {
                href: episodePath(series.publicId, episode.publicId),
                name: episodeTitle,
              },
            ])
          }
        />
      </Suspense>
      <EpisodeRatingGate
        access={access}
        checkoutSessionId={checkoutSessionId}
        episodePublicId={episode.publicId}
        freeUntil={episode.freeUntil}
        locale={locale}
        previewImages={previewImages}
        readingDirection={episode.readingDirection}
        series={series}
        tenantId={tenantId}
        timeZone={timeZone}
      >
        <div>
          <ContentViewTracker id={episode.id} kind="episode" />
          {/* The reader opens the page: everything else is what the reader may
            want after finishing, so it sits below the pages rather than above
            them. */}
          <section
            aria-label={t("storefront.episode.body_label")}
            className="border-b border-border"
          >
            <SectionErrorBoundary
              title={
                <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                  <Message message="storefront.episode.body_error" />
                </Suspense>
              }
            >
              <Suspense fallback={<EpisodeBodySkeleton />}>
                <EpisodeBody
                  access={access}
                  acceptsPayments={tenant?.acceptsPayments ?? false}
                  acceptsPromotionCodes={tenantAcceptsPromotionCodes(tenant)}
                  appPayments={appPayments}
                  appStoreBadge={appStoreBadge}
                  appStoreUrl={tenant?.appStoreUrl}
                  checkoutSessionId={checkoutSessionId}
                  commentMode={commentMode}
                  commentToken={commentSearchParams[COMMENT_TOKEN_PARAM]}
                  currency={sales.currency}
                  episode={episode}
                  googlePlayBadge={googlePlayBadge}
                  googlePlayUrl={tenant?.googlePlayUrl}
                  images={images}
                  labelPublicId={labelPublicId}
                  nextEpisode={nextEpisode}
                  nextFreeEpisode={nextFreeEpisode}
                  paymentProviders={sales.paymentProviders}
                  previewImages={previewImages}
                  previewPages={previewPages}
                  previousEpisode={previousEpisode}
                  promotionCode={purchaseSearchParams.promotion_code}
                  series={series}
                  taxIncluded={sales.taxIncluded}
                  tenantId={tenantId}
                  timeZone={timeZone}
                  tipAmounts={tipAmounts}
                  waitFree={waitFree}
                />
              </Suspense>
            </SectionErrorBoundary>
          </section>

          <EpisodeColumn>
            <CheckoutNotice
              checkout={purchaseSearchParams.checkout}
              checkoutSessionId={checkoutSessionId}
              coinName={episode.coinName}
              coinPack={purchaseSearchParams.coin_pack}
              episodePublicId={episode.publicId}
              seriesPublicId={series.publicId}
              tenantId={tenantId}
            />
            <CoinsNotice
              coinName={episode.coinName}
              coins={purchaseSearchParams.coins}
            />
            <WaitFreeNotice
              episodeId={episode.id}
              seriesId={series.id}
              tenantId={tenantId}
              timeZone={timeZone}
              waitFree={purchaseSearchParams.wait_free}
            />
            <TipNotice tip={purchaseSearchParams.tip} />

            {/* A running head: which instalment this is. The number is part of
              the title line rather than a chip beside it, because a serial
              numbers its instalments the way a book numbers its chapters. The
              work is not named again here — the panel below ends on the link
              back to it. */}
            <header className="grid gap-2">
              <h1 className="font-serif text-3xl leading-tight">
                <span className="tabular-nums">
                  <Suspense fallback={<SkeletonLine className="h-7 w-28" />}>
                    <Message
                      message="storefront.common.episode_number"
                      values={{ number: episode.orderIndex }}
                    />
                  </Suspense>
                </span>{" "}
                <span lang={episode.locale}>{episode.title}</span>
              </h1>
              {/* Who made this instalment. The episode's own credits, not the
                series' — an artist who took over part way through is on the
                episodes they drew and on none of the ones before them. */}
              {episode.credits.length > 0 && (
                <p className="text-sm">
                  <Suspense
                    fallback={
                      <CreatorCredits
                        credits={episode.credits}
                        locale={locale}
                      />
                    }
                  >
                    <EpisodeCredits
                      credits={episode.credits}
                      locale={locale}
                      tenantId={tenantId}
                      workCredits={workCredits}
                    />
                  </Suspense>
                </p>
              )}
              {/* The colophon: what the episode costs or what opens it to this
                reader, when it appeared, how much of it there is, and how long
                buying it keeps it open. */}
              <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-muted-foreground">
                <EpisodeRowErrorCatch fallback={price}>
                  <Suspense fallback={price}>
                    <EpisodeAccessReason
                      access={access}
                      checkoutSessionId={checkoutSessionId}
                      episodePublicId={episode.publicId}
                      isFreePeriodOpen={Boolean(episode.freeUntil)}
                      seriesId={series.id}
                      seriesPublicId={series.publicId}
                      tenantId={tenantId}
                      timeZone={timeZone}
                    >
                      {price}
                    </EpisodeAccessReason>
                  </Suspense>
                </EpisodeRowErrorCatch>
                {publishedAt ? (
                  <span className="tabular-nums">
                    <Suspense fallback={<SkeletonLine className="h-4 w-44" />}>
                      <Message
                        message="storefront.episode.published"
                        values={{ date: publishedAt }}
                      />
                    </Suspense>
                  </span>
                ) : null}
                {images.length > 0 ? (
                  <span className="tabular-nums">
                    <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                      <Message
                        message="storefront.episode.page_count_value"
                        values={{ count: images.length }}
                      />
                    </Suspense>
                  </span>
                ) : null}
                <Suspense fallback={null}>
                  <EpisodeReadingPeriod
                    access={access}
                    checkoutSessionId={checkoutSessionId}
                    episodeId={episode.id}
                    episodePublicId={episode.publicId}
                    price={episode.price}
                    readingPeriodHours={episode.readingPeriodHours}
                    seriesId={series.id}
                    seriesPublicId={series.publicId}
                    tenantId={tenantId}
                  />
                </Suspense>
              </p>
            </header>

            {/* Directly under the running head, because finishing the pages is
              when a reader decides whether to keep going. */}
            <EpisodeEndPanel
              sales={sales}
              episode={episode}
              nextEpisode={nextEpisode}
              nextEpisodeScheduledAt={nextEpisodeScheduledAt}
              nextFreeEpisode={nextFreeEpisode}
              previousEpisode={previousEpisode}
              series={series}
              shareText={await shareText(locale, series.title, workCredits)}
              shareTitle={episodeTitle}
              tenantId={tenantId}
              timeZone={timeZone}
            />
          </EpisodeColumn>
        </div>
      </EpisodeRatingGate>
    </>
  );
};

const Page = (
  props: PageProps<"/[tenant_id]/[locale]/series/[series_id]/episodes/[episode_id]">
) => (
  <Suspense fallback={<EpisodeSkeleton />}>
    <EpisodeContent {...props} />
  </Suspense>
);

export default Page;
