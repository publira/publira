import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { EyeCatchThumbnail } from "#components/eye-catch-thumbnail";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { getLocale } from "#lib/locale";
import { listMyRecentSeries } from "#lib/reading-progress";
import { getTenantDisplayTimeZone, getTenantSales } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

import { EpisodeRowPrice } from "./episode-row-price";
import * as EpisodeRows from "./episode-rows";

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
const ContinueReading = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [result, sales, timeZone] = await Promise.all([
    listMyRecentSeries(tenantId, { limit: maxContinueReading, locale }),
    getTenantSales(tenantId),
    getTenantDisplayTimeZone(tenantId),
  ]);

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
      <div className="mt-2">
        <EpisodeRows.Root>
          {result.series.map(({ episode, price, series }) => (
            <EpisodeRows.Item
              episodeId={episode.publicId}
              key={series.publicId}
              rating={series.ageRating}
              seriesId={series.publicId}
            >
              <EyeCatchThumbnail
                alt={series.title}
                variants={series.eyeCatchImageVariants}
              />
              <span className="min-w-0 flex-1">
                <EpisodeRows.Title number={episode.orderIndex}>
                  {episode.title}
                </EpisodeRows.Title>
                <span className="block truncate text-sm text-muted-foreground">
                  {series.title}
                </span>
                <EpisodeRowPrice
                  locale={locale}
                  price={price}
                  sales={sales}
                  timeZone={timeZone}
                />
              </span>
            </EpisodeRows.Item>
          ))}
        </EpisodeRows.Root>
      </div>
    </section>
  );
};

export const ContinueReadingSection = () => (
  <SectionErrorBoundary
    title={
      <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
        <Message message="storefront.top.continue_error" />
      </Suspense>
    }
  >
    <Suspense fallback={null}>
      <ContinueReading />
    </Suspense>
  </SectionErrorBoundary>
);
