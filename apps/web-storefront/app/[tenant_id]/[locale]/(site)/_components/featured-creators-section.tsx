import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { getCatalogTopFeaturedCreators } from "#lib/catalog-top";
import { getLocale } from "#lib/locale";
import { getTenantId } from "#lib/tenant-id";

import { NameListSkeleton } from "./name-list-skeleton";

const FeaturedCreators = async () => {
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

export const FeaturedCreatorsSection = () => (
  <section aria-labelledby="featured-creators">
    <div className="flex items-baseline justify-between gap-4 border-b border-border pb-2">
      <h2 className="font-serif text-xl leading-tight" id="featured-creators">
        <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
          <Message message="storefront.top.featured_creators_heading" />
        </Suspense>
      </h2>
      <Suspense fallback={<SkeletonLine className="inline-block h-4 w-16" />}>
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
          <FeaturedCreators />
        </Suspense>
      </SectionErrorBoundary>
    </div>
  </section>
);
