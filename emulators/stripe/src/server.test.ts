import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import path from "node:path";
import { describe, it } from "node:test";

import {
  callJSON,
  callText,
  startEmulator,
  startStorefront,
} from "@publira/emulators-shared/testing";
import type { Answer, JSONObject } from "@publira/emulators-shared/testing";

const origin = await startEmulator(
  path.join(import.meta.dirname, "server.ts"),
  "PUBLIRA_E2E_STRIPE_PORT"
);

const storefront = await startStorefront();

const under = (secretKey: string) => ({ authorization: `Bearer ${secretKey}` });

/** What Stripe answers a refused call with. */
interface Refusal {
  error?: { code?: string; message: string; type: string };
}

/** Call the API as the account `secretKey`, with `form` when it is a POST. */
const call = <Body>(
  secretKey: string,
  pathname: string,
  form?: Record<string, string>,
  headers: Record<string, string> = {}
): Promise<Answer<Body & Refusal>> =>
  callJSON<Body & Refusal>(`${origin}${pathname}`, {
    headers: { ...under(secretKey), ...headers },
    ...(form && { form }),
  });

/** Make one of the stand-in's own calls, whose bodies are JSON. */
const ask = <Body>(
  secretKey: string,
  pathname: string,
  json: JSONObject
): Promise<Answer<Body & Refusal>> =>
  callJSON<Body & Refusal>(`${origin}${pathname}`, {
    json,
    headers: under(secretKey),
  });

interface WebhookEndpoint {
  api_version: string;
  secret: string;
}

const registerWebhook = async (
  secretKey: string,
  form: Record<string, string> = {}
): Promise<WebhookEndpoint> => {
  const { body } = await call<WebhookEndpoint>(
    secretKey,
    "/v1/webhook_endpoints",
    { "enabled_events[0]": "*", url: storefront.url, ...form }
  );

  return body;
};

interface Session {
  amount_subtotal: number;
  amount_total: number;
  id: string;
  livemode: boolean;
  payment_intent: string | null;
  payment_status: string;
  status: string;
  subscription: string | null;
  url: string | null;
}

const lineItem = (index: number, name: string, amount: number) => ({
  [`line_items[${index}][price_data][currency]`]: "jpy",
  [`line_items[${index}][price_data][product_data][name]`]: name,
  [`line_items[${index}][price_data][unit_amount]`]: String(amount),
});

const CHECKOUT = {
  ...lineItem(0, "Episode 1", 300),
  cancel_url: "http://tenant.localhost/canceled",
  "metadata[purchase_id]": "purchase",
  mode: "payment",
  success_url: "http://tenant.localhost/paid?session={CHECKOUT_SESSION_ID}",
};

const createSession = async (
  secretKey: string,
  form: Record<string, string> = CHECKOUT
): Promise<Session & { url: string }> => {
  const { body, status } = await call<Session>(
    secretKey,
    "/v1/checkout/sessions",
    form
  );

  assert.equal(status, 200);
  assert.ok(body.url);

  return { ...body, url: body.url };
};

const pay = (session: { url: string }) =>
  callText(session.url, { method: "POST" });

const getSession = async (secretKey: string, id: string): Promise<Session> => {
  const { body } = await call<Session>(
    secretKey,
    `/v1/checkout/sessions/${id}`
  );

  return body;
};

/** The event of a delivery, once its signature verified under `secret`. */
const eventOf = (
  delivery: (typeof storefront.notifications)[number] | undefined,
  secret: string
) => {
  assert.ok(delivery);

  const { signature = "", timestamp = "" } =
    /^t=(?<timestamp>\d+),v1=(?<signature>[0-9a-f]+)$/u.exec(
      String(delivery.headers["stripe-signature"])
    )?.groups ?? {};

  assert.equal(
    signature,
    createHmac("sha256", secret)
      .update(`${timestamp}.${delivery.body}`)
      .digest("hex")
  );

  return JSON.parse(delivery.body);
};

