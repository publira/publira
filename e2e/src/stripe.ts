import { STRIPE_BASE_URL } from "./urls";

/** The part of a webhook endpoint the stand-in answers that a scenario reads. */
interface StripeWebhookEndpoint {
  secret: string;
}

/** The part of a Price the stand-in answers that a scenario reads. */
interface StripePrice {
  id: string;
}

/**
 * Register `url` with the Stripe stand-in as the webhook endpoint of the
 * account `secretKey` names, for every event, and answer the signing secret
 * the stand-in signs its events to it with, which the tenant stores beside the
 * key as an operator stores the one Stripe's dashboard shows. It replaces an
 * endpoint the account registered for the same URL before.
 *
 * Every event delivered to it is rendered in `apiVersion`, as an endpoint
 * created in Stripe's dashboard keeps the version chosen then. Left out, the
 * endpoint is on the stand-in's default, a version of an earlier release
 * train than the one stripe-go pins.
 */
export const registerStripeWebhook = async (
  secretKey: string,
  url: string,
  { apiVersion }: { apiVersion?: string } = {}
): Promise<string> => {
  const body = new URLSearchParams({ "enabled_events[]": "*", url });

  if (apiVersion) {
    body.set("api_version", apiVersion);
  }

  const response = await fetch(`${STRIPE_BASE_URL}/v1/webhook_endpoints`, {
    body,
    headers: { authorization: `Bearer ${secretKey}` },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(
      `the Stripe stand-in refused the webhook endpoint: ${response.status}`
    );
  }

  // SAFETY: the webhook endpoint e2e/scripts/stripe.ts answers
  // `POST /v1/webhook_endpoints` with.
  const { secret } = (await response.json()) as StripeWebhookEndpoint;

  return secret;
};

/**
 * Make `id` a payment intent the account `secretKey` names was paid `amount`
 * on in `currency`, with nothing refunded of it, so that a refund the console
 * asks for the purchase a scenario seeded with that payment ID is made.
 *
 * `created`, an RFC 3339 instant and now when left out, dates the payment's
 * balance transaction, which a reconciliation of a period reads. `livemode`
 * stands the payment for a live one, as the purchase a scenario seeded is,
 * which a reconciliation matches only with live purchases.
 */
export const registerStripePaymentIntent = async (
  secretKey: string,
  payment: {
    amount: number;
    created?: string;
    currency: string;
    id: string;
    livemode?: boolean;
  }
): Promise<void> => {
  const response = await fetch(`${STRIPE_BASE_URL}/payment-intents`, {
    body: JSON.stringify(payment),
    headers: { authorization: `Bearer ${secretKey}` },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(
      `the Stripe stand-in refused the payment intent: ${response.status}`
    );
  }
};

/**
 * Have the stand-in report what has been refunded so far of the payment intent
 * `paymentIntentId` on the account `secretKey` names, as Stripe reports a
 * refund it accepted once it has settled it: `charge.refunded`, delivered to
 * every webhook endpoint the account registered. It fails when an endpoint
 * refuses the event.
 */
export const reportStripeRefunds = async (
  secretKey: string,
  paymentIntentId: string
): Promise<void> => {
  const response = await fetch(`${STRIPE_BASE_URL}/refund-events`, {
    body: JSON.stringify({ id: paymentIntentId }),
    headers: { authorization: `Bearer ${secretKey}` },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(
      `the Stripe stand-in could not report the refunds: ${response.status} ${await response.text()}`
    );
  }
};

/**
 * Make a recurring Price on the account `secretKey` names, billed `amount` in
 * `currency` every `intervalCount` `interval`s, and answer its id, which a
 * subscription plan is saved with as an operator copies it from Stripe's
 * dashboard. `name` names the product it is a Price of, which heads the
 * checkout page of a plan billed at it.
 */
export const createStripePrice = async (
  secretKey: string,
  price: {
    amount: number;
    currency: string;
    interval: "day" | "month" | "week" | "year";
    intervalCount?: number;
    name?: string;
  }
): Promise<string> => {
  const body = new URLSearchParams({
    currency: price.currency,
    "recurring[interval]": price.interval,
    "recurring[interval_count]": String(price.intervalCount ?? 1),
    unit_amount: String(price.amount),
  });

  if (price.name) {
    body.set("product_data[name]", price.name);
  }

  const response = await fetch(`${STRIPE_BASE_URL}/v1/prices`, {
    body,
    headers: { authorization: `Bearer ${secretKey}` },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(
      `the Stripe stand-in refused the price: ${response.status}`
    );
  }

  // SAFETY: the Price e2e/scripts/stripe.ts answers `POST /v1/prices` with.
  const { id } = (await response.json()) as StripePrice;

  return id;
};

/**
 * What {@link changeStripeSubscription} asks to become of a subscription. The
 * Stripe stand-in, `e2e/scripts/stripe.ts`, says what Stripe does for each.
 */
export type StripeSubscriptionChange =
  | "cancel_at_period_end"
  | "end"
  | "fail_last_payment"
  | "fail_payment"
  | "renew";

/**
 * Have the stand-in bring `change` about on the subscription
 * `subscriptionId` names on the account `secretKey` names, as Stripe would
 * over the periods that follow its checkout, and deliver the events Stripe
 * sends for it to every webhook endpoint the account registered. It fails when
 * an endpoint refuses one of them.
 */
export const changeStripeSubscription = async (
  secretKey: string,
  subscriptionId: string,
  change: StripeSubscriptionChange
): Promise<void> => {
  const response = await fetch(`${STRIPE_BASE_URL}/subscription-changes`, {
    body: JSON.stringify({ change, id: subscriptionId }),
    headers: { authorization: `Bearer ${secretKey}` },
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(
      `the Stripe stand-in could not ${change} the subscription: ${response.status} ${await response.text()}`
    );
  }
};
