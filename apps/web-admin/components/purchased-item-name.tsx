import Link from "next/link";

import { Message } from "#components/message";
import type { PurchaseItem } from "#lib/purchase";
import { purchasedItemHref } from "#lib/purchased-item";

/**
 * What a purchase bought, written out: the episode's or the volume's title,
 * its public ID when the title is empty, how many episodes the rest of the
 * series came to, or how many of the tenant's coins a pack granted, under the
 * tenant's word for them.
 */
export const PurchasedItemLabel = ({
  purchase: { item },
}: {
  purchase: PurchaseItem;
}) => {
  switch (item.kind) {
    case "series_bundle": {
      return (
        <Message
          message="admin.purchases.series_bundle"
          values={{ count: item.episodeCount }}
        />
      );
    }

    case "coin_pack": {
      return (
        <Message
          message="admin.purchases.coin_pack"
          values={{
            bonus: item.bonusCoins,
            coin_name: item.coinName,
            count: item.coins + item.bonusCoins,
          }}
        />
      );
    }

    default: {
      return item.title || item.publicId;
    }
  }
};

/**
 * What a purchase bought, linked to its console page, or written out where it
 * has none, as a pack of coins does not.
 */
export const PurchasedItemName = ({ purchase }: { purchase: PurchaseItem }) => {
  const href = purchasedItemHref(purchase);

  if (href === null) {
    return (
      <span className="font-medium">
        <PurchasedItemLabel purchase={purchase} />
      </span>
    );
  }

  return (
    <Link
      className="font-medium underline-offset-4 hover:underline"
      href={href}
    >
      <PurchasedItemLabel purchase={purchase} />
    </Link>
  );
};