describe("the API", () => {
  it("refuses a call without a secret key", async () => {
    const { status } = await callText(`${origin}/v1/prices/price_test`);

    assert.equal(status, 401);
  });

  it("keeps each secret key's objects from another", async () => {
    const session = await createSession("sk_test_owner");

    const { body, status } = await call(
      "sk_test_stranger",
      `/v1/checkout/sessions/${session.id}`
    );

    assert.equal(status, 404);
    assert.equal(body.error?.code, "resource_missing");
  });
});

describe("a checkout", () => {
  it("charges the line items less the coupon", async () => {
    const { body: coupon } = await call<{ id: string }>(
      "sk_test_coupon",
      "/v1/coupons",
      { amount_off: "150", currency: "jpy" }
    );

    const session = await createSession("sk_test_coupon", {
      ...CHECKOUT,
      ...lineItem(1, "Tip <3", 500),
      "discounts[0][coupon]": coupon.id,
    });

    assert.equal(session.amount_subtotal, 800);
    assert.equal(session.amount_total, 650);

    const { body } = await callText(session.url);

    assert.match(body, /<li>Tip &lt;3 ¥500<\/li>/u);
    assert.match(body, /<p>Discount -¥150<\/p>/u);
    assert.match(body, /<p>¥650<\/p>/u);
  });

  it("refuses a coupon the account does not hold and a sale of nothing", async () => {
    const unknown = await call("sk_test_refusals", "/v1/checkout/sessions", {
      ...CHECKOUT,
      "discounts[0][coupon]": "coupon_unknown",
    });

    assert.equal(unknown.status, 400);

    const nothing = await call("sk_test_refusals", "/v1/checkout/sessions", {
      success_url: CHECKOUT.success_url,
    });

    assert.equal(nothing.status, 400);
  });

  it("answers a repeated idempotency key with what it first answered", async () => {
    const create = [
      "sk_test_replay",
      "/v1/checkout/sessions",
      CHECKOUT,
      { "idempotency-key": "checkout" },
    ] as const;

    const { body: first } = await call<Session>(...create);

    assert.ok(first.url);
    await pay({ url: first.url });

    const { body: again } = await call<Session>(...create);

    assert.deepEqual(again, first);
  });

  it("signs the payment's event for the endpoint, and returns the reader", async () => {
    const { secret } = await registerWebhook("sk_test_pay");
    const session = await createSession("sk_test_pay");
    const paid = await pay(session);

    assert.equal(paid.status, 303);
    assert.equal(
      paid.headers.get("location"),
      `http://tenant.localhost/paid?session=${session.id}`
    );

    const event = eventOf(storefront.notifications.at(-1), secret);

    assert.equal(event.type, "checkout.session.completed");
    assert.equal(event.livemode, false);
    assert.equal(event.data.object.id, session.id);
    assert.equal(event.data.object.payment_status, "paid");
    assert.deepEqual(event.data.object.metadata, { purchase_id: "purchase" });
    assert.deepEqual(await getSession("sk_test_pay", session.id), {
      ...event.data.object,
    });

    const { status } = await callText(session.url);

    assert.equal(status, 410);
  });

  it("renders an event in the API version of the endpoint it is delivered to", async () => {
    const pinned = await registerWebhook("sk_test_versions", {
      api_version: "2026-01-28.clover",
      url: `${storefront.url}/pinned`,
    });

    const defaulted = await registerWebhook("sk_test_versions", {
      url: `${storefront.url}/default`,
    });

    assert.equal(defaulted.api_version, "2025-03-31.basil");

    await pay(await createSession("sk_test_versions"));

    const versionAt = (pathname: string, secret: string) =>
      eventOf(
        storefront.notifications.findLast(({ path: to }) => to === pathname),
        secret
      ).api_version;

    assert.equal(
      versionAt("/webhooks/pinned", pinned.secret),
      "2026-01-28.clover"
    );
    assert.equal(
      versionAt("/webhooks/default", defaulted.secret),
      "2025-03-31.basil"
    );
  });

  it("delivers no event an endpoint did not ask for", async () => {
    await registerWebhook("sk_test_unsubscribed", {
      "enabled_events[0]": "charge.refunded",
    });

    const before = storefront.notifications.length;

    const { status } = await pay(await createSession("sk_test_unsubscribed"));

    assert.equal(status, 303);
    assert.equal(storefront.notifications.length, before);
  });

  it("stays open when the storefront refuses the event, and says why", async () => {
    await registerWebhook("sk_test_refused");

    const session = await createSession("sk_test_refused");

    storefront.answers.push({ body: "no <such> tenant", status: 404 });

    const refused = await pay(session);

    assert.equal(refused.status, 502);
    assert.match(
      refused.body,
      /answered 404\.<\/p>\n<pre>no &lt;such&gt; tenant<\/pre>/u
    );

    const { status } = await getSession("sk_test_refused", session.id);

    assert.equal(status, "open");
  });

  it("expires while it is open, and only then", async () => {
    const session = await createSession("sk_test_expire");

    const expire = () =>
      call<Session>(
        "sk_test_expire",
        `/v1/checkout/sessions/${session.id}/expire`,
        {}
      );

    const { body } = await expire();

    assert.equal(body.status, "expired");
    assert.equal(body.url, null);

    const again = await expire();
    const paid = await pay(session);

    assert.equal(again.status, 400);
    assert.equal(paid.status, 410);
  });
});

