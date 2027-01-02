import { SubscriptionStatus } from "@publira/api-client/admin/types";
import type { ReaderSubscription } from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isRpcError,
  isUnauthenticatedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient, withSessionHeaders } from "./api-client";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import type { CursorPageOptions, CursorPageTokens } from "./cursor-page";
import {
  cursorPageRequest,
  cursorPageTokens,
  emptyCursorPageTokens,
} from "./cursor-page";
import { inAppPurchaseStoreName } from "./in-app-purchase-store";
import { getMessagesFor } from "./messages";
import { getAccessToken } from "./session";
import { subscriptionPlansCacheTag } from "./subscription-plan";

/**
 * Where a subscription stands, as whoever bills it last reported. `""` is a
 * status this build has no name for.
 */
export type ReaderSubscriptionStatusValue =
  | ""
  | "active"
  | "canceled"
  | "incomplete"
  | "incomplete_expired"
  | "past_due"
  | "paused"
  | "trialing"
  | "unpaid";

export interface ReaderSubscriptionItem {
  cancelAtPeriodEnd: boolean;
  /**
   * The end of the period paid for, or of the grace a past due subscription is
   * given to pay. Empty when none was reported.
   */
  currentPeriodEnd: string;
  /** Empty while it has not ended, and when its end was not recorded. */
  endedAt: string;
  id: string;
  /** The plan's primary key, which is not the ID its screen is addressed by. */
  planId: string;
  planName: string;
  /** The payment provider that bills it, or `""` for one a store bills. */
  provider: string;
  /** The ID the payment provider or the store knows the subscription by. */
  providerSubscriptionId: string;
  status: ReaderSubscriptionStatusValue;
  /** The store that bills it (`app_store`, `google_play`), or `""`. */
  store: string;
  test: boolean;
}

export type ListReaderSubscriptionsResult = CursorPageTokens & {
  message?: string;
  ok: boolean;
  /** The API rejected the session — the page raises the login redirect. */
  requiresSignIn?: boolean;
  subscriptions: ReaderSubscriptionItem[];
};

const statusValues: Partial<
  Record<SubscriptionStatus, ReaderSubscriptionStatusValue>
> = {
  [SubscriptionStatus.ACTIVE]: "active",
  [SubscriptionStatus.CANCELED]: "canceled",
  [SubscriptionStatus.INCOMPLETE]: "incomplete",
  [SubscriptionStatus.INCOMPLETE_EXPIRED]: "incomplete_expired",
  [SubscriptionStatus.PAST_DUE]: "past_due",
  [SubscriptionStatus.PAUSED]: "paused",
  [SubscriptionStatus.TRIALING]: "trialing",
  [SubscriptionStatus.UNPAID]: "unpaid",
};

/** The generated `ReaderSubscription` fields {@link mapSubscription} reads. */
type RawReaderSubscription = Pick<
  ReaderSubscription,
  | "cancelAtPeriodEnd"
  | "currentPeriodEnd"
  | "endedAt"
  | "id"
  | "inAppPurchaseStore"
  | "planId"
  | "planName"
  | "provider"
  | "providerSubscriptionId"
  | "status"
  | "test"
>;

const mapSubscription = (
  subscription: RawReaderSubscription
): ReaderSubscriptionItem => ({
  cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
  currentPeriodEnd: subscription.currentPeriodEnd,
  endedAt: subscription.endedAt,
  id: subscription.id,
  planId: subscription.planId,
  planName: subscription.planName,
  provider: subscription.provider,
  providerSubscriptionId: subscription.providerSubscriptionId,
  status: statusValues[subscription.status] ?? "",
  store: inAppPurchaseStoreName({
    inAppPurchaseStore: subscription.inAppPurchaseStore,
    store: "",
  }),
  test: subscription.test,
});

const listReaderSubscriptionsForSession = async (
  tenantId: string,
  locale: Locale,
  readerId: string,
  options: CursorPageOptions,
  sessionId: string
): Promise<CachedRead<ListReaderSubscriptionsResult>> => {
  "use cache: private";
  // Each subscription carries its plan's name, which is the one part of it
  // this console changes.
  cacheTag(subscriptionPlansCacheTag(tenantId));
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
      subscriptions: [],
    };
  }

  try {
    const response = await apiClient.users.listReaderSubscriptions(
      { ...cursorPageRequest(options), readerId, tenant: { tenantId } },
      withSessionHeaders(sessionId)
    );

    return {
      ...cursorPageTokens(response),
      ok: true,
      subscriptions: response.subscriptions.map(mapSubscription),
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: rpcErrorMessage(error, t("admin.readers.subscriptions_failed"), {
        locale,
      }),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      subscriptions: [],
      // The previous release's server has no such RPC, and an install may run
      // it beside this console while it upgrades.
      unexpected:
        !isRpcError(error, Code.Unimplemented) &&
        rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * One page of the subscriptions a reader holds or has held, newest first. The
 * reader is named by their primary key (`ReaderDetail.id`), not by the public
 * ID the reader page's URL carries.
 */
export const listReaderSubscriptions = async (
  tenantId: string,
  locale: Locale,
  readerId: string,
  options: CursorPageOptions = {}
): Promise<ListReaderSubscriptionsResult> =>
  settleCachedRead(
    await listReaderSubscriptionsForSession(
      tenantId,
      locale,
      readerId,
      options,
      await getAccessToken()
    )
  );
