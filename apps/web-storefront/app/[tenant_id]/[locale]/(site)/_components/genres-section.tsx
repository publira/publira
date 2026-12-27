import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { GenreChips } from "#components/genre-chips";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { listPublishedGenres } from "#lib/catalog";
import { getLocale } from "#lib/locale";
import { getTenantId } from "#lib/tenant-id";

/**
 * The way into the catalogue that is neither a shelf nor a search box: the
 * tenant's own classification, as one row of links.
 *
 * A tenant that curates no genre draws nothing at all, heading included, the
 * way the continue-reading module does for a reader with no history: a heading
 * over an empty row would announce a classification this site does not have.
 */
const Genres = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const result = await listPublishedGenres(tenantId, locale);

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.genres_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  if (result.value.length === 0) {
    return null;
  }

  return (
    <section aria-labelledby="browse-genres">
      <div className="flex items-baseline justify-between gap-4 border-b border-border pb-2">
        <h2 className="font-serif text-xl leading-tight" id="browse-genres">
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="storefront.top.genres_heading" />
          </Suspense>
        </h2>
        <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
          <LocaleLink
            className="text-sm text-primary underline underline-offset-4"
            href="/genres"
          >
            <Message message="storefront.top.view_all" />
          </LocaleLink>
        </Suspense>
      </div>
      <div className="mt-4">
        <GenreChips genres={result.value} />
      </div>
    </section>
  );
};

export const GenresSection = () => (
  <SectionErrorBoundary
    title={
      <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
        <Message message="storefront.top.genres_error" />
      </Suspense>
    }
  >
    <Suspense fallback={null}>
      <Genres />
    </Suspense>
  </SectionErrorBoundary>
);