interface Refund {
  amount: number;
  id: string;
  metadata: Record<string, string>;
}

const registerPayment = (secretKey: string, id: string) =>
  ask(secretKey, "/payment-intents", {
    id,
    amount: 300,
    created: "2026-04-01T00:00:00Z",
    currency: "JPY",
  });

const refund = (
  secretKey: string,
  form: Record<string, string>,
  headers?: Record<string, string>
) => call<Refund>(secretKey, "/v1/refunds", form, headers);

const reportRefund = (secretKey: string, id: string) =>
  ask<{ delivered: number }>(secretKey, "/refund-events", { id });

/** The amounts charged from the Unix time `from` until `to`. */
const chargesBetween = async (
  secretKey: string,
  from: number,
  to: number
): Promise<number[]> => {
  const { body } = await call<{ data: { amount: number }[] }>(
    secretKey,
    `/v1/balance_transactions?type=charge&created[gte]=${from}&created[lt]=${to}`
  );

  return body.data.map(({ amount }) => amount);
};

describe("a refund", () => {
  it("takes an amount, then what is left, and nothing after it", async () => {
    await registerPayment("sk_test_refund", "pi_a");

    const part = await refund("sk_test_refund", {
      amount: "100",
      "metadata[refund_id]": "first",
      payment_intent: "pi_a",
    });

    assert.equal(part.body.amount, 100);
    assert.deepEqual(part.body.metadata, { refund_id: "first" });

    const excess = await refund("sk_test_refund", {
      amount: "201",
      payment_intent: "pi_a",
    });

    assert.equal(excess.status, 400);
    assert.equal(excess.body.error?.code, "amount_too_large");

    const rest = await refund("sk_test_refund", { payment_intent: "pi_a" });

    assert.equal(rest.body.amount, 200);

    const spent = await refund("sk_test_refund", { payment_intent: "pi_a" });

    assert.equal(spent.status, 400);
    assert.equal(spent.body.error?.code, "charge_already_refunded");

    const { body: list } = await call<{ data: Refund[] }>(
      "sk_test_refund",
      "/v1/refunds?payment_intent=pi_a"
    );

    assert.deepEqual(
      list.data.map(({ id }) => id),
      [rest.body.id, part.body.id]
    );
  });

  it("is made once under an idempotency key, which another payment may not reuse", async () => {
    await registerPayment("sk_test_key", "pi_a");
    await registerPayment("sk_test_key", "pi_b");

    const headers = { "idempotency-key": "refund" };
    const form = { amount: "100", payment_intent: "pi_a" };
    const first = await refund("sk_test_key", form, headers);
    const again = await refund("sk_test_key", form, headers);

    assert.deepEqual(again.body, first.body);

    const { body: intent } = await call<{
      latest_charge: { amount_refunded: number };
    }>("sk_test_key", "/v1/payment_intents/pi_a");

    assert.equal(intent.latest_charge.amount_refunded, 100);

    const other = await refund(
      "sk_test_key",
      { payment_intent: "pi_b" },
      headers
    );

    assert.equal(other.status, 400);
    assert.equal(other.body.error?.type, "idempotency_error");
  });

  it("is reported only when it is asked for", async () => {
    const { secret } = await registerWebhook("sk_test_report");

    await registerPayment("sk_test_report", "pi_a");

    const early = await reportRefund("sk_test_report", "pi_a");

    assert.equal(early.status, 404);

    await refund("sk_test_report", { payment_intent: "pi_a" });

    const { body } = await reportRefund("sk_test_report", "pi_a");

    assert.equal(body.delivered, 1);

    const event = eventOf(storefront.notifications.at(-1), secret);

    assert.equal(event.type, "charge.refunded");
    assert.equal(event.data.object.payment_intent, "pi_a");
    assert.equal(event.data.object.amount_refunded, 300);
    assert.equal(event.data.object.refunded, true);
  });

  it("leaves the charge of its payment among the period's transactions", async () => {
    await registerPayment("sk_test_balance", "pi_a");

    const start = Temporal.Instant.from("2026-04-01T00:00:00Z");
    const seconds = start.epochMilliseconds / 1000;

    assert.deepEqual(
      await chargesBetween("sk_test_balance", seconds, seconds + 1),
      [300]
    );
    assert.deepEqual(
      await chargesBetween("sk_test_balance", seconds - 1, seconds),
      []
    );
  });
});

