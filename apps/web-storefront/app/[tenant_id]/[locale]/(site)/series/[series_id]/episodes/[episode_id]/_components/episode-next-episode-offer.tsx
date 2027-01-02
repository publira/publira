import { LinkButton } from "@publira/ui-components/button";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { EyeCatchFrame } from "#components/eye-catch-frame";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import type { TenantSales } from "#lib/app-payments";
import type { EpisodeNeighborItem, EpisodeSeriesSummary } from "#lib/catalog";
import { episodePath } from "#lib/episode-path";
import { getLocale } from "#lib/locale";

import { laterFreeEpisode } from "../_lib/next-free-episode";
import { EpisodeNeighborPrice } from "./episode-neighbor-price";

/**
 * The next episode, offered on the page after the last one as the reading
 * action: the facts the row under the reader gives, over a button the same
 * size as the other controls on this page.
 *
 * The button is the block's one link to the episode, its hit area stretched
 * over the whole block, so the artwork and the title open the episode as the
 * button does and the facts above it describe the link rather than repeating
 * it.
 *
 * Where the next episode is paid and a later one is free, a second button
 * beside it opens that one, so a reader who would rather not buy is not sent
 * back to the series page to find it. It is outlined rather than filled: the
 * next episode stays the reading action, the one filled button the page has.
 */
export const EpisodeNextEpisodeOffer = async ({
  nextEpisode,
  nextFreeEpisode,
  sales,
  series,
  tenantId,
  timeZone,
}: {
  nextEpisode: EpisodeNeighborItem;
  /**
   * The first later episode every reader may open, as `GetEpisodeDetail`
   * names it; absent when none is.
   */
  nextFreeEpisode?: EpisodeNeighborItem;
  /** Where the tenant can sell an episode right now. */
  sales: TenantSales;
  series: EpisodeSeriesSummary;
  tenantId: string;
  /** The tenant's time zone, which the end of a campaign is written in. */
  timeZone: string;
}) => {
  const locale = await getLocale();

  const freeEpisode = laterFreeEpisode(nextEpisode, nextFreeEpisode);

  const factsId = `next-episode-${nextEpisode.publicId}`;

  return (
    <div className="group relative grid w-full max-w-sm justify-items-center gap-3 text-center">
      <EyeCatchFrame
        alt=""
        className="aspect-16/9 w-full max-w-64 rounded-surface"
        preferredType="landscape"
        sizes="256px"
        variants={series.eyeCatchImageVariants}
      />
      <span className="grid max-w-64 gap-1" id={factsId}>
        <span className="flex flex-wrap items-baseline justify-center gap-x-3 gap-y-1 text-sm text-muted-foreground tabular-nums">
          <span>
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message
                message="storefront.common.episode_number"
                values={{ number: nextEpisode.orderIndex }}
              />
            </Suspense>
          </span>
          <span className="flex flex-wrap items-baseline justify-center gap-x-3 gap-y-1">
            <EpisodeNeighborPrice
              episode={nextEpisode}
              locale={locale}
              sales={sales}
              seriesId={series.id}
              tenantId={tenantId}
              timeZone={timeZone}
            />
          </span>
        </span>
        <span className="line-clamp-2 underline-offset-4 group-hover:underline">
          {nextEpisode.title}
        </span>
      </span>
      <span className="flex flex-wrap justify-center gap-3">
        <Suspense fallback={<SkeletonButton className="w-36" />}>
          <LinkButton
            aria-describedby={factsId}
            className="after:absolute after:inset-0"
            render={
              <LocaleLink
                href={episodePath(series.publicId, nextEpisode.publicId)}
              />
            }
            variant="secondary"
          >
            <Message message="storefront.episode.navigation.next" />
          </LinkButton>
        </Suspense>
        {freeEpisode ? (
          // Positioned, so it sits above the next episode's stretched hit area
          // rather than under it.
          <Suspense fallback={<SkeletonButton className="w-48" />}>
            <LinkButton
              className="relative"
              render={
                <LocaleLink
                  href={episodePath(series.publicId, freeEpisode.publicId)}
                />
              }
              variant="outline"
            >
              <Message
                message="storefront.episode.end.next_free_episode"
                values={{ number: freeEpisode.orderIndex }}
              />
            </LinkButton>
          </Suspense>
        ) : null}
      </span>
    </div>
  );
};
