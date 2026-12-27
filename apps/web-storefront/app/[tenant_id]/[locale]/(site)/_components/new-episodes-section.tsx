import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { EyeCatchThumbnail } from "#components/eye-catch-thumbnail";
import { FreeUntilBadge } from "#components/free-until-badge";
import { Message } from "#components/message";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { getCatalogTopNewEpisodes } from "#lib/catalog-top";
import { getLocale } from "#lib/locale";
import { getTenantDisplayTimeZone } from "#lib/tenant";
import { getTenantId } from "#lib/tenant-id";

import * as EpisodeRows from "./episode-rows";

const NewEpisodes = async () => {
  const [tenantId, locale] = await Promise.all([getTenantId(), getLocale()]);

  const [result, timeZone] = await Promise.all([
    getCatalogTopNewEpisodes(tenantId, { locale }),
    getTenantDisplayTimeZone(tenantId),
  ]);

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.top.new_episodes_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const newEpisodes = result.value;

  if (newEpisodes.length === 0) {
    return (
      <EmptyState.Root>
        <EmptyState.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="storefront.top.new_episodes_empty" />
          </Suspense>
        </EmptyState.Description>
      </EmptyState.Root>
    );
  }

  return (
    <EpisodeRows.Root>
      {newEpisodes.map((episode) => (
        <EpisodeRows.Item
          episodeId={episode.episodeId}
          key={episode.episodeId}
          rating={episode.ageRating}
          seriesId={episode.seriesId}
        >
          <EyeCatchThumbnail
            alt={episode.seriesTitle}
            variants={episode.eyeCatchImageVariants}
          />
          <EpisodeRows.Columns>
            {/* The badge of a free period takes a line of its own, so that on a
                phone it does not squeeze the title to nothing. */}
            <span className="grid min-w-0 flex-1 justify-items-start gap-1">
              <EpisodeRows.Title number={episode.episodeOrderIndex}>
                {episode.episodeTitle}
              </EpisodeRows.Title>
              {episode.freeUntil ? (
                <FreeUntilBadge
                  freeUntil={episode.freeUntil}
                  locale={locale}
                  timeZone={timeZone}
                />
              ) : null}
            </span>
            <EpisodeRows.Release
              locale={locale}
              publishedAt={episode.publishedAt}
              timeZone={timeZone}
            >
              {episode.seriesTitle}
            </EpisodeRows.Release>
          </EpisodeRows.Columns>
        </EpisodeRows.Item>
      ))}
    </EpisodeRows.Root>
  );
};

export const NewEpisodesSection = () => (
  <section aria-labelledby="new-episodes">
    <div className="border-b border-border pb-2">
      <h2 className="font-serif text-xl leading-tight" id="new-episodes">
        <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
          <Message message="storefront.top.new_episodes_heading" />
        </Suspense>
      </h2>
    </div>
    <div className="mt-2">
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="storefront.top.new_episodes_error" />
          </Suspense>
        }
      >
        <Suspense fallback={<EpisodeRows.Skeleton />}>
          <NewEpisodes />
        </Suspense>
      </SectionErrorBoundary>
    </div>
  </section>
);
