import { PurchaseRevocationReason } from "@publira/api-client/admin/purchase";
import { PurchaseKind } from "@publira/api-client/admin/types";
import type { AdminPurchase } from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isMissingResourceRpcError,
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorCode,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient, withSessionHeaders } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import type { CursorPageOptions, CursorPageTokens } from "./cursor-page";
import {
  cursorPageRequest,
  cursorPageTokens,
  emptyCursorPageTokens,
} from "./cursor-page";
import { inAppPurchaseStoreName } from "./in-app-purchase-store";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { getAccessToken } from "./session";
import { stepUpCallOptions } from "./step-up";

/**
 * Which sale of an episode a purchase was: its permanent copy, a rental of it,
 * or a tip to its Authors, which opens nothing. A volume, the rest of a
 * series, and a pack of coins are always `purchase`.
 */
export type PurchaseKindValue = "purchase" | "rental" | "tip";

/** Why a purchase stopped opening what it bought, or `""` while it still does. */
export type PurchaseRevocationReasonValue = "" | "dispute" | "refund" | "staff";

/** An episode a purchase of the rest of a series covered. */
export interface PurchasedEpisode {
  publicId: string;
  title: string;
}

/**
 * What a purchase bought. The API leaves the fields of the other kinds empty,
 * so each kind carries only its own.
 */
export type PurchasedItem =
  | { kind: "episode"; publicId: string; title: string }
  | { kind: "volume"; publicId: string; title: string }
  /**
   * The rest of the series, bought in one checkout, with the episodes it
   * covered in the series' order. A server of the release before
   * `SeriesBundle.episodes` answers the count alone, so `episodes` can be
   * empty.
   */
  | {
      episodeCount: number;
      episodes: PurchasedEpisode[];
      kind: "series_bundle";
    }
  /**
   * A pack of the tenant's coins: the coins and bonus coins it granted, and
   * the tenant's word for them in its default locale. It is of no series.
   */
  | { bonusCoins: number; coinName: string; coins: number; kind: "coin_pack" };

export interface PurchaseItem {
  currency: string;
  expiresAt: string;
  /** The UUID GetPurchase and RefundPurchase address the purchase by. */
  id: string;
  item: PurchasedItem;
  kind: PurchaseKindValue;
  /**
   * The price before a promotion code took its discount off: what the
   * purchase would have been sold at. Equal to `price` on a purchase no code
   * discounted.
   */
  listPrice: bigint;
  /** What the reader paid, after any promotion code. */
  price: bigint;
  /**
   * The tenant's promotion code that discounted the purchase, as it was
   * created, or `""`. A code entered on Stripe's checkout page is not one of
   * the tenant's, so such a purchase names none and still has a `listPrice`
   * above its `price`.
   */
  promotionCode: string;
  /** The payment provider the reader paid through, or `""`. */
  provider: string;
  purchasedAt: string;
  /** Empty, with the name and the public ID, once the reader deleted their account. */
  readerEmail: string;
  readerName: string;
  readerPublicId: string;
  refundable: boolean;
  refundedAmount: bigint;
  refundedAt: string;
  /**
   * What of a refund in part staff asked for the provider has yet to report,
   * or `0` while none is waiting.
   */
  refundRequestedAmount: bigint;
  revocationReason: PurchaseRevocationReasonValue;
  revokedAt: string;
  seriesPublicId: string;
  seriesTitle: string;
  /** The store that charged the reader (`app_store`, `google_play`), or `""`. */
  store: string;
  /**
   * The tenant's tax rate when the purchase was made, in basis points, and the
   * tax `price` includes at it. Both `null` on a purchase made while the
   * tenant had no rate, and on a pack of coins, whose tax is recorded on the
   * purchases its coins pay for.
   */
  taxAmount: bigint | null;
  taxRateBps: number | null;
  test: boolean;
}

/**
 * The filters ListPurchases takes. The series and the episode are named by
 * primary key.
 */
export type ListPurchasesOptions = CursorPageOptions & {
  episodeId?: string;
  /** An ISO-8601 instant; only purchases made at or after it. */
  purchasedFrom?: string;
  /** An ISO-8601 instant; only purchases made before it. */
  purchasedTo?: string;
  readerEmail?: string;
  seriesId?: string;
};

export type ListPurchasesResult = CursorPageTokens & {
  message?: string;
  ok: boolean;
  purchases: PurchaseItem[];
  /** The API rejected the session — the page raises the login redirect. */
  requiresSignIn?: boolean;
};

export type GetPurchaseResult =
  | {
      ok: true;
      /** `null` when the tenant holds no such purchase. */
      purchase: PurchaseItem | null;
    }
  | { message: string; ok: false; requiresSignIn?: boolean };

export type RefundPurchaseResult =
  | { ok: true; purchase: PurchaseItem }
  | { message: string; ok: false };

const purchaseKinds: Partial<Record<PurchaseKind, PurchaseKindValue>> = {
  [PurchaseKind.RENTAL]: "rental",
  [PurchaseKind.TIP]: "tip",
};

const revocationReasons: Record<
  PurchaseRevocationReason,
  PurchaseRevocationReasonValue
