import type { Locale } from "@publira/i18n";
import { Suspense } from "react";

import { EpisodePrice } from "#components/episode-price";
import type { TenantSales } from "#lib/app-payments";
import type { EpisodeNeighborItem } from "#lib/catalog";

import { EpisodeRowErrorCatch } from "../../../_components/episode-row-error-catch";
import { ReaderEpisodePrice } from "../../../_components/reader-episode-price";

/**
 * What an episode linked to from this one costs the reader, as the series page
 * says it of the same episode. `EpisodeNeighbor` says nothing about the reader,
 * so the price every reader sees stands until what this one holds is read.
 */
export const EpisodeNeighborPrice = ({
  episode,
  locale,
  sales,
  seriesId,
  tenantId,
  timeZone,
}: {
  episode: EpisodeNeighborItem;
  locale: Locale;
  /** Where the tenant can sell an episode right now. */
  sales: TenantSales;
  seriesId: string;
  tenantId: string;
  /** The tenant's time zone, which the end of a campaign is written in. */
  timeZone: string;
}) => {
  const price = (
    <EpisodePrice
      campaign={episode.campaign}
      locale={locale}
      price={episode.isFree ? 0 : episode.price}
      purchaseSurface={episode.purchaseSurface}
      sales={sales}
      timeZone={timeZone}
    />
  );

  return (
    <EpisodeRowErrorCatch fallback={price}>
      <Suspense fallback={price}>
        <ReaderEpisodePrice
          episodePublicId={episode.publicId}
          isFreePeriodOpen={episode.isFree && episode.price > 0}
          seriesId={seriesId}
          tenantId={tenantId}
        >
          {price}
        </ReaderEpisodePrice>
      </Suspense>
    </EpisodeRowErrorCatch>
  );
};
