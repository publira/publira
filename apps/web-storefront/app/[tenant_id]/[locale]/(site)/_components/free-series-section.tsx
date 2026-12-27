import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import * as SeriesShelf from "#components/series-shelf";
import { getCatalogTopFreeSeries } from "#lib/catalog-top";
import { getLocale } from "#lib/locale";
import { getTenantId } from "#lib/tenant-id";

const FreeSeries = async () => {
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

/**
 * Where a reader can start without paying.
 *
 * The shelf is the same one the series list draws, so the free-episode count on
 * each cover is the one every other list shows; what this module adds is that
 * every cover on it has such a count.
 */
export const FreeSeriesSection = () => (
  <section aria-labelledby="free-series">
    <div className="flex items-baseline justify-between gap-4 border-b border-border pb-2">
      <h2 className="font-serif text-xl leading-tight" id="free-series">
        <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
          <Message message="storefront.top.free_heading" />
        </Suspense>
      </h2>
      {/* The same shelf as a full list: the series a reader can start without
          paying, which is what this module shows six of. */}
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
          <FreeSeries />
        </Suspense>
      </SectionErrorBoundary>
    </div>
  </section>
);
