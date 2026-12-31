/**
 * Checkout Sessions: what one sells, and the page a reader pays on, which
 * reports the payment to the storefront before it sends the reader back.
 */
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  answer,
  answerJSON,
  escapeHTML,
  page,
  readBody,
  redirect,
  refusedPage,
} from "@publira/emulator-shared/stand-in";

import {
  answerError,
  hashOf,
  idempotent,
  isLiveKey,
  nowSeconds,
  origin,
  randomId,
  replayKeyOf,
  secretKeyOf,
} from "./api.ts";
import { coupons } from "./coupons.ts";
import { paymentIntents } from "./payment-intents.ts";
import { prices } from "./prices.ts";
import type { Price } from "./prices.ts";
import { startSubscription } from "./subscriptions.ts";
import { deliverEvent } from "./webhooks.ts";

interface LineItem {
  amount: number;
  name: string;
}

interface CheckoutSession {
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

const sessions = new Map<string, CheckoutSession>();

const sessionObject = (session: CheckoutSession) => ({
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

export const createCheckoutSession = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const form = new URLSearchParams(await readBody(request));
  const secretKey = secretKeyOf(request);
  const replayKey = replayKeyOf(request, secretKey);

  if (idempotent.has(replayKey)) {
    answerJSON(response, 200, idempotent.get(replayKey));

    return;
  }

  const sold = checkoutItemsOf(form, secretKey);

  if (!sold) {
    answerError(
      response,
      400,
      `No such price: '${form.get("line_items[0][price]") ?? ""}'`,
      "resource_missing"
    );

    return;
  }

  const { currency, items, mode, price: subscriptionPrice } = sold;
  const couponId = form.get("discounts[0][coupon]");
  const discount = couponId ? coupons.get(`${secretKey}\n${couponId}`) : 0;

  if (discount === undefined) {
    answerError(response, 400, `No such coupon: '${couponId}'`);

    return;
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
    answerError(
      response,
      400,
      "Line items with a price and a success URL are required."
    );

    return;
  }

  sessions.set(session.id, session);
  const created = sessionObject(session);

  if (replayKey) {
    idempotent.set(replayKey, created);
  }

  answerJSON(response, 200, created);
};

export const getCheckoutSession = (
  id: string,
  request: IncomingMessage,
  response: ServerResponse
): void => {
  const session = sessions.get(id);

  if (!session || session.secretKey !== secretKeyOf(request)) {
    answerError(
      response,
      404,
      `No such checkout.session: '${id}'`,
      "resource_missing"
    );

    return;
  }

  answerJSON(response, 200, sessionObject(session));
};

/** Close an open session, which Stripe refuses for one that is not open. */
export const expireCheckoutSession = (
  id: string,
  request: IncomingMessage,
  response: ServerResponse
): void => {
  const session = sessions.get(id);

  if (!session || session.secretKey !== secretKeyOf(request)) {
    answerError(
      response,
      404,
      `No such checkout.session: '${id}'`,
      "resource_missing"
    );

    return;
  }

  if (session.status !== "open") {
    answerError(
      response,
      400,
      'Only Checkout Sessions with a status in ["open"] can be expired.'
    );

    return;
  }

  session.status = "expired";
  answerJSON(response, 200, sessionObject(session));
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
const itemsHTML = (session: CheckoutSession): string => {
  const [first] = session.lineItems;

  if (session.lineItems.length === 1 && first) {
    return `<h1>${escapeHTML(first.name)}</h1>`;
  }

  const items = session.lineItems
    .map(
      ({ amount, name }) =>
        `<li>${escapeHTML(name)} ${escapeHTML(formatAmount(amount, session.currency))}</li>`
    )
    .join("\n");

  const discount =
    session.discount > 0
      ? `\n<p>Discount ${escapeHTML(formatAmount(-session.discount, session.currency))}</p>`
      : "";

  return `<h1>${session.lineItems.length} items</h1>
<ul>
${items}
</ul>${discount}`;
};

const checkoutPage = (session: CheckoutSession): string =>
  page(
    "Checkout",
    `${itemsHTML(session)}
<p>${escapeHTML(formatAmount(session.amount, session.currency))}</p>
<form method="post" action="/checkout/${escapeHTML(session.id)}">${
      session.allowPromotionCodes
        ? `
  <label>Add promotion code <input name="promotion_code"></label>`
        : ""
    }
  <button type="submit">Pay</button>
</form>
<a href="${escapeHTML(session.cancelURL)}">Cancel</a>`
  );

/**
 * Pay for the session: complete it, deliver `checkout.session.completed` to
 * the secret key's endpoints, and send the reader to the success URL with the
 * session id in place of `{CHECKOUT_SESSION_ID}`. A delivery the storefront
 * refuses stops here with what it answered, so a spec fails on the page that
 * says why rather than on an episode that never opened.
 */
const pay = async (
  session: CheckoutSession,
  response: ServerResponse
): Promise<void> => {
  const type = "checkout.session.completed";
  // A subscription checkout starts its subscription before the event that
  // names it is delivered, as the server reads it back on receiving it.
  const paid = { ...session, status: "complete" as const };

  if (session.mode === "subscription") {
    paid.customer ||= randomId("cus_test_");
    paid.subscription = startSubscription({
      customer: paid.customer,
      metadata: session.subscriptionMetadata,
      price: session.subscriptionPrice,
      secretKey: session.secretKey,
    });
  }

  const deliveries = await deliverEvent(
    session.secretKey,
    type,
    sessionObject(paid)
  );

  for (const delivered of deliveries) {
    if (delivered.status < 200 || delivered.status >= 300) {
      answer(
        response,
        502,
        "text/html; charset=utf-8",
        refusedPage(delivered.url, delivered.status, delivered.body)
      );

      return;
    }
  }

  Object.assign(session, paid);

  if (session.mode === "payment") {
    paymentIntents.set(`${session.secretKey}\n${session.paymentIntent}`, {
      amount: session.amount,
      created: nowSeconds(),
      currency: session.currency,
      id: session.paymentIntent,
      livemode: isLiveKey(session.secretKey),
      refunded: 0,
    });
  }

  redirect(
    response,
    session.successURL.replaceAll("{CHECKOUT_SESSION_ID}", session.id)
  );
};

/** The checkout page a session's `url` names: shown with GET, paid with POST. */
export const handleCheckout = async (
  id: string,
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const session = sessions.get(id);

  if (!session) {
    answer(response, 404, "text/plain", "no such checkout session");

    return;
  }

  if (session.status !== "open") {
    answer(response, 410, "text/plain", "the checkout session is complete");

    return;
  }

  if (request.method === "GET") {
    answer(response, 200, "text/html; charset=utf-8", checkoutPage(session));

    return;
  }

  if (request.method === "POST") {
    await pay(session, response);

    return;
  }

  answer(response, 405, "text/plain", "method not allowed");
};
