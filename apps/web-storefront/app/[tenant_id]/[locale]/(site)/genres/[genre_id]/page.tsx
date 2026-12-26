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

import { EyeCatchPicture } from "#components/eye-catch-picture";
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
import {
  listPublishedGenres,
  listPublishedSeries,
  listRankedSeries,
} from "#lib/catalog";
import type { PublishedGenreItem } from "#lib/catalog";
import { getMessages } from "#lib/get-messages";
import { breadcrumbJsonLd } from "#lib/json-ld";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { openGraphCardImage, openGraphMetadata } from "#lib/open-graph";
import { tenantOpenGraphCardPath } from "#lib/open-graph-card-subject";
import { publicIdSchema } from "#lib/public-id";
import { getTenantSiteLabel } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";
import { tenantLocaleAlternates } from "#lib/tenant-locale-path";

import {
  GENRE_RANKING_SHELF_SIZE,
  GenreRanking,
} from "./_components/genre-ranking";
import {
  genreDetailHref,
  isNarrowedGenreSeries,
  parseGenreDetailSearchParams,
} from "./_lib/search-params";
import type { GenreDetailSearchParams } from "./_lib/search-params";

const GENRE_SERIES_PAGE_SIZE = 24;

type GenreDetailPageProps =
  PageProps<"/[tenant_id]/[locale]/genres/[genre_id]">;

const genreDetailParamsSchema = z.object({ genre_id: publicIdSchema });

/**
 * The genre a `public_id` names, or `null` when this tenant curates no such
 * genre. The genre list is the whole classification and is read under the same
 * arguments by `generateMetadata` and by the page body, so both share one
 * `"use cache"` entry and one RPC.
 */
const findGenre = (
  genres: readonly PublishedGenreItem[],
  genreId: string
): PublishedGenreItem | null =>
  genres.find((genre) => genre.publicId === genreId) ?? null;

export const generateStaticParams = () =>
  createPlaceholderStaticParams("tenant_id", "genre_id");

