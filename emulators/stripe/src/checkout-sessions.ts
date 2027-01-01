/**
 * Checkout Sessions: what one sells, and the page a reader pays on, which
 * reports the payment to the storefront before it sends the reader back.
 */
import {
  isRefused,
  page,
  refusedPage,
} from "@publira/emulator-shared/stand-in";
import { Hono } from "hono";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { html } from "hono/html";

import {
  answerError,
  formOf,
  hashOf,
  isLiveKey,
  nowSeconds,
  randomId,
  replayKeyOf,
} from "./api.ts";
import type { StripeEnv } from "./api.ts";
import type { Price } from "./prices.ts";
import type { State } from "./state.ts";
import { startSubscription } from "./subscriptions.ts";
import { deliverEvent } from "./webhooks.ts";

interface LineItem {
  amount: number;
  name: string;
}

export interface CheckoutSession {
  /**
   * Whether the page takes a promotion code of the account's own, which
   * `allow_promotion_codes=true` asks for and the page offers a field for.
   */
  allowPromotionCodes: boolean;
  /** What the reader pays: the line items, less the coupon's amount. */
  amount: number;
  /** The customer the server named; a subscription checkout makes one if not. */
  customer: string;
  cancelURL: string;
  currency: string;
  /** What the coupon applied to the session takes off; 0 without one. */
  discount: number;
  id: string;
  lineItems: LineItem[];
  metadata: Record<string, string>;
  mode: "payment" | "subscription";
  paymentIntent: string;
  secretKey: string;
  status: "complete" | "expired" | "open";
  /** The subscription paying it started; empty until then. */
  subscription: string;
  /** What a subscription checkout puts on the subscription it starts. */
  subscriptionMetadata: Record<string, string>;
  /** The Price a subscription checkout bills; empty for a payment. */
  subscriptionPrice: string;
  successURL: string;
}

const sessionObject = ({ origin }: State, session: CheckoutSession) => ({
  amount_subtotal: session.amount + session.discount,
  amount_total: session.amount,
  cancel_url: session.cancelURL,
  currency: session.currency,
  customer: session.customer || null,
  id: session.id,
  livemode: isLiveKey(session.secretKey),
  metadata: session.metadata,
  mode: session.mode,
  object: "checkout.session",
  payment_intent:
    session.mode === "payment" && session.status === "complete"
      ? session.paymentIntent
      : null,
  payment_status: session.status === "complete" ? "paid" : "unpaid",
  status: session.status,
  subscription: session.subscription || null,
  success_url: session.successURL,
  url: session.status === "open" ? `${origin}/checkout/${session.id}` : null,
});

interface LineItems {
  currency: string;
  items: LineItem[];
}

/** Every `line_items[n]` of the request, in order, as one currency's prices. */
const lineItemsOf = (form: URLSearchParams): LineItems => {
  const items: LineItem[] = [];
  let currency = "";

  for (let index = 0; ; index += 1) {
    const item = `line_items[${index}][price_data]`;

    if (!form.has(`${item}[unit_amount]`)) {
      return { currency, items };
    }

    currency ||= form.get(`${item}[currency]`) ?? "";
    items.push({
      amount: Number(form.get(`${item}[unit_amount]`)),
      name: form.get(`${item}[product_data][name]`) ?? "",
    });
  }
};

/**
 * What a session sells: the Price a subscription checkout names, which the
 * account holds, or the line items a payment is built of. `null` is a
 * subscription checkout of a Price the account does not hold.
 */
const checkoutItemsOf = (
  { prices }: State,
  form: URLSearchParams,
  secretKey: string
): {
  currency: string;
  items: LineItem[];
  mode: CheckoutSession["mode"];
  price?: Price;
} | null => {
  if (form.get("mode") !== "subscription") {
    return { ...lineItemsOf(form), mode: "payment" };
  }

  const price = prices.get(
    `${secretKey}\n${form.get("line_items[0][price]") ?? ""}`
  );

  return price
    ? {
        currency: price.currency,
        items: [{ amount: price.amount, name: price.name }],
        mode: "subscription",
        price,
      }
    : null;
};

/** An amount in the currency's minor unit, as the reader would read it. */
const formatAmount = (amount: number, currency: string): string => {
  const format = new Intl.NumberFormat("en", {
    currency: currency.toUpperCase(),
    style: "currency",
  });

  const digits = format.resolvedOptions().maximumFractionDigits ?? 0;

  return format.format(amount / 10 ** digits);
};

/**
 * What the session sells: the one item by its name, as Stripe heads its page
 * with it, or several under a count, each with its own price, and the coupon's
 * amount below them.
 */
const itemsHTML = ({ currency, discount, lineItems }: CheckoutSession) => {
  const [first] = lineItems;

  if (lineItems.length === 1 && first) {
    return html`<h1>${first.name}</h1>`;
  }

  return html`<h1>${lineItems.length} items</h1>
    <ul>
      ${lineItems.map(
        ({ amount, name }) =>
          html`<li>${name} ${formatAmount(amount, currency)}</li>`
      )}
    </ul>
    ${
      discount > 0 && html`<p>Discount ${formatAmount(-discount, currency)}</p>`
    }`;
};

const checkoutPage = (session: CheckoutSession) =>
  page(
    "Checkout",
    html`${itemsHTML(session)}
      <p>${formatAmount(session.amount, session.currency)}</p>
      <form method="post" action="/checkout/${session.id}">
        ${
          session.allowPromotionCodes &&
          html`<label
            >Add promotion code <input name="promotion_code"
          /></label>`
        }
        <button type="submit">Pay</button>
      </form>
      <a href="${session.cancelURL}">Cancel</a>`
  );

/** A call about the session its path names. */
interface SessionEnv {
  Variables: StripeEnv["Variables"] & { session: CheckoutSession };
}