> = {
  [PurchaseRevocationReason.UNSPECIFIED]: "",
  [PurchaseRevocationReason.REFUND]: "refund",
  [PurchaseRevocationReason.DISPUTE]: "dispute",
  [PurchaseRevocationReason.STAFF]: "staff",
};

/** The generated `AdminPurchase` fields {@link mapPurchase} reads. */
type RawPurchase = Pick<
  AdminPurchase,
  | "coinName"
  | "coinPack"
  | "currency"
  | "episodePublicId"
  | "episodeTitle"
  | "expiresAt"
  | "id"
  | "inAppPurchaseStore"
  | "kind"
  | "listPrice"
  | "price"
  | "promotionCode"
  | "provider"
  | "purchasedAt"
  | "readerEmail"
  | "readerName"
  | "readerPublicId"
  | "refundable"
  | "refundRequestedAmount"
  | "refundedAmount"
  | "refundedAt"
  | "revocationReason"
  | "revokedAt"
  | "seriesBundle"
  | "seriesPublicId"
  | "seriesTitle"
  | "store"
  | "taxAmount"
  | "taxRateBps"
  | "test"
  | "volumePublicId"
  | "volumeTitle"
>;

const mapPurchasedItem = (item: RawPurchase): PurchasedItem => {
  if (item.coinPack) {
    return {
      bonusCoins: item.coinPack.bonusCoins,
      coinName: item.coinName,
      coins: item.coinPack.coins,
      kind: "coin_pack",
    };
  }

  if (item.seriesBundle) {
    return {
      episodeCount: item.seriesBundle.episodeCount,
      episodes: item.seriesBundle.episodes.map(({ publicId, title }) => ({
        publicId,
        title,
      })),
      kind: "series_bundle",
    };
  }

  if (item.volumePublicId) {
    return {
      kind: "volume",
      publicId: item.volumePublicId,
      title: item.volumeTitle,
    };
  }

  return {
    kind: "episode",
    publicId: item.episodePublicId,
    title: item.episodeTitle,
  };
};

const mapPurchase = (item: RawPurchase): PurchaseItem => ({
  currency: item.currency,
  expiresAt: item.expiresAt,
  id: item.id,
  item: mapPurchasedItem(item),
  // A server of the release before tips answers no kind, as it does for a
  // permanent copy.
  kind: purchaseKinds[item.kind] ?? "purchase",
  // A server of the release before promotion codes answers no list price,
  // which is the price the reader paid.
  listPrice: item.listPrice || item.price,
  price: item.price,
  promotionCode: item.promotionCode,
  provider: item.provider,
  purchasedAt: item.purchasedAt,
  readerEmail: item.readerEmail,
  readerName: item.readerName,
  readerPublicId: item.readerPublicId,
  refundRequestedAmount: item.refundRequestedAmount,
  refundable: item.refundable,
  refundedAmount: item.refundedAmount,
  refundedAt: item.refundedAt,
  revocationReason: revocationReasons[item.revocationReason] ?? "",
  revokedAt: item.revokedAt,
  seriesPublicId: item.seriesPublicId,
  seriesTitle: item.seriesTitle,
  store: inAppPurchaseStoreName(item),
  taxAmount: item.taxAmount ?? null,
  taxRateBps: item.taxRateBps ?? null,
  test: item.test,
});

/**
 * The tag the purchase list and every purchase read carry. A refund changes
 * the row in the list as well as the purchase it was made from, so one tag
 * reaches both.
 *
 * The tag reaches only what this console changes. A checkout on the
 * storefront and a payment provider's notification of a refund or a dispute
 * change purchases without it, so every read also declares
 * `OUTSIDE_CHANGE_CACHE_LIFE`: a browser asks again for a purchase once its
 * copy is a minute old.
 */
export const purchasesCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "purchases");