interface Subscription {
  cancel_at_period_end: boolean;
  id: string;
  items: { data: { current_period_end: number }[] };
  metadata: Record<string, string>;
  status: string;
}

interface Invoice {
  amount_due: number;
  amount_paid: number;
  id: string;
  next_payment_attempt: number | null;
  status: string;
}

/** Subscribe under `secretKey` to a Price of 980 yen a month. */
const subscribe = async (secretKey: string) => {
  const { secret } = await registerWebhook(secretKey);

  const { body: price } = await call<{ id: string }>(secretKey, "/v1/prices", {
    currency: "jpy",
    "product_data[name]": "Monthly pass",
    "recurring[interval]": "month",
    unit_amount: "980",
  });

  const session = await createSession(secretKey, {
    cancel_url: CHECKOUT.cancel_url,
    "line_items[0][price]": price.id,
    mode: "subscription",
    "subscription_data[metadata][plan_id]": "plan",
    success_url: CHECKOUT.success_url,
  });

  assert.equal(session.amount_total, 980);

  const paid = await pay(session);

  assert.equal(paid.status, 303);

  const { subscription } = await getSession(secretKey, session.id);

  assert.ok(subscription);

  return { id: subscription, secret };
};

const readSubscription = async (
  secretKey: string,
  id: string
): Promise<Subscription> => {
  const { body } = await call<Subscription>(
    secretKey,
    `/v1/subscriptions/${id}`
  );

  return body;
};

const changeSubscription = (secretKey: string, id: string, to: string) =>
  ask<{ delivered: number }>(secretKey, "/subscription-changes", {
    id,
    change: to,
  });

const invoicesOf = async (
  secretKey: string,
  id: string
): Promise<Invoice[]> => {
  const { body } = await call<{ data: Invoice[] }>(
    secretKey,
    `/v1/invoices?subscription=${id}`
  );

  return body.data;
};

/** The types of the last `count` events, each signed for the endpoint. */
const lastEvents = (count: number, secret: string) =>
  storefront.notifications
    .slice(-count)
    .map((delivery) => eventOf(delivery, secret).type);

