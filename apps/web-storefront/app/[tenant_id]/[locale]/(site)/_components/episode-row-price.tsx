import type { Locale } from "@publira/i18n";

import { EpisodePrice } from "#components/episode-price";
import type { TenantSales } from "#lib/app-payments";
import type { EpisodeRowPriceItem } from "#lib/catalog";

/**
 * What a row of the reader's own episode lists says of the episode's price:
 * that the body is free, what it costs a reader who cannot open it, and nothing
 * to one who can. An age the reader has not proved is not settled by paying, so
 * a row held back by it quotes nothing either.
 */
export const EpisodeRowPrice = ({
  locale,
  price: { access, campaign, freeUntil, price, purchaseSurface },
  sales,
  timeZone,
}: {
  locale: Locale;
  price: EpisodeRowPriceItem;
  /** Where the tenant can sell an episode right now. */
  sales: TenantSales;
  /** The tenant's time zone. */
  timeZone: string;
}) => {
  if (access !== "free" && access !== "locked") {
    return null;
  }

  return (
    <span className="text-sm text-muted-foreground tabular-nums">
      {access === "free" ? (
        <EpisodePrice
          freeUntil={freeUntil}
          locale={locale}
          price={0}
          purchaseSurface={purchaseSurface}
          sales={sales}
          timeZone={timeZone}
        />
      ) : (
        <EpisodePrice
          campaign={campaign}
          locale={locale}
          price={price}
          purchaseSurface={purchaseSurface}
          sales={sales}
          timeZone={timeZone}
        />
      )}
    </span>
  );
};
