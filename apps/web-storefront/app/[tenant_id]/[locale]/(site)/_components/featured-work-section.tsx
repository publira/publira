import { LinkButton } from "@publira/ui-components/button";
import * as SectionError from "@publira/ui-components/section-error";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { formatDate } from "@publira/utils";
import { Suspense } from "react";

import {
  AgeRatedStandIn,
  AgeRatedVisibility,
} from "#components/age-rated-visibility";
import { AgeRatingBadge } from "#components/age-rating-badge";
import { CreatorCredits } from "#components/creator-credits";
import { EpisodePrice } from "#components/episode-price";
import { EyeCatchFrame } from "#components/eye-catch-frame";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { getCatalogTopFeaturedWork } from "#lib/catalog-top";
import { episodePath } from "#lib/episode-path";
import { getLocale } from "#lib/locale";
import {
  getTenantDisplayTimeZone,
  getTenantSiteInfo,
  getTenantSiteLabel,
  tenantSales,
} from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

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

/**
 * The page's `<h1>` while no work's title is: the site's own name. It is
 * hidden from sight because the header already shows that name.
 */
const SiteHeading = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  return (
    <h1 className="sr-only">{await getTenantSiteLabel(tenantId, locale)}</h1>
  );
};

/**
 * The work the page opens with.
 *
 * Its title is the page's `<h1>`: a reader arrives for a work, so the first
 * thing the page names is one, rather than the site they are already looking
 * at. An empty catalogue has no work to open with and shows nothing — the
 * recommendation section below it is what says the catalogue is empty — and
 * {@link SiteHeading} heads the page then, as it does when the read failed or
 * the work's age rating keeps it hidden.
 */
const FeaturedWork = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [result, timeZone, tenant] = await Promise.all([
    getCatalogTopFeaturedWork(tenantId, { locale }),
    getTenantDisplayTimeZone(tenantId),
    getTenantSiteInfo(tenantId),
  ]);

  if (!result.ok) {
    return (
      <>
        <SiteHeading />
        <SectionError.Root>
          <SectionError.Heading>
            <SectionError.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="storefront.top.featured_work_error" />
              </Suspense>
            </SectionError.Title>
            <SectionError.Description>
              {result.message}
            </SectionError.Description>
          </SectionError.Heading>
        </SectionError.Root>
      </>
    );
  }

  const featured = result.value;

  if (!featured) {
    return <SiteHeading />;
  }

  const { latestEpisode } = featured;

  return (
    <>
      <AgeRatedStandIn rating={featured.ageRating}>
        <SiteHeading />
      </AgeRatedStandIn>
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
              <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm text-muted-foreground">
                <span>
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
                </span>
                <span className="tabular-nums">
                  <EpisodePrice
                    campaign={latestEpisode.campaign}
                    freeUntil={latestEpisode.freeUntil}
                    locale={locale}
                    price={latestEpisode.price}
                    purchaseSurface={latestEpisode.purchaseSurface}
                    sales={tenantSales(tenant)}
                    timeZone={timeZone}
                  />
                </span>
              </p>
              <Suspense
                fallback={<SkeletonButton className="w-40" size="lg" />}
              >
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
    </>
  );
};

export const FeaturedWorkSection = () => (
  <SectionErrorBoundary
    title={
      <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
        <Message message="storefront.top.featured_work_error" />
      </Suspense>
    }
  >
    <Suspense fallback={<FeaturedWorkSkeleton />}>
      <FeaturedWork />
    </Suspense>
  </SectionErrorBoundary>
);