describe("a subscription", () => {
  it("starts active on the Price its checkout named", async () => {
    const { id } = await subscribe("sk_test_start");
    const subscription = await readSubscription("sk_test_start", id);

    assert.equal(subscription.status, "active");
    assert.deepEqual(subscription.metadata, { plan_id: "plan" });
  });

  it("is refused for a Price the account does not hold", async () => {
    const { body, status } = await call(
      "sk_test_no_price",
      "/v1/checkout/sessions",
      { ...CHECKOUT, "line_items[0][price]": "price_x", mode: "subscription" }
    );

    assert.equal(status, 400);
    assert.equal(body.error?.code, "resource_missing");
  });

  it("renews into its next period with an invoice paid through a payment", async () => {
    const { id, secret } = await subscribe("sk_test_renew");
    const before = await readSubscription("sk_test_renew", id);

    const { body: change } = await changeSubscription(
      "sk_test_renew",
      id,
      "renew"
    );

    assert.equal(change.delivered, 2);
    assert.deepEqual(lastEvents(2, secret), [
      "customer.subscription.updated",
      "invoice.paid",
    ]);

    const renewed = await readSubscription("sk_test_renew", id);

    assert.ok(
      (renewed.items.data[0]?.current_period_end ?? 0) >
        (before.items.data[0]?.current_period_end ?? 0)
    );

    const [invoice] = await invoicesOf("sk_test_renew", id);

    assert.equal(invoice?.status, "paid");
    assert.equal(invoice?.amount_paid, 980);

    const { body: payments } = await call<{
      data: { payment: { payment_intent: string } }[];
    }>("sk_test_renew", `/v1/invoice_payments?invoice=${invoice?.id}`);

    const { body: intent } = await call<{ amount: number }>(
      "sk_test_renew",
      `/v1/payment_intents/${payments.data[0]?.payment.payment_intent}`
    );

    assert.equal(intent.amount, 980);
  });

  it("falls past due on one open invoice however often it is retried", async () => {
    const { id, secret } = await subscribe("sk_test_past_due");

    await changeSubscription("sk_test_past_due", id, "fail_payment");

    assert.deepEqual(lastEvents(2, secret), [
      "invoice.payment_failed",
      "customer.subscription.updated",
    ]);

    // Stripe sends no update for a subscription the retry left as it was.
    const retried = await changeSubscription(
      "sk_test_past_due",
      id,
      "fail_payment"
    );

    assert.equal(retried.body.delivered, 1);

    const { status } = await readSubscription("sk_test_past_due", id);

    assert.equal(status, "past_due");

    const invoices = await invoicesOf("sk_test_past_due", id);

    assert.equal(invoices.length, 1);
    assert.equal(invoices[0]?.status, "open");
    assert.ok(invoices[0]?.next_payment_attempt);
  });

  it("is canceled after the last attempt, and changes no more", async () => {
    const { id, secret } = await subscribe("sk_test_last");

    await changeSubscription("sk_test_last", id, "fail_last_payment");

    assert.deepEqual(lastEvents(2, secret), [
      "invoice.payment_failed",
      "customer.subscription.deleted",
    ]);

    const canceled = await readSubscription("sk_test_last", id);
    const renewed = await changeSubscription("sk_test_last", id, "renew");

    assert.equal(canceled.status, "canceled");
    assert.equal(renewed.status, 400);
  });

  it("stays active until the period it was canceled for ends", async () => {
    const { id, secret } = await subscribe("sk_test_cancel");

    await changeSubscription("sk_test_cancel", id, "cancel_at_period_end");

    const canceled = await readSubscription("sk_test_cancel", id);

    assert.equal(canceled.status, "active");
    assert.equal(canceled.cancel_at_period_end, true);

    await changeSubscription("sk_test_cancel", id, "end");

    assert.deepEqual(lastEvents(1, secret), ["customer.subscription.deleted"]);

    const ended = await readSubscription("sk_test_cancel", id);

    assert.equal(ended.status, "canceled");
  });

  it("answers 502 when the storefront refuses a change's event", async () => {
    const { id } = await subscribe("sk_test_change_refused");

    storefront.answers.push({ body: "down", status: 503 });

    const { body, status } = await changeSubscription(
      "sk_test_change_refused",
      id,
      "renew"
    );

    assert.equal(status, 502);
    assert.match(
      body.error?.message ?? "",
      /answered customer\.subscription\.updated with 503: down/u
    );
  });
});

describe("the customer portal", () => {
  it("links back to the site", async () => {
    const { body } = await call<{ url: string }>(
      "sk_test_portal",
      "/v1/billing_portal/sessions",
      { customer: "cus_test", return_url: "http://tenant.localhost/my?a=1&b=2" }
    );

    const { body: page, status } = await callText(body.url);

    assert.equal(status, 200);
    assert.match(page, /href="http:\/\/tenant\.localhost\/my\?a=1&amp;b=2"/u);
  });
});
