import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { EyeCatchThumbnail } from "#components/eye-catch-thumbnail";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { getCatalogTopUpdatedSeries } from "#lib/catalog-top";
import { getLocale } from "#lib/locale";
import { getTenantDisplayTimeZone } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

import * as EpisodeRows from "./episode-rows";

const UpdatedSeries = async () => {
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
    <EpisodeRows.Root>
      {updatedSeries.map((item) => (
        <EpisodeRows.Item
          episodeId={item.latestEpisodeId}
          key={item.seriesId}
          rating={item.ageRating}
          seriesId={item.seriesId}
        >
          <EyeCatchThumbnail
            alt={item.seriesTitle}
            variants={item.eyeCatchImageVariants}
          />
          <EpisodeRows.Columns>
            <EpisodeRows.Title number={item.latestEpisodeOrderIndex}>
              {item.latestEpisodeTitle}
            </EpisodeRows.Title>
            <EpisodeRows.Release
              locale={locale}
              publishedAt={item.latestPublishedAt}
              timeZone={timeZone}
            >
              {item.seriesTitle}
            </EpisodeRows.Release>
          </EpisodeRows.Columns>
        </EpisodeRows.Item>
      ))}
    </EpisodeRows.Root>
  );
};

export const UpdatedSeriesSection = () => (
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
        <Suspense fallback={<EpisodeRows.Skeleton />}>
          <UpdatedSeries />
        </Suspense>
      </SectionErrorBoundary>
    </div>
  </section>
);
