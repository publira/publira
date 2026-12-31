import type { IncomingMessage, ServerResponse } from "node:http";

import { answerJSON } from "@publira/emulator-shared/stand-in";

import {
  answerError,
  isLiveKey,
  nowSeconds,
  randomId,
  secretKeyOf,
} from "./api.ts";
import { periodAfter, prices } from "./prices.ts";

/** A subscription a paid subscription checkout started. */
export interface Subscription {
  /** Unix seconds; when it was set to cancel, or 0 while it is not. */
  canceledAt: number;
  /** Whether it ends when its current period does rather than renewing. */
  cancelAtPeriodEnd: boolean;
  customer: string;
  /** Unix seconds; the end of the period Stripe moved it on to last. */
  currentPeriodEnd: number;
  /** Unix seconds; when it ended, or 0 while it has not. */
  endedAt: number;
  id: string;
  metadata: Record<string, string>;
  price: string;
  secretKey: string;
  status: "active" | "canceled" | "past_due";
}

/** The subscriptions each secret key's checkouts started, by secret key and id. */
export const subscriptions = new Map<string, Subscription>();

/** Start an active subscription, billed for its first period, and answer its id. */
export const startSubscription = ({
  customer,
  metadata,
  price,
  secretKey,
}: Pick<
  Subscription,
  "customer" | "metadata" | "price" | "secretKey"
>): string => {
  const id = randomId("sub_test_");

  subscriptions.set(`${secretKey}\n${id}`, {
    customer,
    id,
    metadata,
    price,
    secretKey,
    canceledAt: 0,
    cancelAtPeriodEnd: false,
    currentPeriodEnd: periodAfter(
      nowSeconds(),
      prices.get(`${secretKey}\n${price}`)
    ),
    endedAt: 0,
    status: "active",
  });

  return id;
};

/** A subscription in the shape Stripe answers it, on its one Price. */
export const subscriptionObject = (subscription: Subscription) => ({
  cancel_at: subscription.cancelAtPeriodEnd
    ? subscription.currentPeriodEnd
    : null,
  cancel_at_period_end: subscription.cancelAtPeriodEnd,
  canceled_at: subscription.canceledAt || null,
  customer: subscription.customer,
  ended_at: subscription.endedAt || null,
  id: subscription.id,
  items: {
    data: [
      {
        current_period_end: subscription.currentPeriodEnd,
        id: `si_${subscription.id}`,
        object: "subscription_item",
        price: { id: subscription.price, object: "price" },
      },
    ],
    object: "list",
  },
  livemode: isLiveKey(subscription.secretKey),
  metadata: subscription.metadata,
  object: "subscription",
  status: subscription.status,
});

export const getSubscription = (
  id: string,
  request: IncomingMessage,
  response: ServerResponse
): void => {
  const subscription = subscriptions.get(`${secretKeyOf(request)}\n${id}`);

  if (!subscription) {
    answerError(
      response,
      404,
      `No such subscription: '${id}'`,
      "resource_missing"
    );

    return;
  }

  answerJSON(response, 200, subscriptionObject(subscription));
};