export const generateMetadata = async ({
  params,
}: GenreDetailPageProps): Promise<Metadata> => {
  const [rawParams, tenantId, locale] = await Promise.all([
    params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(genreDetailParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const { genre_id: genreId } = parsedParams;

  const [genres, t, alternates, siteLabel, cardPath] = await Promise.all([
    listPublishedGenres(tenantId, locale),
    getMessagesFor(locale),
    tenantLocaleAlternates(tenantId, locale, `/genres/${genreId}`),
    getTenantSiteLabel(tenantId, locale),
    tenantOpenGraphCardPath(tenantId, locale, { genreId, kind: "genre" }),
  ]);

  // An unavailable genre reads as "not found" for the `<title>` alone; the
  // page body below says what actually happened.
  const genre = genres.ok ? findGenre(genres.value, genreId) : null;

  if (!genre) {
    return { title: t("storefront.genres.not_found_title") };
  }

  const description = t("storefront.genres.detail_description", {
    count: genre.publishedSeriesCount,
    name: genre.name,
  });

  return {
    ...openGraphMetadata({
      description,
      image: cardPath ? openGraphCardImage(cardPath, genre.name) : undefined,
      siteName: siteLabel,
      title: genre.name,
      type: "website",
      url: alternates?.canonical,
    }),
    alternates,
    description,
    title: genre.name,
  };
};

const GenreDetailSkeleton = () => (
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
const GenreSeriesPaginationNav = async ({
  children,
}: {
  children: ReactNode;
}) => {
  const t = await getMessages();

  return (
    <ListPagination.Root
      aria-label={t("storefront.genres.series_pagination_aria")}
    >
      {children}
    </ListPagination.Root>
  );
};

const GenreSeriesPagination = ({
  genreId,
  nextToken,
  previousToken,
  query,
}: {
  genreId: string;
  nextToken: string;
  previousToken: string;
  query: GenreDetailSearchParams;
}) => (
  <Suspense fallback={<ListPagination.Skeleton />}>
    <GenreSeriesPaginationNav>
      <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
        <ListPagination.Step
          href={
            previousToken
              ? genreDetailHref(genreId, { ...query, token: previousToken })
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
              ? genreDetailHref(genreId, { ...query, token: nextToken })
              : ""
          }
        >
          <Message message="storefront.common.next_page" />
        </ListPagination.Step>
      </Suspense>
    </GenreSeriesPaginationNav>
  </Suspense>
);

const GenreSeries = async ({
  genreId,
  locale,
  query,
  tenantId,
}: {
  genreId: string;
  locale: Locale;
  query: GenreDetailSearchParams;
  tenantId: string;
}) => {
  const result = await listPublishedSeries(tenantId, {
    locale,
    genrePublicId: genreId,
    hasFreeEpisodes: query.free,
    limit: GENRE_SERIES_PAGE_SIZE,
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
                {isNarrowedGenreSeries(query) ? (
                  <Message message="storefront.series.filter_empty" />
                ) : (
                  <Message message="storefront.genres.series_empty" />
                )}
              </Suspense>
            </EmptyState.Description>
          </EmptyState.Root>
          {isNarrowedGenreSeries(query) && (
            <p>
              <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
                <LocaleLink
                  className="text-sm text-primary underline underline-offset-4"
                  href={`/genres/${genreId}`}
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
          <GenreSeriesPagination
            genreId={genreId}
            nextToken={nextToken}
            previousToken={previousToken}
            query={query}
          />
        ) : (
          <p>
            <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
              <LocaleLink
                className="text-sm text-primary underline underline-offset-4"
                href={genreDetailHref(genreId, { ...query, token: "" })}
              >
                <Message message="storefront.genres.series_first_page" />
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
      <GenreSeriesPagination
        genreId={genreId}
        nextToken={nextToken}
        previousToken={previousToken}
        query={query}
      />
    </div>
  );
};

/**
 * The genre's weekly chart. It is the all-ages one, which is the only chart a
 * genre has, so it is a shared read that hides no cover; the batch rewrites it
 * without a write that drops a tag, so new positions arrive with the cache
 * profile's own revalidation.
 */
const GenreRankingSection = async ({
  genreId,
  locale,
  tenantId,
}: {
  genreId: string;
  locale: Locale;
  tenantId: string;
}) => (
  <GenreRanking
    genreId={genreId}
    locale={locale}
    result={await listRankedSeries(tenantId, {
      locale,
      ageRating: "all",
      genrePublicId: genreId,
      limit: GENRE_RANKING_SHELF_SIZE,
      period: "weekly",
    })}
  />
);

const GenreDetailContent = async ({
  params,
  searchParams,
}: GenreDetailPageProps) => {
  const [rawParams, tenantId, locale] = await Promise.all([
    params,
    getTenantId(),
    getLocale(),
  ]);

  const parsedParams = parseRouteParams(genreDetailParamsSchema, rawParams);

  if (!parsedParams) {
    notFound();
  }

  const { genre_id: genreId } = parsedParams;

  // The genre is looked up from the path alone, before `searchParams` is
  // awaited: a `notFound()` that runs while the route is prerendered answers
  // 404, and one behind request data streams into a response already sent
  // with 200. A failed read is a value, not a throw: a `"use cache"` fill that
  // throws fails the whole request, so neither this page nor any boundary
  // would get to render anything.
  const genres = await listPublishedGenres(tenantId, locale);

  if (!genres.ok) {
    return <PageLoadError description={genres.message} />;
  }

  const genre = findGenre(genres.value, genreId);

  if (!genre) {
    notFound();
  }

  const query = parseGenreDetailSearchParams(await searchParams);

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-6 py-10">
      <Suspense fallback={null}>
        <JsonLd
          build={(site, t) =>
            breadcrumbJsonLd(site, [
              { href: "/genres", name: t("storefront.genres.list_title") },
              { href: `/genres/${genre.publicId}`, name: genre.name },
            ])
          }
        />
      </Suspense>
      <div className="grid gap-4">
        {genre.eyeCatchImageVariants && (
          <span className="block overflow-hidden rounded-surface bg-muted">
            <EyeCatchPicture
              alt=""
              imgClassName="aspect-video size-full object-cover"
              sizes="(max-width: 1200px) 100vw, 1152px"
              variants={genre.eyeCatchImageVariants}
            />
          </span>
        )}
        <div className="grid gap-2">
          <h1 className="font-serif text-3xl leading-tight" lang={genre.locale}>
            {genre.name}
          </h1>
          <p className="text-sm text-muted-foreground tabular-nums">
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message
                message="storefront.common.series_count"
                values={{ count: genre.publishedSeriesCount }}
              />
            </Suspense>
          </p>
        </div>
      </div>

      <Suspense fallback={null}>
        <GenreRankingSection
          genreId={genreId}
          locale={locale}
          tenantId={tenantId}
        />
      </Suspense>

      <Suspense fallback={<SeriesFilterFormSkeleton />}>
        <SeriesFilterForm
          basePath={`/genres/${genreId}`}
          genres={[]}
          query={query}
        />
      </Suspense>

      <Suspense fallback={<SeriesShelf.Skeleton />}>
        <GenreSeries
          genreId={genreId}
          locale={locale}
          query={query}
          tenantId={tenantId}
        />
      </Suspense>

      <p>
        <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
          <LocaleLink
            className="text-sm text-primary underline underline-offset-4"
            href="/genres"
          >
            <Message message="storefront.genres.back_to_list" />
          </LocaleLink>
        </Suspense>
      </p>
    </div>
  );
};

const Page = (props: GenreDetailPageProps) => (
  <Suspense fallback={<GenreDetailSkeleton />}>
    <GenreDetailContent {...props} />
  </Suspense>
);

export default Page;
