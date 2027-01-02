import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import { forEachPageWithToken } from "@publira/api-client/pagination";
import {
  ClientSurface,
  InAppPurchaseStore,
  PurchaseKind,
} from "@publira/api-client/public/types";
import type { MyPurchase } from "@publira/api-client/public/types";
import type { Locale } from "@publira/i18n";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { apiClient, buildSessionHeaders } from "./api-client";
import { applyOutsideChangeCacheLife } from "./cached-read";
import { getMessagesFor } from "./messages";
import { servedLocaleFrom } from "./served-locale";
import { resolveAccessToken } from "./session";

const defaultPurchasePageSize = 20;

/** One of the episodes a purchase of the rest of a series covered. */
export interface SeriesBundleEpisode {
  /** The locale the title was served in. */
  locale: Locale;
  orderIndex: number;
  publicId: string;
  title: string;
}

/**
 * What one purchase bought: an episode, a volume of the series, the episodes
 * of the series the reader did not hold yet when they bought the rest of it,
 * or a pack of the tenant's coins, with the coins and bonus coins it granted
 * and the tenant's word for them in the reader's locale.
 */
export type PurchasedItem =
  | { kind: "episode"; orderIndex: number; publicId: string; title: string }
  | {
      episodeCount: number;
      /**
       * In the order the series listed them when the reader bought them. Fewer
       * than `episodeCount` when the storefront may not show one of them, and
       * none from a server that predates the list.
       */
      episodes: SeriesBundleEpisode[];
      kind: "series_bundle";
    }
  | { kind: "volume"; publicId: string; title: string }
  | { bonusCoins: number; coinName: string; coins: number; kind: "coin_pack" };

export interface PurchaseItem {
  /**
   * Whether the App Store or Google Play charged the reader, and issued their
   * receipt in place of the tenant.
   */
  chargedByStore: boolean;
  /**
   * Set on an episode paid with the tenant's coins: how many were spent, and
   * the tenant's word for them in the reader's locale. Such a purchase took no
   * payment, so `priceAtPurchase` is 0 on it.
   */
  coinsSpent?: { coinName: string; count: number };
  /** ISO 4217 code of the currency the reader paid priceAtPurchase in. */
  currency: string;
  expiresAt: string;
  id: string;
  isActive: boolean;
  item: PurchasedItem;
  /**
   * Which of the episode's sales the reader bought, or `tip` for a tip to its
   * Authors, which opens nothing and is never active. A rental always carries
   * `expiresAt`, and a volume or the rest of a series is always a purchase.
   */
  kind: "purchase" | "rental" | "tip";
  /**
   * The price before a promotion code took its discount off, equal to
   * `priceAtPurchase` on a purchase no code discounted.
   */
  listPrice: number;
  priceAtPurchase: number;
  /**
   * The tenant's code the reader entered, as the tenant spelled it; empty on a
   * purchase none of the tenant's codes discounted, including one discounted
   * on the payment provider's own page.
   */
  promotionCode: string;
  purchasedAt: string;
  /**
   * What the tenant's staff asked the payment provider to refund that the
   * provider has yet to report, in the same unit as priceAtPurchase; 0 while
   * no such refund waits. Once reported, it counts in `refundedAmount`.
   */
  refundRequestedAmount: number;
  /** What has been refunded so far, in the same unit as priceAtPurchase. */
  refundedAmount: number;
  /** Set once the refunds reach the price; empty until then. */
  refundedAt: string;
  /**
   * Set once the purchase stopped opening its episode before its reading
   * period ran out — refunded in full, disputed, or refunded by staff.
   */
  revokedAt: string;
  series: { publicId: string; title: string };
  /**
   * The tax `priceAtPurchase` includes, in the same unit, at the rate the
   * tenant had when the purchase was made, in basis points. Absent on a
   * purchase made while the tenant stated no rate, on a pack of coins, and on
   * an episode paid with coins, none of which was charged tax.
   */
  tax?: { amount: number; rateBps: number };
}