/**
 * Pay for the session: complete it, deliver `checkout.session.completed` to
 * the secret key's endpoints, and send the reader to the success URL with the
 * session id in place of `{CHECKOUT_SESSION_ID}`. A delivery the storefront
 * refuses stops here with what it answered, so a spec fails on the page that
 * says why rather than on an episode that never opened.
 */
const pay = async (c: Context<SessionEnv>) => {
  const { session, state } = c.var;
  // A subscription checkout starts its subscription before the event that
  // names it is delivered, as the server reads it back on receiving it.
  const paid = { ...session, status: "complete" as const };

  if (session.mode === "subscription") {
    paid.customer ||= randomId("cus_test_");
    paid.subscription = startSubscription(state, {
      customer: paid.customer,
      metadata: session.subscriptionMetadata,
      price: session.subscriptionPrice,
      secretKey: session.secretKey,
    });
  }

  const deliveries = await deliverEvent(
    state,
    session.secretKey,
    "checkout.session.completed",
    sessionObject(state, paid)
  );

  const refused = deliveries.find(isRefused);

  if (refused) {
    return c.html(refusedPage(refused.url, refused), 502);
  }

  Object.assign(session, paid);

  if (session.mode === "payment") {
    state.paymentIntents.set(`${session.secretKey}\n${session.paymentIntent}`, {
      amount: session.amount,
      created: nowSeconds(),
      currency: session.currency,
      id: session.paymentIntent,
      livemode: isLiveKey(session.secretKey),
      refunded: 0,
    });
  }

  return c.redirect(
    session.successURL.replaceAll("{CHECKOUT_SESSION_ID}", session.id),
    303
  );
};

/** Take the session the path names, which the call's secret key has to hold. */
const ownSession = createMiddleware<SessionEnv>(async (c, next) => {
  const { secretKey, state } = c.var;
  const id = c.req.param("id") ?? "";
  const session = state.sessions.get(id);

  if (session?.secretKey !== secretKey) {
    return answerError(
      c,
      404,
      `No such checkout.session: '${id}'`,
      "resource_missing"
    );
  }

  c.set("session", session);

  return await next();
});

/** Take the session whose page the path names, which shows while it is open. */
const payableSession = createMiddleware<SessionEnv>(async (c, next) => {
  const session = c.var.state.sessions.get(c.req.param("id") ?? "");

  if (!session) {
    return c.text("no such checkout session", 404);
  }

  if (session.status !== "open") {
    return c.text("the checkout session is complete", 410);
  }

  c.set("session", session);

  return await next();
});

export const checkoutSessionRoutes = new Hono<StripeEnv>()
  .post("/v1/checkout/sessions", async (c) => {
    const { secretKey, state } = c.var;
    const form = await formOf(c.req);
    const replayKey = replayKeyOf(c.req, secretKey);
    const replayed = state.idempotent.get(replayKey);

    if (replayed) {
      return c.json(replayed);
    }

    const sold = checkoutItemsOf(state, form, secretKey);

    if (!sold) {
      return answerError(
        c,
        400,
        `No such price: '${form.get("line_items[0][price]") ?? ""}'`,
        "resource_missing"
      );
    }

    const { currency, items, mode, price: subscriptionPrice } = sold;
    const couponId = form.get("discounts[0][coupon]");

    const discount = couponId
      ? state.coupons.get(`${secretKey}\n${couponId}`)
      : 0;

    if (discount === undefined) {
      return answerError(c, 400, `No such coupon: '${couponId}'`);
    }

    const subtotal = items.reduce((sum, { amount }) => sum + amount, 0);

    const session: CheckoutSession = {
      currency,
      discount,
      mode,
      secretKey,
      allowPromotionCodes: form.get("allow_promotion_codes") === "true",
      amount: subtotal - discount,
      cancelURL: form.get("cancel_url") ?? "",
      customer: form.get("customer") ?? "",
      id: randomId("cs_test_"),
      lineItems: items,
      metadata: hashOf(form, "metadata"),
      paymentIntent: randomId("pi_test_"),
      status: "open",
      subscription: "",
      subscriptionMetadata: hashOf(form, "subscription_data\\[metadata\\]"),
      subscriptionPrice: subscriptionPrice?.id ?? "",
      successURL: form.get("success_url") ?? "",
    };

    if (
      items.length === 0 ||
      items.some(({ amount }) => !Number.isInteger(amount) || amount <= 0) ||
      session.amount <= 0 ||
      !session.currency ||
      !URL.canParse(session.successURL)
    ) {
      return answerError(
        c,
        400,
        "Line items with a price and a success URL are required."
      );
    }

    state.sessions.set(session.id, session);
    const created = sessionObject(state, session);

    if (replayKey) {
      state.idempotent.set(replayKey, created);
    }

    return c.json(created);
  })
  .get("/v1/checkout/sessions/:id", ownSession, (c) =>
    c.json(sessionObject(c.var.state, c.var.session))
  )
  /** Close an open session, which Stripe refuses for one that is not open. */
  .post("/v1/checkout/sessions/:id/expire", ownSession, (c) => {
    const { session, state } = c.var;

    if (session.status !== "open") {
      return answerError(
        c,
        400,
        'Only Checkout Sessions with a status in ["open"] can be expired.'
      );
    }

    session.status = "expired";

    return c.json(sessionObject(state, session));
  })
  /** The page a session's `url` names: shown with GET, paid with POST. */
  .get("/checkout/:id", payableSession, (c) =>
    c.html(checkoutPage(c.var.session))
  )
  .post("/checkout/:id", payableSession, pay)
  .all("/checkout/:id", payableSession, (c) =>
    c.text("method not allowed", 405)
  );
