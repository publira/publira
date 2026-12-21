import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import type { ReactNode } from "react";
import { Suspense } from "react";

import {
  AgeRatedHiddenNotice,
  AgeRatedVisibility,
} from "#components/age-rated-visibility";
import { AgeRatingBadge } from "#components/age-rating-badge";
import { CreatorCredits } from "#components/creator-credits";
import { EyeCatchThumbnail } from "#components/eye-catch-thumbnail";
import * as ListPagination from "#components/list-pagination";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { searchPublishedSeries } from "#lib/catalog";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { isNarrowedSeriesSearch } from "#lib/series-filters";
import type { SeriesSearchFilters } from "#lib/series-filters";
import { getTenantId } from "#lib/tenant-id";

import type { SearchGroupView } from "../_lib/search-group";
import { searchPageHref } from "../_lib/search-params";

/** One cursor page of the series group's own view. */
const SERIES_PAGE_SIZE = 20;

/** How many series the overview shows before the link into that view. */
const SERIES_OVERVIEW_SIZE = 5;

/** Enough rows to fill a phone screen while the read comes back. */
const SERIES_SKELETON_COUNT = 5;

export const SeriesResultsSkeleton = () => (
  <div className="divide-y divide-border border-t border-border">
    {Array.from({ length: SERIES_SKELETON_COUNT }, (_, index) => (
      <div className="flex items-center gap-4 py-3" key={index}>
        <Skeleton className="size-14 shrink-0 rounded-control" />
        <div className="grid flex-1 gap-2">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-1/3" />
        </div>
      </div>
    ))}
  </div>
);

/**
 * The pagination's `<nav>`, and the one place this group resolves the accessor
 * for a value that cannot be a node: an `aria-label`. The key stays written out
 * here, beside the call that reads it.
 */
const SeriesPaginationNav = async ({ children }: { children: ReactNode }) => {
  const t = await getMessages();

  return (
    <ListPagination.Root
      aria-label={t("storefront.search.series_pagination_aria")}
    >
      {children}
    </ListPagination.Root>
  );
};

/** The two directions, written once for both places this group shows them. */
const SeriesPagination = ({
  filters,
  nextToken,
  previousToken,
  query,
}: {
  filters: SeriesSearchFilters;
  nextToken: string;
  previousToken: string;
  query: string;
}) => (
  <Suspense fallback={<ListPagination.Skeleton />}>
    <SeriesPaginationNav>
      <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
        <ListPagination.Step
          href={
            previousToken
              ? searchPageHref({
                  filters,
                  query,
                  kind: "series",
                  token: previousToken,
                })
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
              ? searchPageHref({
                  filters,
                  query,
                  kind: "series",
                  token: nextToken,
                })
              : ""
          }
        >
          <Message message="storefront.common.next_page" />
        </ListPagination.Step>
      </Suspense>
    </SeriesPaginationNav>
  </Suspense>
);

/**
 * The series that match the keyword, narrowed and sorted by `filters`.
 *
 * In `page` view this is the whole group, one cursor page at a time. In
 * `overview` view it is the first few rows, and the link under them appears
 * only when the server hands back a next token — a "show all" that leads to the
 * same rows the reader is already looking at is a dead end.
 */
export const SeriesResults = async ({
  filters,
  query,
  token,
  view,
}: {
  filters: SeriesSearchFilters;
  query: string;
  token: string;
  view: SearchGroupView;
}) => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);
  const overview = view === "overview";

  const result = await searchPublishedSeries(tenantId, {
    genrePublicId: filters.genre,
    hasFreeEpisodes: filters.free,
    limit: overview ? SERIES_OVERVIEW_SIZE : SERIES_PAGE_SIZE,
    order: filters.order || undefined,
    status: filters.status || undefined,
    locale,
    query,
    token,
  });

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.search.series_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const { nextToken, previousToken, series } = result.value;

  if (series.length === 0) {
    if (!token) {
      return (
        <EmptyState.Root>
          <EmptyState.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              {isNarrowedSeriesSearch(filters) ? (
                <Message
                  message="storefront.search.series_filtered_no_results"
                  values={{ query }}
                />
              ) : (
                <Message
                  message="storefront.search.series_no_results"
                  values={{ query }}
                />
              )}
            </Suspense>
          </EmptyState.Description>
        </EmptyState.Root>
      );
    }

    // The rows this page pointed at are gone. The server hands back a token for
    // the neighbouring page when it can, and empty tokens when it cannot — then
    // the only way out is the first page (`proto/README.md`).
    return (
      <div className="grid gap-8">
        <EmptyState.Root>
          <EmptyState.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message message="storefront.series.page_empty" />
            </Suspense>
          </EmptyState.Description>
        </EmptyState.Root>
        {previousToken || nextToken ? (
          <SeriesPagination
            filters={filters}
            nextToken={nextToken}
            previousToken={previousToken}
            query={query}
          />
        ) : (
          <p>
            <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
              <LocaleLink
                className="text-sm text-primary underline underline-offset-4"
                href={searchPageHref({ filters, query, kind: "series" })}
              >
                <Message message="storefront.search.series_first_page" />
              </LocaleLink>
            </Suspense>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-8">
      <AgeRatedHiddenNotice ratings={series.map((item) => item.ageRating)} />
      <ul className="divide-y divide-border border-t border-border">
        {series.map((item) => (
          <AgeRatedVisibility key={item.publicId} rating={item.ageRating}>
            <li>
              <LocaleLink
                className="group flex items-center gap-4 py-3"
                href={`/series/${item.publicId}`}
              >
                <EyeCatchThumbnail
                  // The title is beside it in the row, so repeating it here
                  // would read every result out twice.
                  alt=""
                  variants={item.eyeCatchImageVariants}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-serif leading-tight underline-offset-4 group-hover:underline">
                    {item.title}
                  </span>
                  {item.credits.length > 0 && (
                    <span className="mt-1 line-clamp-2 block text-sm">
                      <CreatorCredits credits={item.credits} locale={locale} />
                    </span>
                  )}
                  {item.ageRating ? (
                    <span className="mt-1 block">
                      <AgeRatingBadge rating={item.ageRating} />
                    </span>
                  ) : null}
                </span>
              </LocaleLink>
            </li>
          </AgeRatedVisibility>
        ))}
      </ul>

      {overview ? (
        nextToken && (
          <p>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <LocaleLink
                className="text-sm text-primary underline underline-offset-4"
                href={searchPageHref({ kind: "series", query })}
              >
                <Message message="storefront.search.series_show_all" />
              </LocaleLink>
            </Suspense>
          </p>
        )
      ) : (
        <SeriesPagination
          filters={filters}
          nextToken={nextToken}
          previousToken={previousToken}
          query={query}
        />
      )}
    </div>
  );
};
