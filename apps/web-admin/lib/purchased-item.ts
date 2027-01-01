import type { Locale } from "@publira/i18n";
import { encodePath } from "@publira/utils";

import { getMessagesFor } from "./messages";
import type { PurchaseItem } from "./purchase";

/**
 * What `PurchasedItemLabel` writes out, as a string, for an accessible name
 * that has to tell apart the purchases of one list.
 */
export const purchasedItemLabel = async (
  purchase: PurchaseItem,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);
  const { item } = purchase;

  switch (item.kind) {
    case "series_bundle": {
      return t("admin.purchases.series_bundle", { count: item.episodeCount });
    }

    case "coin_pack": {
      return t("admin.purchases.coin_pack", {
        bonus: item.bonusCoins,
        coin_name: item.coinName,
        count: item.coins + item.bonusCoins,
      });
    }

    default: {
      return item.title || item.publicId;
    }
  }
};

/** {@link purchasedItemLabel} of every purchase of a list, by purchase ID. */
export const purchasedItemLabels = async (
  purchases: readonly PurchaseItem[],
  locale: Locale
): Promise<ReadonlyMap<string, string>> =>
  new Map(
    await Promise.all(
      purchases.map(
        async (purchase) =>
          [purchase.id, await purchasedItemLabel(purchase, locale)] as const
      )
    )
  );

/**
 * The console page of what a purchase bought, or `null` for a pack of coins,
 * which has none. The rest of a series has no page of its own, so it opens
 * the series.
 */
export const purchasedItemHref = (purchase: PurchaseItem): string | null => {
  const { item, seriesPublicId } = purchase;

  switch (item.kind) {
    case "episode": {
      return encodePath("series", seriesPublicId, "episodes", item.publicId);
    }

    case "volume": {
      return encodePath("series", seriesPublicId, "volumes", item.publicId);
    }

    case "coin_pack": {
      return null;
    }

    default: {
      return encodePath("series", seriesPublicId);
    }
  }
};