export type ListPurchasesResult =
  | {
      nextToken: string;
      ok: true;
      previousToken: string;
      purchases: PurchaseItem[];
    }
  | {
      message: string;
      nextToken: string;
      ok: false;
      previousToken: string;
      purchases: PurchaseItem[];
      requiresSignIn: boolean;
    };

type CachedListPurchasesResult = ListPurchasesResult & {
  unexpected: boolean;
};

export interface ListPurchasesInput {
  limit?: number;
  /** UI locale the failure wording belongs to; part of the cache key. */
  locale: Locale;
  token?: string;
}

const emptyPurchasePage: Pick<
  ListPurchasesResult,
  "nextToken" | "previousToken" | "purchases"
> = {
  nextToken: "",
  previousToken: "",
  purchases: [],
};

type RawPurchase = Pick<
  MyPurchase,
  | "coinName"
  | "coinPack"
  | "coinsSpent"
  | "currency"
  | "episode"
  | "expiresAt"
  | "id"
  | "inAppPurchaseStore"
  | "isActive"
  | "kind"
  | "listPrice"
  | "priceAtPurchase"
  | "promotionCode"
  | "purchasedAt"
  | "refundRequestedAmount"
  | "refundedAmount"
  | "refundedAt"
  | "revokedAt"
  | "series"
  | "seriesBundle"
  | "store"
  | "taxAmount"
  | "taxRateBps"
  | "volume"
>;

/** Unspecified, which the server never answers, reads as the permanent copy. */
const toPurchaseKind = (
  kind: PurchaseKind | undefined
): PurchaseItem["kind"] => {
  switch (kind) {
    case PurchaseKind.RENTAL: {
      return "rental";
    }

    case PurchaseKind.TIP: {
      return "tip";
    }

    default: {
      return "purchase";
    }
  }
};

/**
 * The API sets exactly one of the four. A purchase that names none reads as
 * an episode, which is what every purchase was before the others existed.
 */
const toPurchasedItem = (
  {
    coinName,
    coinPack,
    episode,
    seriesBundle,
    volume,
  }: Pick<
    RawPurchase,
    "coinName" | "coinPack" | "episode" | "seriesBundle" | "volume"
  >,
  requestedLocale: Locale
): PurchasedItem => {
  if (coinPack) {
    return {
      bonusCoins: coinPack.bonusCoins ?? 0,
      coinName: coinName ?? "",
      coins: coinPack.coins ?? 0,
      kind: "coin_pack",
    };
  }

  if (volume) {
    return {
      kind: "volume",
      publicId: volume.publicId ?? "",
      title: volume.title ?? "",
    };
  }

  if (seriesBundle) {
    return {
      episodeCount: seriesBundle.episodeCount ?? 0,
      episodes: (seriesBundle.episodes ?? []).map((bundled) => ({
        locale: servedLocaleFrom(bundled.locale, requestedLocale),
        orderIndex: bundled.orderIndex ?? 0,
        publicId: bundled.publicId ?? "",
        title: bundled.title ?? "",
      })),
      kind: "series_bundle",
    };
  }

  return {
    kind: "episode",
    orderIndex: episode?.orderIndex ?? 0,
    publicId: episode?.publicId ?? "",
    title: episode?.title ?? "",
  };
};

/**
 * The price before any promotion code. A server that predates the codes
 * answers 0, and discounted nothing, so the price paid stands in for it.
 */
const toListPrice = ({
  listPrice,
  priceAtPurchase,
}: Pick<RawPurchase, "listPrice" | "priceAtPurchase">): number =>
  (listPrice ?? 0) > 0 ? (listPrice ?? 0) : (priceAtPurchase ?? 0);

/**
 * Either field says a store charged the reader: a server of v0.9.0 or earlier
 * sends only the store's name.
 */
