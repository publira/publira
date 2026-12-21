import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { Skeleton, SkeletonLine } from "@publira/ui-components/skeleton";
import type { ReactNode } from "react";
import { Suspense } from "react";

import * as ListPagination from "#components/list-pagination";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { searchPublishedCreators } from "#lib/creators";
import { getMessages } from "#lib/get-messages";
import { getLocale } from "#lib/locale";
import { getTenantId } from "#lib/tenant-id";

import type { SearchGroupView } from "../_lib/search-group";
import { searchPageHref } from "../_lib/search-params";

/** One cursor page of the creator group's own view. */
const CREATORS_PAGE_SIZE = 20;

/** How many creators the overview shows before the link into that view. */
const CREATORS_OVERVIEW_SIZE = 5;

/** Enough rows to fill a phone screen while the read comes back. */
const CREATORS_SKELETON_COUNT = 5;

export const CreatorResultsSkeleton = () => (
  <div className="divide-y divide-border border-t border-border">
    {Array.from({ length: CREATORS_SKELETON_COUNT }, (_, index) => (
      <div
        className="flex items-baseline justify-between gap-4 py-3"
        key={index}
      >
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-3 w-24" />
      </div>
    ))}
  </div>
);

/**
 * The pagination's `<nav>`, and the one place this group resolves the accessor
 * for a value that cannot be a node: an `aria-label`. The key stays written out
 * here, beside the call that reads it.
 */
const CreatorPaginationNav = async ({ children }: { children: ReactNode }) => {
  const t = await getMessages();

  return (
    <ListPagination.Root
      aria-label={t("storefront.search.creators_pagination_aria")}
    >
      {children}
    </ListPagination.Root>
  );
};

/** The two directions, written once for both places this group shows them. */
const CreatorPagination = ({
  nextToken,
  previousToken,
  query,
}: {
  nextToken: string;
  previousToken: string;
  query: string;
}) => (
  <Suspense fallback={<ListPagination.Skeleton />}>
    <CreatorPaginationNav>
      <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
        <ListPagination.Step
          href={
            previousToken
              ? searchPageHref({
                  query,
                  kind: "creators",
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
              ? searchPageHref({ query, kind: "creators", token: nextToken })
              : ""
          }
        >
          <Message message="storefront.common.next_page" />
        </ListPagination.Step>
      </Suspense>
    </CreatorPaginationNav>
  </Suspense>
);

/**
 * The credited creators whose name matches the keyword. This is the group that
 * answers a reader who typed a name rather than a title, so it stands on its
 * own: a keyword that matches no series at all still brings the creator back.
 *
 * In `page` view this is the whole group, one cursor page at a time. In
 * `overview` view it is the first few rows, and the link under them appears
 * only when the server hands back a next token — a "show all" that leads to the
 * same rows the reader is already looking at is a dead end.
 */
export const CreatorResults = async ({
  query,
  token,
  view,
}: {
  query: string;
  token: string;
  view: SearchGroupView;
}) => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);
  const overview = view === "overview";

  const result = await searchPublishedCreators(tenantId, {
    limit: overview ? CREATORS_OVERVIEW_SIZE : CREATORS_PAGE_SIZE,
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
              <Message message="storefront.search.creators_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const { creators, nextToken, previousToken } = result.value;

  if (creators.length === 0) {
    if (!token) {
      return (
        <EmptyState.Root>
          <EmptyState.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message
                message="storefront.search.creators_no_results"
                values={{ query }}
              />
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
              <Message message="storefront.creators.page_empty" />
            </Suspense>
          </EmptyState.Description>
        </EmptyState.Root>
        {previousToken || nextToken ? (
          <CreatorPagination
            nextToken={nextToken}
            previousToken={previousToken}
            query={query}
          />
        ) : (
          <p>
            <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
              <LocaleLink
                className="text-sm text-primary underline underline-offset-4"
                href={searchPageHref({ kind: "creators", query })}
              >
                <Message message="storefront.search.creators_first_page" />
              </LocaleLink>
            </Suspense>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-8">
      <ul className="divide-y divide-border border-t border-border">
        {creators.map((creator) => (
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

      {overview ? (
        nextToken && (
          <p>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <LocaleLink
                className="text-sm text-primary underline underline-offset-4"
                href={searchPageHref({ kind: "creators", query })}
              >
                <Message message="storefront.search.creators_show_all" />
              </LocaleLink>
            </Suspense>
          </p>
        )
      ) : (
        <CreatorPagination
          nextToken={nextToken}
          previousToken={previousToken}
          query={query}
        />
      )}
    </div>
  );
};
