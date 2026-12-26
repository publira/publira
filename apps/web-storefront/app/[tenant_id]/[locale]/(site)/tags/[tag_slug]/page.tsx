import type { Locale } from "@publira/i18n";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { createPlaceholderStaticParams } from "@publira/utils/next-static-params";
import { parseRouteParams } from "@publira/utils/route-params";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { z } from "zod";

import { JsonLd } from "#components/json-ld";
import * as ListPagination from "#components/list-pagination";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { PageLoadError } from "#components/page-load-error";
import {
  SeriesFilterForm,
  SeriesFilterFormSkeleton,
} from "#components/series-filter-form";
import * as SeriesShelf from "#components/series-shelf";
import { findPublishedTagBySlug, listPublishedSeries } from "#lib/catalog";
import { getMessages } from "#lib/get-messages";
import { breadcrumbJsonLd } from "#lib/json-ld";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { openGraphCardImage, openGraphMetadata } from "#lib/open-graph";
import { tenantOpenGraphCardPath } from "#lib/open-graph-card-subject";
import { tagSlugSchema } from "#lib/tag-slug";
import { getTenantSiteLabel } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";
import { tenantLocaleAlternates } from "#lib/tenant-locale-path";

import {
  isNarrowedTagSeries,
  parseTagDetailSearchParams,
  tagDetailHref,
  tagDetailPath,
} from "./_lib/search-params";
import type { TagDetailSearchParams } from "./_lib/search-params";

const TAG_SERIES_PAGE_SIZE = 24;

type TagDetailPageProps = PageProps<"/[tenant_id]/[locale]/tags/[tag_slug]">;

const tagDetailParamsSchema = z.object({ tag_slug: tagSlugSchema });

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id", "tag_slug");