const isChargedByStore = ({
  inAppPurchaseStore,
  store,
}: Pick<RawPurchase, "inAppPurchaseStore" | "store">): boolean =>
  (inAppPurchaseStore ?? InAppPurchaseStore.UNSPECIFIED) !==
    InAppPurchaseStore.UNSPECIFIED || Boolean(store);

const mapPurchase = (
  purchase: RawPurchase,
  requestedLocale: Locale
): PurchaseItem => ({
  chargedByStore: isChargedByStore(purchase),
  coinsSpent: purchase.coinsSpent
    ? { coinName: purchase.coinName ?? "", count: purchase.coinsSpent }
    : undefined,
  currency: purchase.currency ?? "",
  expiresAt: purchase.expiresAt ?? "",
  id: purchase.id ?? "",
  isActive: purchase.isActive ?? false,
  item: toPurchasedItem(purchase, requestedLocale),
  kind: toPurchaseKind(purchase.kind),
  listPrice: toListPrice(purchase),
  priceAtPurchase: purchase.priceAtPurchase ?? 0,
  promotionCode: purchase.promotionCode ?? "",
  purchasedAt: purchase.purchasedAt ?? "",
  refundRequestedAmount: purchase.refundRequestedAmount ?? 0,
  refundedAmount: purchase.refundedAmount ?? 0,
  refundedAt: purchase.refundedAt ?? "",
  revokedAt: purchase.revokedAt ?? "",
  series: {
    publicId: purchase.series?.publicId ?? "",
    title: purchase.series?.title ?? "",
  },
  tax:
    purchase.taxAmount === undefined || purchase.taxRateBps === undefined
      ? undefined
      : { amount: purchase.taxAmount, rateBps: purchase.taxRateBps },
});

/**
 * The private read of the signed-in reader's purchases, which the library
 * lists. An Action that records a purchase itself clears it;
 * `readPurchaseList` says which purchases those are, and when the others show.
 */