const listPurchasesForSession = async (
  tenantId: string,
  locale: Locale,
  options: ListPurchasesOptions,
  sessionId: string
): Promise<CachedRead<ListPurchasesResult>> => {
  "use cache: private";
  cacheTag(purchasesCacheTag(tenantId));
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      purchases: [],
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.purchases.listPurchases(
      {
        ...cursorPageRequest(options),
        episodeId: options.episodeId ?? "",
        purchasedFrom: options.purchasedFrom ?? "",
        purchasedTo: options.purchasedTo ?? "",
        readerEmail: options.readerEmail ?? "",
        seriesId: options.seriesId ?? "",
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      ...cursorPageTokens(response),
      ok: true,
      purchases: response.purchases.map(mapPurchase),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: rpcErrorMessage(error, t("admin.purchases.list_failed"), {
        locale,
      }),
      ok: false,
      purchases: [],
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One page of the tenant's purchases, newest first, in the server's keyset
 * order: sorting here would only sort the rows that share a page.
 */
export const listPurchases = async (
  tenantId: string,
  locale: Locale,
  options: ListPurchasesOptions = {}
): Promise<ListPurchasesResult> =>
  settleCachedRead(
    await listPurchasesForSession(
      tenantId,
      locale,
      options,
      await getAccessToken()
    )
  );

const listReaderPurchasesForSession = async (
  tenantId: string,
  locale: Locale,
  readerId: string,
  options: CursorPageOptions,
  sessionId: string
): Promise<CachedRead<ListPurchasesResult>> => {
  "use cache: private";
  cacheTag(purchasesCacheTag(tenantId));
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      purchases: [],
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.purchases.listReaderPurchases(
      {
        ...cursorPageRequest(options),
        readerId,
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return {
      ...cursorPageTokens(response),
      ok: true,
      purchases: response.purchases.map(mapPurchase),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: rpcErrorMessage(error, t("admin.purchases.list_failed"), {
        locale,
      }),
      ok: false,
      purchases: [],
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One page of one reader's purchases, newest first, in the server's keyset
 * order. The reader is named by their primary key (`ReaderDetail.id`), not by
 * the public ID the reader page's URL carries.
 */
export const listReaderPurchases = async (
  tenantId: string,
  locale: Locale,
  readerId: string,
  options: CursorPageOptions = {}
): Promise<ListPurchasesResult> =>
  settleCachedRead(
    await listReaderPurchasesForSession(
      tenantId,
      locale,
      readerId,
      options,
      await getAccessToken()
    )
  );

const getPurchaseForSession = async (
  tenantId: string,
  purchaseId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<GetPurchaseResult>> => {
  "use cache: private";
  cacheTag(purchasesCacheTag(tenantId));
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.purchases.getPurchase(
      { purchaseId, tenant: { tenantId } },
      withSessionHeaders(sessionId)
    );

    return {
      ok: true,
      purchase: response.purchase ? mapPurchase(response.purchase) : null,
    };
  } catch (error) {
    // A purchase another tenant holds, or one that never existed, is an
    // answer rather than a failure: the drawer says so.
    if (isMissingResourceRpcError(error)) {
      return { ok: true, purchase: null };
    }

    dropFailedCacheEntry();

    return {
      message: rpcErrorMessage(error, t("admin.purchases.detail_failed"), {
        locale,
      }),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/** One purchase of the tenant, for the detail drawer. */
export const getPurchase = async (
  tenantId: string,
  purchaseId: string,
  locale: Locale
): Promise<GetPurchaseResult> =>
  settleCachedRead(
    await getPurchaseForSession(
      tenantId,
      purchaseId,
      locale,
      await getAccessToken()
    )
  );

/**
 * Asks the provider the reader paid through for their money back, and closes
 * what they bought to them at once. `reason` is recorded on the audit log entry.
 */
export const refundPurchase = async (
  input: { purchaseId: string; reason: string; tenantId: string },
  locale: Locale
): Promise<RefundPurchaseResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.purchases.refundPurchase(
      {
        purchaseId: input.purchaseId,
        reason: input.reason,
        tenant: { tenantId: input.tenantId },
      },
      await stepUpCallOptions(sessionId)
    );

    if (!response.purchase) {
      return { message: t("admin.purchases.refund_failed"), ok: false };
    }

    return { ok: true, purchase: mapPurchase(response.purchase) };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("admin.purchases.refund_failed"), {
        locale,
        overrides: {
          precondition: t("admin.purchases.errors.refund_refused"),
        },
      }),
      ok: false,
    };
  }
};

/**
 * Asks the provider the reader paid through to give back `amount` of what they
 * paid, in the minor unit of the purchase's currency, and leaves what they
 * bought open to them. `reason` is recorded on the audit log entry.
 *
 * A server of the release before this console has no such RPC and answers
 * `unimplemented`, having refunded nothing; that is said as it is, rather than
 * refunding the whole payment in its place.
 */
export const refundPurchaseInPart = async (
  input: {
    amount: bigint;
    purchaseId: string;
    reason: string;
    tenantId: string;
  },
  locale: Locale
): Promise<RefundPurchaseResult> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.purchases.refundPurchaseInPart(
      {
        amount: input.amount,
        purchaseId: input.purchaseId,
        reason: input.reason,
        tenant: { tenantId: input.tenantId },
      },
      await stepUpCallOptions(sessionId)
    );

    if (!response.purchase) {
      return { message: t("admin.purchases.refund_failed"), ok: false };
    }

    return { ok: true, purchase: mapPurchase(response.purchase) };
  } catch (error) {
    rethrowReauthenticationRequiredRpcError(error);
    rethrowUnauthenticatedRpcError(error);

    if (rpcErrorCode(error) === Code.Unimplemented) {
      return {
        message: t("admin.purchases.errors.refund_in_part_unavailable"),
        ok: false,
      };
    }

    // What is left can shrink between reading the purchase and refunding it,
    // when the provider reports a refund made in its dashboard meanwhile.
    if (rpcErrorHasFieldViolation(error, "amount")) {
      return {
        message: t("admin.purchases.errors.amount_over_left"),
        ok: false,
      };
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: rpcErrorMessage(error, t("admin.purchases.refund_failed"), {
        locale,
        overrides: {
          precondition: t("admin.purchases.errors.refund_refused"),
        },
      }),
      ok: false,
    };
  }
};