export const generateMetadata = async ({
  params,
}: TagDetailPageProps): Promise<Metadata> => {
  const [rawParams, tenantId, locale] = await Promise.all([
    params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(tagDetailParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const { tag_slug: tagSlug } = parsedParams;

  const [result, t, alternates, siteLabel, cardPath] = await Promise.all([
    findPublishedTagBySlug(tenantId, tagSlug, locale),
    getMessagesFor(locale),
    tenantLocaleAlternates(tenantId, locale, tagDetailPath(tagSlug)),
    getTenantSiteLabel(tenantId, locale),
    tenantOpenGraphCardPath(tenantId, locale, { kind: "tag", tagSlug }),
  ]);

  // An unavailable tag reads as "not found" for the `<title>` alone; the page
  // body below says what actually happened.
  const tag = result.ok ? result.value : null;

  if (!tag) {
    return { title: t("storefront.tags.not_found_title") };
  }

  const description = t("storefront.tags.detail_description", {
    count: tag.publishedSeriesCount,
    name: tag.name,
  });

  return {
    ...openGraphMetadata({
      description,
      image: cardPath ? openGraphCardImage(cardPath, tag.name) : undefined,
      siteName: siteLabel,
      title: tag.name,
      type: "website",
      url: alternates?.canonical,
    }),
    alternates,
    description,
    title: tag.name,
  };
};

const TagDetailSkeleton = () => (
  <div className="mx-auto grid max-w-6xl gap-8 px-6 py-10">
    <div className="grid gap-2">
      <SkeletonLine className="h-8 w-1/2" />
      <SkeletonLine className="h-4 w-40" />
    </div>
    <SeriesFilterFormSkeleton />
    <SeriesShelf.Skeleton />
  </div>
);

/**
 * The pagination's `<nav>`, and the one component on this screen that resolves
 * the accessor: an `aria-label` cannot be a node. The key stays written out
 * here, beside the call that reads it.
 */
const TagSeriesPaginationNav = async ({
  children,
}: {
  children: ReactNode;
}) => {
  const t = await getMessages();

  return (
    <ListPagination.Root
      aria-label={t("storefront.tags.series_pagination_aria")}
    >
      {children}
    </ListPagination.Root>
  );
};

const TagSeriesPagination = ({
  nextToken,
  previousToken,
  query,
  tagSlug,
}: {
  nextToken: string;
  previousToken: string;
  query: TagDetailSearchParams;
  tagSlug: string;
}) => (
  <Suspense fallback={<ListPagination.Skeleton />}>
    <TagSeriesPaginationNav>
      <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
        <ListPagination.Step
          href={
            previousToken
              ? tagDetailHref(tagSlug, { ...query, token: previousToken })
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
              ? tagDetailHref(tagSlug, { ...query, token: nextToken })
              : ""
          }
        >
          <Message message="storefront.common.next_page" />
        </ListPagination.Step>
      </Suspense>
    </TagSeriesPaginationNav>
  </Suspense>
);

const TagSeries = async ({
  locale,
  query,
  tagSlug,
  tenantId,
}: {
  locale: Locale;
  query: TagDetailSearchParams;
  tagSlug: string;
  tenantId: string;
}) => {
  const result = await listPublishedSeries(tenantId, {
    locale,
    tagSlug,
    hasFreeEpisodes: query.free,
    limit: TAG_SERIES_PAGE_SIZE,
    order: query.order,
    status: query.status || undefined,
    token: query.token,
  });

  // The series list is one section of this page, so a failed read replaces
  // that section and leaves the heading and the filters above it standing.
  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.series.list_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const { nextToken, previousToken, series } = result.value;

  if (series.length === 0) {
    if (!query.token) {
      return (
        <div className="grid gap-8">
          <EmptyState.Root>
            <EmptyState.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
                {isNarrowedTagSeries(query) ? (
                  <Message message="storefront.series.filter_empty" />
                ) : (
                  <Message message="storefront.tags.series_empty" />
                )}
              </Suspense>
            </EmptyState.Description>
          </EmptyState.Root>
          {isNarrowedTagSeries(query) && (
            <p>
              <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
                <LocaleLink
                  className="text-sm text-primary underline underline-offset-4"
                  href={tagDetailPath(tagSlug)}
                >
                  <Message message="storefront.series.filter_clear" />
                </LocaleLink>
              </Suspense>
            </p>
          )}
        </div>
      );
    }

    // The covers this page pointed at are gone. The server hands back a token
    // for the neighbouring page when it can, and empty tokens when it cannot —
    // then the only way out is the first page (`proto/README.md`).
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
          <TagSeriesPagination
            nextToken={nextToken}
            previousToken={previousToken}
            query={query}
            tagSlug={tagSlug}
          />
        ) : (
          <p>
            <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
              <LocaleLink
                className="text-sm text-primary underline underline-offset-4"
                href={tagDetailHref(tagSlug, { ...query, token: "" })}
              >
                <Message message="storefront.tags.series_first_page" />
              </LocaleLink>
            </Suspense>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-8">
      <SeriesShelf.Root locale={locale} series={series} />
      <TagSeriesPagination
        nextToken={nextToken}
        previousToken={previousToken}
        query={query}
        tagSlug={tagSlug}
      />
    </div>
  );
};

const TagDetailContent = async ({
  params,
  searchParams,
}: TagDetailPageProps) => {
  const [rawParams, tenantId, locale] = await Promise.all([
    params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(tagDetailParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const { tag_slug: tagSlug } = parsedParams;

  // The tag is looked up from the path alone, before `searchParams` is
  // awaited: a `notFound()` that runs while the route is prerendered answers
  // 404, and one behind request data streams into a response already sent
  // with 200. A failed read is a value, not a throw: a `"use cache"` fill that
  // throws fails the whole request, so neither this page nor any boundary
  // would get to render anything.
  const result = await findPublishedTagBySlug(tenantId, tagSlug, locale);

  if (!result.ok) {
    return <PageLoadError description={result.message} />;
  }

  const tag = result.value;

  if (!tag) {
    notFound();
  }

  const query = parseTagDetailSearchParams(await searchParams);

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-6 py-10">
      {/* No step between the top page and a tag: the site has no list of tags,
      so a tag is reached from the works that carry it. */}
      <Suspense fallback={null}>
        <JsonLd
          build={(site) =>
            breadcrumbJsonLd(site, [
              { href: `/tags/${tagSlug}`, name: tag.name },
            ])
          }
        />
      </Suspense>
      <div className="grid gap-2">
        <h1 className="font-serif text-3xl leading-tight">{tag.name}</h1>
        <p className="text-sm text-muted-foreground tabular-nums">
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message
              message="storefront.common.series_count"
              values={{ count: tag.publishedSeriesCount }}
            />
          </Suspense>
        </p>
      </div>

      <Suspense fallback={<SeriesFilterFormSkeleton />}>
        <SeriesFilterForm
          basePath={tagDetailPath(tagSlug)}
          genres={[]}
          query={query}
        />
      </Suspense>

      <Suspense fallback={<SeriesShelf.Skeleton />}>
        <TagSeries
          locale={locale}
          query={query}
          tagSlug={tagSlug}
          tenantId={tenantId}
        />
      </Suspense>

      <p>
        <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
          <LocaleLink
            className="text-sm text-primary underline underline-offset-4"
            href="/series"
          >
            <Message message="storefront.series.back_to_list" />
          </LocaleLink>
        </Suspense>
      </p>
    </div>
  );
};

const Page = (props: TagDetailPageProps) => (
  <Suspense fallback={<TagDetailSkeleton />}>
    <TagDetailContent {...props} />
  </Suspense>
);

export default Page;