export const purchasesCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:purchases`;

/**
 * A private, paged list of the signed-in reader's purchases.
 *
 * The purchases this app records itself are an episode paid with coins, a
 * checkout whose promotion code takes the whole price off, and a payment a
 * provider's script took on the payment page, and the Actions that record
 * them clear {@link purchasesCacheTag}. Every other checkout Action only
 * hands the reader to the payment provider, and the purchase is recorded when
 * the provider's notification reaches the API, so such a purchase shows in the
 * library once the private entry is a minute old
 * (`OUTSIDE_CHANGE_CACHE_LIFE`), or on a reload.
 */
const readPurchaseList = async (
  tenantId: string,
  input: ListPurchasesInput,
  accessToken: string
): Promise<CachedListPurchasesResult> => {
  "use cache: private";

  cacheTag(purchasesCacheTag(tenantId));
  applyOutsideChangeCacheLife();

  const { locale } = input;
  const t = await getMessagesFor(locale);

  if (!accessToken) {
    return {
      ...emptyPurchasePage,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
      unexpected: false,
    };
  }

  try {
    const response = await apiClient.purchase.listMyPurchases(
      {
        locale,
        limit: input.limit ?? defaultPurchasePageSize,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
        token: input.token ?? "",
      },
      buildSessionHeaders(accessToken)
    );

    return {
      nextToken: response.nextToken ?? "",
      ok: true,
      previousToken: response.previousToken ?? "",
      purchases: (response.purchases ?? []).map((purchase) =>
        mapPurchase(purchase, locale)
      ),
      unexpected: false,
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      ...emptyPurchasePage,
      message: rpcErrorMessage(error, t("storefront.library.list_failed"), {
        locale,
      }),
      ok: false,
      requiresSignIn: isRpcError(error, Code.Unauthenticated),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

export const listMyPurchases = async (
  tenantId: string,
  input: ListPurchasesInput
): Promise<ListPurchasesResult> => {
  const { unexpected, ...result } = await readPurchaseList(
    tenantId,
    input,
    await resolveAccessToken()
  );

  if (unexpected) {
    const t = await getMessagesFor(input.locale);

    throw new Error(
      result.ok ? t("storefront.library.list_failed") : result.message
    );
  }

  return result;
};

/** The largest page `ListMyPurchases` answers. */
const maxPurchasePageSize = 100;

/**
 * The most purchases one download holds: far past any reader's history, and
 * short of what would keep a Route Handler reading until the process runs out
 * of memory.
 */
const maxPurchasesPerDownload = 10_000;

/**
 * Every purchase the library lists for the reader `accessToken` belongs to,
 * newest first, read page by page for the purchase history download. Like the
 * library, it leaves out an episode the storefront may not show, and names each
 * work in `locale`.
 *
 * `null` when the read stopped short of the end of the list, on
 * {@link maxPurchasesPerDownload} or on a page token the API answered twice:
 * the caller reports the download as failed rather than handing over part of
 * the history as if it were all of it.
 *
 * Uncached: a download is asked for once and should report the purchases as
 * they stand, a refund recorded a moment ago included. An RPC error is thrown
 * as it is, for the caller to turn a rejected session into the sign-in flow.
 */
export const listAllMyPurchases = async (
  tenantId: string,
  accessToken: string,
  locale: Locale
): Promise<PurchaseItem[] | null> => {
  const purchases: PurchaseItem[] = [];

  const stop = await forEachPageWithToken(
    async (token, limit) => {
      const response = await apiClient.purchase.listMyPurchases(
        {
          surface: ClientSurface.WEB,
          tenant: { tenantId },
          limit,
          locale,
          token,
        },
        buildSessionHeaders(accessToken)
      );

      return {
        items: response.purchases ?? [],
        nextToken: response.nextToken ?? "",
      };
    },
    (items) => {
      purchases.push(...items.map((item) => mapPurchase(item, locale)));
    },
    {
      maxPages: Math.ceil(maxPurchasesPerDownload / maxPurchasePageSize),
      maxRows: maxPurchasesPerDownload,
      pageSize: maxPurchasePageSize,
    }
  );

  return stop === "completed" ? purchases : null;
};

export type FindMyEpisodePurchaseResult =
  | {
      ok: true;
      /** `null` while the provider's notification has not recorded it yet. */
      purchase: PurchaseItem | null;
    }
  | { message: string; ok: false };

/**
 * The purchase that opens the episode `episodePublicId` for the reader now,
 * looked for in the first page of their purchases, which lists the newest
 * first.
 *
 * Active purchases alone, because the list keeps the rest: a rental that ran
 * out, a refund, and a tip would otherwise pass for the checkout the reader
 * just came back from, whose purchase is still on its way. The gate offers a
 * checkout only to a reader the episode is closed to, so what is active is what
 * they just paid for, except where they bought the permanent copy from a gate
 * left open since before a rental: that rental is found until the copy is
 * recorded, because the return URL does not name the sale (#9370).
 *
 * Uncached, unlike the library's read: it is asked for on the return from a
 * payment, which is the moment the purchase is recorded.
 */
export const findMyEpisodePurchase = async (
  tenantId: string,
  episodePublicId: string,
  locale: Locale
): Promise<FindMyEpisodePurchaseResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.purchase.listMyPurchases(
      {
        locale,
        limit: defaultPurchasePageSize,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
      },
      buildSessionHeaders(accessToken)
    );

    return {
      ok: true,
      purchase:
        (response.purchases ?? [])
          .map((purchase) => mapPurchase(purchase, locale))
          .find(
            ({ isActive, item }) =>
              isActive &&
              item.kind === "episode" &&
              item.publicId === episodePublicId
          ) ?? null,
    };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("storefront.library.list_failed"), {
        locale,
      }),
      ok: false,
    };
  }
};
