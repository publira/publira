/**
 * What becomes of a subscription after its checkout, which Stripe brings about
 * over the periods that follow and a spec cannot wait for, so a spec asks for
 * it with `POST /subscription-changes`. Each change is made to the
 * subscription and its invoices, and delivers the events Stripe sends for it.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

import { answerJSON, readBody } from "@publira/emulator-shared/stand-in";

import {
  answerError,
  isLiveKey,
  nowSeconds,
  randomId,
  secretKeyOf,
} from "./api.ts";
import { billNextPeriod, invoiceObject, openInvoiceOf } from "./invoices.ts";
import { paymentIntents } from "./payment-intents.ts";
import { subscriptionObject, subscriptions } from "./subscriptions.ts";
import type { Subscription } from "./subscriptions.ts";
import { deliverEvent } from "./webhooks.ts";

/**
 * What a spec asks to become of a subscription, which Stripe would bring
 * about over the periods that follow:
 *
 * - `renew`: Stripe moves the subscription on to its next period and is paid
 *   the invoice for it.
 * - `fail_payment`: Stripe fails to collect the invoice of the next period,
 *   which it raises and moves the subscription on to first unless one is
 *   already open, and leaves the subscription past due, trying again in three
 *   days.
 * - `fail_last_payment`: the same, but the attempt is the last one, after
 *   which Stripe cancels the subscription, as the retry settings Stripe
 *   recommends have it do.
 * - `cancel_at_period_end`: the reader cancels in the customer portal, which
 *   leaves the subscription to end when its period does.
 * - `end`: the subscription ends now. Stripe ends one set to cancel when its
 *   period runs out, which a spec cannot wait for, so the period runs out now.
 */
type SubscriptionChange =
  | "cancel_at_period_end"
  | "end"
  | "fail_last_payment"
  | "fail_payment"
  | "renew";

const subscriptionChanges: readonly SubscriptionChange[] = [
  "cancel_at_period_end",
  "end",
  "fail_last_payment",
  "fail_payment",
  "renew",
];

const subscriptionChangeSet: ReadonlySet<unknown> = new Set(
  subscriptionChanges
);

/** The body of `POST /subscription-changes`, as `e2e/src/stripe.ts` sends it. */
interface SubscriptionChangeRequest {
  change: SubscriptionChange;
  id: string;
}

const isSubscriptionChangeRequest = (
  body: unknown
): body is SubscriptionChangeRequest =>
  typeof body === "object" &&
  body !== null &&
  "id" in body &&
  typeof body.id === "string" &&
  body.id !== "" &&
  "change" in body &&
  subscriptionChangeSet.has(body.change);

/** An event Stripe sends about a change: its type and what it is about. */
type ChangeEvent = [
  type: string,
  object: ReturnType<typeof invoiceObject | typeof subscriptionObject>,
];

/** End the subscription now, as Stripe ends one canceled or run out. */
const endSubscription = (subscription: Subscription): void => {
  const now = nowSeconds();

  subscription.status = "canceled";
  subscription.canceledAt ||= now;
  subscription.endedAt = now;
  subscription.currentPeriodEnd = Math.min(subscription.currentPeriodEnd, now);
};

/**
 * Bring `change` about on the subscription and answer the events Stripe sends
 * for it, in the order it sends them.
 */
const applyChange = (
  subscription: Subscription,
  change: SubscriptionChange
): ChangeEvent[] => {
  switch (change) {
    case "renew": {
      const invoice = billNextPeriod(subscription);
      const now = nowSeconds();

      invoice.status = "paid";
      invoice.paidAt = now;
      invoice.paymentIntent = randomId("pi_test_");
      paymentIntents.set(
        `${subscription.secretKey}\n${invoice.paymentIntent}`,
        {
          amount: invoice.amount,
          created: now,
          currency: invoice.currency,
          id: invoice.paymentIntent,
          livemode: isLiveKey(subscription.secretKey),
          refunded: 0,
        }
      );
      subscription.status = "active";

      return [
        ["customer.subscription.updated", subscriptionObject(subscription)],
        ["invoice.paid", invoiceObject(invoice)],
      ];
    }

    case "fail_payment": {
      const invoice = openInvoiceOf(subscription);
      const behind = subscription.status !== "past_due";

      invoice.nextPaymentAttempt = nowSeconds() + 3 * 24 * 60 * 60;
      subscription.status = "past_due";

      const events: ChangeEvent[] = [
        ["invoice.payment_failed", invoiceObject(invoice)],
      ];

      // A retry of an invoice already past due leaves the subscription as it
      // was, which Stripe sends no update for.
      if (behind) {
        events.push([
          "customer.subscription.updated",
          subscriptionObject(subscription),
        ]);
      }

      return events;
    }

    case "fail_last_payment": {
      const invoice = openInvoiceOf(subscription);

      invoice.nextPaymentAttempt = 0;
      endSubscription(subscription);

      return [
        ["invoice.payment_failed", invoiceObject(invoice)],
        ["customer.subscription.deleted", subscriptionObject(subscription)],
      ];
    }

    case "cancel_at_period_end": {
      subscription.cancelAtPeriodEnd = true;
      subscription.canceledAt = nowSeconds();

      return [
        ["customer.subscription.updated", subscriptionObject(subscription)],
      ];
    }

    // `end`, the one change left.
    default: {
      endSubscription(subscription);

      return [
        ["customer.subscription.deleted", subscriptionObject(subscription)],
      ];
    }
  }
};

/**
 * Bring about what a spec asks of the subscription `id` names, and deliver the
 * events Stripe sends for it to the secret key's endpoints, one after another.
 * A subscription that has ended changes no more. An endpoint that refuses an
 * event is answered as a 502 with what it said, so a spec fails on the
 * delivery rather than on a change that never shows.
 */
export const changeSubscription = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body: unknown = JSON.parse(await readBody(request));
  const secretKey = secretKeyOf(request);

  if (!isSubscriptionChangeRequest(body)) {
    answerError(
      response,
      400,
      `A subscription change needs a subscription id and one of ${subscriptionChanges.join(", ")}.`
    );

    return;
  }

  const subscription = subscriptions.get(`${secretKey}\n${body.id}`);

  if (!subscription) {
    answerError(
      response,
      404,
      `No such subscription: '${body.id}'`,
      "resource_missing"
    );

    return;
  }

  if (subscription.status === "canceled") {
    answerError(response, 400, `The subscription '${body.id}' has ended.`);

    return;
  }

  let delivered = 0;

  for (const [type, object] of applyChange(subscription, body.change)) {
    // oxlint-disable-next-line no-await-in-loop -- the server takes them in the order Stripe sends them
    const deliveries = await deliverEvent(secretKey, type, object);

    const refused = deliveries.find(
      ({ status }) => status < 200 || status >= 300
    );

    if (refused) {
      answerError(
        response,
        502,
        `${refused.url} answered ${type} with ${refused.status}: ${refused.body}`
      );

      return;
    }

    delivered += deliveries.length;
  }

  answerJSON(response, 200, { delivered });
};
