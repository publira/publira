/**
 * Stands in for Stripe during an E2E run: the API calls publira server makes
 * to start a checkout, the hosted page a reader pays on, and the webhook that
 * reports the payment.
 *
 * publira server reaches the API through `PUBLIRA_STRIPE_API_URL`, which
 * `e2e/scripts/lib.sh` points here. A spec first registers the storefront's
 * webhook URL under the secret key it stores for the tenant, with
 * `POST /v1/webhook_endpoints` as on Stripe, and stores the signing secret the
 * answer carries beside it. `POST /v1/checkout/sessions` then answers a session
 * whose `url` is `GET /checkout/:id` here, which names what is sold and at what
 * price — every line item, less the fixed-amount coupon `POST /v1/coupons`
 * made for a discounted sale — with a field for a promotion code of Stripe's
 * own where the session allows one, and paying there signs
 * `checkout.session.completed`, delivers it to
 * every endpoint the secret key registered, and sends the reader on to the
 * session's success URL once the storefront has accepted it. The reader
 * therefore returns to an episode the purchase already opens.
 *
 * As on Stripe, an event is rendered in the API version of the endpoint it is
 * delivered to, which the endpoint keeps from its registration, and never in
 * the `Stripe-Version` of the request that caused it: the version the server's
 * client sends is not the one its notifications arrive in. An endpoint
 * registered without `api_version` is on {@link DEFAULT_ENDPOINT_API_VERSION}.
 *
 * A subscription plan the console saves names a recurring Price, which publira
 * server reads with `GET /v1/prices/:id`; a spec makes one first with
 * `POST /v1/prices`, as an operator makes one in Stripe's dashboard. A
 * checkout of the plan is a session in `mode=subscription` that names the
 * Price: paying it starts an active subscription billed at that Price for one
 * of its periods, which `GET /v1/subscriptions/:id` answers and the delivered
 * event names. What becomes of the subscription afterwards Stripe brings about
 * over the periods that follow, which a spec cannot wait for, so a spec asks
 * for it with `POST /subscription-changes`, a call of the stand-in's own: a
 * renewal Stripe was paid, a renewal it failed to collect, the last attempt at
 * one after which Stripe cancels the subscription, a cancellation at the end of
 * the period, and the end of the subscription. Each changes the subscription
 * and the invoices of it, which `GET /v1/invoices` and
 * `GET /v1/invoice_payments` answer, and delivers the events Stripe sends for
 * the change. `GET /v1/checkout/sessions/:id` answers a session, and
 * `POST /v1/checkout/sessions/:id/expire` closes an open one, as the server
 * asks of a reader's earlier checkout. `POST /v1/billing_portal/sessions`
 * answers a page here that stands in for Stripe's customer portal, which links
 * back to the session's return URL.
 *
 * The console's refund reaches `POST /v1/refunds`, which refunds whatever is
 * left of a payment intent the secret key paid, or the amount it names,
 * `GET /v1/refunds` lists what has been refunded of one, and
 * `GET /v1/payment_intents/:id` answers one with its latest charge expanded.
 * `GET /v1/balance_transactions` lists the charge of every payment intent the
 * secret key was paid on in a period, as a reconciliation reads them. The
 * payment intents are those the checkout page and the renewals paid, and those
 * a spec registered with `POST /payment-intents` for the payment ID a scenario
 * seeds, which Stripe's own API has no call for. A refund is reported only when a
 * spec asks with `POST /refund-events`, another call of the stand-in's own,
 * which delivers `charge.refunded` for what has been refunded of the payment
 * intent so far: Stripe reports a refund some time after it accepted it, and a
 * spec decides where that time falls.
 *
 * Everything is kept in memory and by secret key, as each Stripe account keeps
 * its own, so a suite that starts over on a stack that already ran it uses a
 * secret key of its own: the old one still answers its idempotency keys with
 * the sessions the suite paid before.
 */
import { createHmac, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer, request as httpRequest } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

const port = Number(process.env.PUBLIRA_E2E_STRIPE_PORT);

if (!Number.isInteger(port) || port <= 0) {
  throw new Error("PUBLIRA_E2E_STRIPE_PORT must name the port to listen on");
}

const origin = `http://127.0.0.1:${port}`;

/**
 * The API version an endpoint registered without `api_version` renders its
 * events in. Stripe gives such an endpoint the account's default version, and
 * an account keeps the default it was opened on until its owner upgrades it,
 * so the stand-in's is a fixed one from an earlier release train than the one
 * stripe-go pins: what an account opened before the SDK moved sends.
 */
const DEFAULT_ENDPOINT_API_VERSION = "2025-03-31.basil";

interface WebhookEndpoint {
  /** The API version every event delivered to it is rendered in. */
  apiVersion: string;
  enabledEvents: string[];
  id: string;
  secret: string;
  url: string;
}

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

/** A payment intent paid in full, and what has been refunded of it since. */
interface PaymentIntent {
  amount: number;
  /** Unix seconds; when it was paid, which dates its balance transaction. */
  created: number;
  currency: string;
  id: string;
  /**
   * Whether it stands for a live payment. Every payment the stand-in takes is
   * a test one, as a test key's are; a spec registers a live one for a
   * purchase a scenario seeded live, so that the two meet in a
   * reconciliation, which matches test payments with test purchases only.
   */
  livemode: boolean;
  refunded: number;
}

/** A recurring Price of one fixed amount, the only kind a plan can bill. */
interface Price {
  amount: number;
  currency: string;
  id: string;
  interval: string;
  intervalCount: number;
  /** The product it is a Price of, which heads its checkout page. */
  name: string;
}

/** A subscription a paid subscription checkout started. */
interface Subscription {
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

/** An invoice Stripe raised to bill a subscription for one of its periods. */
interface Invoice {
  amount: number;
  /** Unix seconds; when Stripe raised it, which dates a past-due grace. */
  created: number;
  currency: string;
  id: string;
  /** Unix seconds; when Stripe tries to collect it again, or 0 for never. */
  nextPaymentAttempt: number;
  /** Unix seconds; when it was paid, or 0 while it is open. */
  paidAt: number;
  /** The payment intent that paid it, or `""` while it is open. */
  paymentIntent: string;
  /** Unix seconds; the half-open period of the plan it bills. */
  periodEnd: number;
  periodStart: number;
  status: "open" | "paid";
  subscription: Subscription;
}

/** A session of the customer portal, which returns the reader to `returnURL`. */
interface BillingPortalSession {
  customer: string;
  id: string;
  returnURL: string;
}

/** The endpoints each secret key registered, one per URL. */
const endpoints = new Map<string, WebhookEndpoint[]>();
const sessions = new Map<string, CheckoutSession>();

/** The payment intents each secret key paid, by secret key and id. */
const paymentIntents = new Map<string, PaymentIntent>();

/** The Prices each secret key made, by secret key and id. */
const prices = new Map<string, Price>();

/** The fixed amount each coupon takes off, by secret key and coupon id. */
const coupons = new Map<string, number>();

/** The subscriptions each secret key's checkouts started, by secret key and id. */
const subscriptions = new Map<string, Subscription>();

/** The invoices of each secret key's subscriptions, oldest first. */
const invoices: Invoice[] = [];
const portals = new Map<string, BillingPortalSession>();

/** A refund made from a payment intent, as `POST /v1/refunds` answers it. */
interface Refund {
  amount: number;
  charge: string;
  currency: string;
  id: string;
  metadata: Record<string, string>;
  object: "refund";
  payment_intent: string;
  status: "succeeded";
}

/**
 * The refunds made from each secret key's payment intents, newest first, by
 * secret key and payment intent id, which `GET /v1/refunds` lists.
 */
const refunds = new Map<string, Refund[]>();

/** An object a create request answered, as Stripe's API names its kind. */
interface CreatedObject {
  object: string;
  /** The payment intent a refund was made from, or a checkout paid. */
  payment_intent?: string | null;
}

/**
 * What each secret key's idempotency key was first answered, which Stripe
 * answers again however the session has moved on since.
 */
const idempotent = new Map<string, CreatedObject>();

const randomId = (prefix: string): string =>
  `${prefix}${randomBytes(12).toString("hex")}`;

const readBody = async (request: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk));
  }

  return Buffer.concat(chunks).toString("utf-8");
};

const answer = (
  response: ServerResponse,
  status: number,
  contentType: string,
  body: string
): void => {
  response.writeHead(status, { "content-type": contentType });
  response.end(body);
};

const answerJSON = <Body>(
  response: ServerResponse,
  status: number,
  body: Body
): void => answer(response, status, "application/json", JSON.stringify(body));

/**
 * Stripe's error shape, which the client in publira server decodes. The code
 * is what the provider tells a refund already made from a refused one by.
 */
const answerError = (
  response: ServerResponse,
  status: number,
  message: string,
  code = "",
  type = "invalid_request_error"
): void =>
  answerJSON(response, status, {
    error: code ? { code, message, type } : { message, type },
  });

const secretKeyOf = (request: IncomingMessage): string =>
  (request.headers.authorization ?? "").replace(/^Bearer /u, "").trim();

/** The values of a form-encoded list such as `enabled_events[0]`. */
const listOf = (form: URLSearchParams, name: string): string[] =>
  [...form.entries()].flatMap(([key, value]) =>
    key === `${name}[]` || key.startsWith(`${name}[`) ? [value] : []
  );

/** The entries of a form-encoded hash such as `metadata[tenant_id]`. */
const hashOf = (form: URLSearchParams, name: string): Record<string, string> =>
  Object.fromEntries(
    [...form.entries()].flatMap(([key, value]) => {
      const field = new RegExp(`^${name}\\[(?<field>[^\\]]+)\\]$`, "u").exec(
        key
      )?.groups?.field;

      return field ? [[field, value]] : [];
    })
  );

/**
 * Whether `secretKey` is a live-mode key, which is what Stripe sets
 * `livemode` on a session, its payment, and its events from: a purchase the
 * server records from one is a sale, and one from a test key a test purchase.
 */
const isLiveKey = (secretKey: string): boolean =>
  secretKey.startsWith("sk_live_");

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

const createWebhookEndpoint = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const form = new URLSearchParams(await readBody(request));
  const url = form.get("url") ?? "";

  if (!URL.canParse(url)) {
    answerError(response, 400, "Invalid URL: url must be an absolute URL.");

    return;
  }

  const secretKey = secretKeyOf(request);

  const endpoint: WebhookEndpoint = {
    apiVersion: form.get("api_version") || DEFAULT_ENDPOINT_API_VERSION,
    enabledEvents: listOf(form, "enabled_events"),
    id: randomId("we_test_"),
    secret: randomId("whsec_"),
    url,
  };

  // A suite that starts over registers its URL again under a secret key it
  // stored again, so the newer endpoint replaces the one it left behind
  // rather than delivering a second time with a secret nobody holds.
  endpoints.set(secretKey, [
    ...(endpoints.get(secretKey) ?? []).filter((other) => other.url !== url),
    endpoint,
  ]);
  answerJSON(response, 200, {
    api_version: endpoint.apiVersion,
    enabled_events: endpoint.enabledEvents,
    id: endpoint.id,
    livemode: false,
    object: "webhook_endpoint",
    secret: endpoint.secret,
    status: "enabled",
    url: endpoint.url,
  });
};

/**
 * The key a request's `Idempotency-Key` is answered under, which is the secret
 * key's own: empty when the request carries none.
 */
const replayKeyOf = (request: IncomingMessage, secretKey: string): string => {
  const idempotencyKey = request.headers["idempotency-key"];

  return idempotencyKey === undefined || Array.isArray(idempotencyKey)
    ? ""
    : `${secretKey}\n${idempotencyKey}`;
};

/**
 * A fixed-amount coupon, which is the only kind publira server makes: one for
 * each discounted checkout, applied to the session it is made for.
 */
const createCoupon = async (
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

  const amountOff = Number(form.get("amount_off"));
  const currency = form.get("currency") ?? "";

  if (!Number.isInteger(amountOff) || amountOff <= 0 || !currency) {
    answerError(response, 400, "A coupon needs an amount_off and a currency.");

    return;
  }

  const id = randomId("coupon_test_");
  coupons.set(`${secretKey}\n${id}`, amountOff);

  const created = {
    currency,
    id,
    amount_off: amountOff,
    duration: form.get("duration") ?? "once",
    livemode: false,
    max_redemptions: Number(form.get("max_redemptions")) || null,
    name: form.get("name"),
    object: "coupon",
    percent_off: null,
    valid: true,
  };

  if (replayKey) {
    idempotent.set(replayKey, created);
  }

  answerJSON(response, 200, created);
};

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

const createCheckoutSession = async (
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

const priceObject = (price: Price) => ({
  active: true,
  billing_scheme: "per_unit",
  currency: price.currency,
  custom_unit_amount: null,
  id: price.id,
  livemode: false,
  object: "price",
  recurring: {
    interval: price.interval,
    interval_count: price.intervalCount,
    usage_type: "licensed",
  },
  type: "recurring",
  unit_amount: price.amount,
});

/**
 * A recurring Price billed `recurring[interval_count]` (1 when omitted)
 * `recurring[interval]`s, at `unit_amount` in `currency`, of the product
 * `product_data[name]` names. A Price that bills once is not made here: no
 * plan can name one.
 */
const createPrice = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const form = new URLSearchParams(await readBody(request));
  const amount = Number(form.get("unit_amount"));
  const currency = (form.get("currency") ?? "").toLowerCase();
  const interval = form.get("recurring[interval]") ?? "";
  const intervalCount = Number(form.get("recurring[interval_count]") ?? "1");

  if (
    !Number.isInteger(amount) ||
    amount < 0 ||
    !currency ||
    !["day", "week", "month", "year"].includes(interval) ||
    !Number.isInteger(intervalCount) ||
    intervalCount < 1
  ) {
    answerError(
      response,
      400,
      "A Price needs a unit_amount, a currency, and a recurring interval."
    );

    return;
  }

  const price: Price = {
    amount,
    currency,
    interval,
    intervalCount,
    id: randomId("price_test_"),
    name: form.get("product_data[name]") ?? "Subscription",
  };

  prices.set(`${secretKeyOf(request)}\n${price.id}`, price);
  answerJSON(response, 200, priceObject(price));
};

const getPrice = (
  id: string,
  request: IncomingMessage,
  response: ServerResponse
): void => {
  const price = prices.get(`${secretKeyOf(request)}\n${id}`);

  if (!price) {
    answerError(response, 404, `No such price: '${id}'`, "resource_missing");

    return;
  }

  answerJSON(response, 200, priceObject(price));
};

/** The one charge a payment intent paid in full was settled by. */
const chargeObject = (intent: PaymentIntent) => ({
  amount: intent.amount,
  amount_refunded: intent.refunded,
  created: intent.created,
  currency: intent.currency,
  id: `ch_${intent.id}`,
  livemode: intent.livemode,
  object: "charge",
  payment_intent: intent.id,
  refunded: intent.refunded >= intent.amount,
  status: "succeeded",
});

/** A payment intent with its latest charge expanded, as the provider asks. */
const paymentIntentObject = (intent: PaymentIntent) => ({
  amount: intent.amount,
  currency: intent.currency,
  id: intent.id,
  latest_charge: chargeObject(intent),
  livemode: intent.livemode,
  object: "payment_intent",
  status: "succeeded",
});

/** The body of `POST /payment-intents`, as `e2e/src/stripe.ts` sends it. */
interface PaymentIntentRequest {
  amount: number;
  /** An RFC 3339 instant; now when it is left out. */
  created?: string;
  currency: string;
  id: string;
  livemode?: boolean;
}

const isPaymentIntentRequest = (body: unknown): body is PaymentIntentRequest =>
  typeof body === "object" &&
  body !== null &&
  "id" in body &&
  typeof body.id === "string" &&
  body.id !== "" &&
  "amount" in body &&
  typeof body.amount === "number" &&
  Number.isInteger(body.amount) &&
  body.amount > 0 &&
  "currency" in body &&
  typeof body.currency === "string" &&
  body.currency !== "" &&
  (!("created" in body) || typeof body.created === "string") &&
  (!("livemode" in body) || typeof body.livemode === "boolean");

/** Now, in the Unix seconds Stripe dates its objects in. */
const nowSeconds = (): number =>
  Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

/**
 * Make `id` a payment intent the secret key was paid `amount` on at `created`,
 * with nothing refunded of it, as the payment a scenario seeds for a purchase
 * stands for. It replaces whatever the secret key held under the id.
 */
const registerPaymentIntent = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body: unknown = JSON.parse(await readBody(request));

  if (!isPaymentIntentRequest(body)) {
    answerError(
      response,
      400,
      "A payment intent needs an id, an amount, and a currency."
    );

    return;
  }

  const { amount, created, currency, id, livemode } = body;

  const intent: PaymentIntent = {
    amount,
    id,
    created: created
      ? Math.floor(Temporal.Instant.from(created).epochMilliseconds / 1000)
      : nowSeconds(),
    currency: currency.toLowerCase(),
    livemode: livemode ?? false,
    refunded: 0,
  };

  paymentIntents.set(`${secretKeyOf(request)}\n${id}`, intent);
  answerJSON(response, 200, paymentIntentObject(intent));
};

const getPaymentIntent = (
  id: string,
  request: IncomingMessage,
  response: ServerResponse
): void => {
  const intent = paymentIntents.get(`${secretKeyOf(request)}\n${id}`);

  if (!intent) {
    answerError(
      response,
      404,
      `No such payment_intent: '${id}'`,
      "resource_missing"
    );

    return;
  }

  answerJSON(response, 200, paymentIntentObject(intent));
};

/**
 * Refund what is left of a payment intent, or the `amount` asked for. A
 * request repeating an idempotency key is answered with the refund the key
 * first made and refunds nothing more, and one on a payment intent refunded
 * in full is refused with the code the provider reads as "nothing left".
 */
const createRefund = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const form = new URLSearchParams(await readBody(request));
  const secretKey = secretKeyOf(request);
  const id = form.get("payment_intent") ?? "";
  const replayKey = replayKeyOf(request, secretKey);

  const replayed = idempotent.get(replayKey);

  if (replayed !== undefined) {
    if (replayed.payment_intent !== id) {
      answerError(
        response,
        400,
        "Keys for idempotent requests can only be used with the same parameters they were first used with.",
        "",
        "idempotency_error"
      );

      return;
    }

    answerJSON(response, 200, replayed);

    return;
  }

  const intent = paymentIntents.get(`${secretKey}\n${id}`);

  if (!intent) {
    answerError(
      response,
      404,
      `No such payment_intent: '${id}'`,
      "resource_missing"
    );

    return;
  }

  const left = intent.amount - intent.refunded;

  if (left <= 0) {
    answerError(
      response,
      400,
      "Charge has already been refunded.",
      "charge_already_refunded"
    );

    return;
  }

  const amount = form.has("amount") ? Number(form.get("amount")) : left;

  if (!Number.isInteger(amount) || amount <= 0 || amount > left) {
    answerError(
      response,
      400,
      "Refund amount is greater than unrefunded amount on charge.",
      "amount_too_large"
    );

    return;
  }

  intent.refunded += amount;

  const metadata: Record<string, string> = {};

  for (const [name, value] of form) {
    const key = /^metadata\[(?<key>[^\]]+)\]$/u.exec(name)?.groups?.key;

    if (key) {
      metadata[key] = value;
    }
  }

  const created: Refund = {
    amount,
    metadata,
    charge: `ch_${intent.id}`,
    currency: intent.currency,
    id: randomId("re_test_"),
    object: "refund",
    payment_intent: intent.id,
    status: "succeeded",
  };

  const made = `${secretKey}\n${intent.id}`;
  refunds.set(made, [created, ...(refunds.get(made) ?? [])]);

  if (replayKey) {
    idempotent.set(replayKey, created);
  }

  answerJSON(response, 200, created);
};

const getCheckoutSession = (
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
const expireCheckoutSession = (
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

/** A subscription in the shape Stripe answers it, on its one Price. */
const subscriptionObject = (subscription: Subscription) => ({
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

/**
 * An invoice in the shape Stripe answers it: the subscription it bills under
 * its parent, and one line for the period of the plan it bills.
 */
const invoiceObject = (invoice: Invoice) => {
  const { subscription } = invoice;
  const paid = invoice.status === "paid";

  return {
    amount_due: invoice.amount,
    amount_paid: paid ? invoice.amount : 0,
    amount_remaining: paid ? 0 : invoice.amount,
    billing_reason: "subscription_cycle",
    created: invoice.created,
    currency: invoice.currency,
    customer: subscription.customer,
    id: invoice.id,
    lines: {
      data: [
        {
          amount: invoice.amount,
          currency: invoice.currency,
          id: `il_${invoice.id}`,
          object: "line_item",
          parent: {
            subscription_item_details: {
              invoice_item: null,
              proration: false,
              subscription: subscription.id,
              subscription_item: `si_${subscription.id}`,
            },
            type: "subscription_item_details",
          },
          period: { end: invoice.periodEnd, start: invoice.periodStart },
          quantity: 1,
        },
      ],
      has_more: false,
      object: "list",
      url: `/v1/invoices/${invoice.id}/lines`,
    },
    livemode: isLiveKey(subscription.secretKey),
    next_payment_attempt: invoice.nextPaymentAttempt || null,
    object: "invoice",
    parent: {
      quote_details: null,
      subscription_details: {
        metadata: subscription.metadata,
        subscription: subscription.id,
      },
      type: "subscription_details",
    },
    status: invoice.status,
    status_transitions: {
      finalized_at: invoice.created,
      paid_at: invoice.paidAt || null,
    },
  };
};

const getSubscription = (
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

const createBillingPortalSession = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const form = new URLSearchParams(await readBody(request));

  const portal: BillingPortalSession = {
    customer: form.get("customer") ?? "",
    id: randomId("bps_test_"),
    returnURL: form.get("return_url") ?? "",
  };

  if (!portal.customer || !URL.canParse(portal.returnURL)) {
    answerError(response, 400, "A customer and a return URL are required.");

    return;
  }

  portals.set(portal.id, portal);
  answerJSON(response, 200, {
    customer: portal.customer,
    id: portal.id,
    livemode: false,
    object: "billing_portal.session",
    return_url: portal.returnURL,
    url: `${origin}/billing/${portal.id}`,
  });
};

/** The end of one period of `price` that starts at `start`, both in Unix seconds. */
const periodAfter = (start: number, price: Price | undefined): number => {
  const unit = price?.interval ?? "month";
  const count = price?.intervalCount ?? 1;

  return Math.floor(
    Temporal.Instant.fromEpochMilliseconds(start * 1000)
      .toZonedDateTimeISO("UTC")
      .add({ [`${unit}s`]: count }).epochMilliseconds / 1000
  );
};

/** What Stripe puts in `Stripe-Signature`: a timestamp and its HMAC. */
const signature = (payload: string, secret: string): string => {
  const timestamp = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${payload}`)
    .digest("hex");

  return `t=${timestamp},v1=${digest}`;
};

/**
 * Post an event to an endpoint and answer the storefront's status and body.
 * A `localhost` name is reached on loopback, as RFC 6761 has every such name
 * resolve, which is how Chromium reaches the tenant hosts of the stack; the
 * `Host` header keeps the name, which is what the edge routes by.
 */
const deliver = async (
  endpoint: WebhookEndpoint,
  payload: string
): Promise<{ body: string; status: number }> => {
  const target = new URL(endpoint.url);

  if (target.protocol !== "http:") {
    throw new Error(`cannot deliver to ${endpoint.url}: only http is served`);
  }

  const { hostname } = target;
  const loopback = hostname === "localhost" || hostname.endsWith(".localhost");

  const outgoing = httpRequest({
    headers: {
      "content-length": Buffer.byteLength(payload),
      "content-type": "application/json; charset=utf-8",
      host: target.host,
      "stripe-signature": signature(payload, endpoint.secret),
    },
    host: loopback ? "127.0.0.1" : hostname,
    method: "POST",
    path: `${target.pathname}${target.search}`,
    port: target.port || 80,
  });

  outgoing.end(payload);
  // SAFETY: a ClientRequest emits `response` with the one IncomingMessage.
  const [incoming] = (await once(outgoing, "response")) as [IncomingMessage];

  return { body: await readBody(incoming), status: incoming.statusCode ?? 0 };
};

/**
 * What an event the stand-in delivers is about: a checkout, a charge, a
 * subscription, or an invoice of one.
 */
type EventObject =
  | ReturnType<typeof invoiceObject>
  | ReturnType<typeof paymentIntentObject>["latest_charge"]
  | ReturnType<typeof sessionObject>
  | ReturnType<typeof subscriptionObject>;

/**
 * Sign an event of `type` about `object` and deliver it to every endpoint the
 * secret key registered for it, answering what each one answered. It is one
 * event, under one id, rendered for each endpoint in that endpoint's API
 * version.
 */
const deliverEvent = async (
  secretKey: string,
  type: string,
  object: EventObject
): Promise<{ body: string; status: number; url: string }[]> => {
  const event = {
    created: Math.floor(Temporal.Now.instant().epochMilliseconds / 1000),
    data: { object },
    id: randomId("evt_test_"),
    livemode: isLiveKey(secretKey),
    object: "event",
    pending_webhooks: 1,
    type,
  };

  const subscribed = (endpoints.get(secretKey) ?? []).filter(
    ({ enabledEvents }) =>
      enabledEvents.includes("*") || enabledEvents.includes(type)
  );

  return await Promise.all(
    subscribed.map(async (endpoint) => ({
      ...(await deliver(
        endpoint,
        JSON.stringify({ ...event, api_version: endpoint.apiVersion })
      )),
      url: endpoint.url,
    }))
  );
};

/**
 * The refunds made from the payment intent `payment_intent` names, newest
 * first, in one page: publira server looks a refund up by the metadata it
 * made it with before it asks for an amount again.
 */
const listRefunds = (
  request: IncomingMessage,
  response: ServerResponse
): void => {
  const { searchParams } = new URL(request.url ?? "/", origin);
  const id = searchParams.get("payment_intent") ?? "";

  answerJSON(response, 200, {
    data: refunds.get(`${secretKeyOf(request)}\n${id}`) ?? [],
    has_more: false,
    object: "list",
    url: "/v1/refunds",
  });
};

/**
 * The balance transactions of `type` the secret key's payments left in the
 * period `created[gte]` and `created[lt]` bound, each with its charge
 * expanded, in one page. Every payment the stand-in holds was paid by card,
 * so each left a `charge` and none a `payment`.
 */
const listBalanceTransactions = (
  request: IncomingMessage,
  response: ServerResponse
): void => {
  const { searchParams } = new URL(request.url ?? "/", origin);
  const prefix = `${secretKeyOf(request)}\n`;
  const from = Number(searchParams.get("created[gte]") ?? "0");

  const to = Number(
    searchParams.get("created[lt]") ?? `${Number.MAX_SAFE_INTEGER}`
  );

  const data =
    searchParams.get("type") === "charge"
      ? [...paymentIntents].flatMap(([key, intent]) =>
          key.startsWith(prefix) &&
          intent.created >= from &&
          intent.created < to
            ? [
                {
                  amount: intent.amount,
                  created: intent.created,
                  currency: intent.currency,
                  id: `txn_${intent.id}`,
                  object: "balance_transaction",
                  source: chargeObject(intent),
                  type: "charge",
                },
              ]
            : []
        )
      : [];

  answerJSON(response, 200, {
    data,
    has_more: false,
    object: "list",
    url: "/v1/balance_transactions",
  });
};

/**
 * The secret key's invoices that match a list request's filters, newest first
 * as Stripe lists them.
 */
const invoicesOf = (
  secretKey: string,
  matches: (invoice: Invoice) => boolean
): Invoice[] =>
  invoices
    .filter(
      (invoice) =>
        invoice.subscription.secretKey === secretKey && matches(invoice)
    )
    .toReversed();

/**
 * The payments of the paid invoices `invoice` names, or of those paid through
 * the payment intent `payment[payment_intent]` names, in one page: publira
 * server reads the payment a renewal was paid through, and a reconciliation
 * asks whether a payment no purchase names paid an invoice. A subscription
 * checkout here starts its subscription without an invoice to pay, so only a
 * renewal's payment is among them.
 */
const listInvoicePayments = (
  request: IncomingMessage,
  response: ServerResponse
): void => {
  const { searchParams } = new URL(request.url ?? "/", origin);
  const invoice = searchParams.get("invoice");
  const paymentIntent = searchParams.get("payment[payment_intent]");
  const status = searchParams.get("status");

  const data = invoicesOf(
    secretKeyOf(request),
    (paid) =>
      paid.status === "paid" &&
      (status === null || status === "paid") &&
      (invoice === null || paid.id === invoice) &&
      (paymentIntent === null || paid.paymentIntent === paymentIntent)
  ).map((paid) => ({
    id: `inpay_${paid.id}`,
    invoice: paid.id,
    is_default: true,
    object: "invoice_payment",
    payment: { payment_intent: paid.paymentIntent, type: "payment_intent" },
    status: "paid",
  }));

  answerJSON(response, 200, {
    data,
    has_more: false,
    object: "list",
    url: "/v1/invoice_payments",
  });
};

/**
 * The invoices of the subscription `subscription` names, in the `status` it
 * names if any, in one page: publira server dates the grace of a past-due
 * subscription from the oldest of those still open.
 */
const listInvoices = (
  request: IncomingMessage,
  response: ServerResponse
): void => {
  const { searchParams } = new URL(request.url ?? "/", origin);
  const subscription = searchParams.get("subscription");
  const status = searchParams.get("status");

  answerJSON(response, 200, {
    data: invoicesOf(
      secretKeyOf(request),
      (invoice) =>
        (subscription === null || invoice.subscription.id === subscription) &&
        (status === null || invoice.status === status)
    ).map(invoiceObject),
    has_more: false,
    object: "list",
    url: "/v1/invoices",
  });
};

/** The body of `POST /refund-events`, as `e2e/src/stripe.ts` sends it. */
interface RefundEventRequest {
  id: string;
}

const isRefundEventRequest = (body: unknown): body is RefundEventRequest =>
  typeof body === "object" &&
  body !== null &&
  "id" in body &&
  typeof body.id === "string" &&
  body.id !== "";

/**
 * Report what has been refunded of the payment intent `id` names so far: sign
 * `charge.refunded` about its charge and deliver it to the secret key's
 * endpoints. An endpoint that refuses it is answered as a 502 with what it
 * said, so a spec fails on the delivery rather than on a refund that never
 * shows.
 */
const reportRefunds = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body: unknown = JSON.parse(await readBody(request));
  const secretKey = secretKeyOf(request);

  if (!isRefundEventRequest(body)) {
    answerError(response, 400, "A refund event needs a payment intent id.");

    return;
  }

  const intent = paymentIntents.get(`${secretKey}\n${body.id}`);

  if (!intent || intent.refunded <= 0) {
    answerError(
      response,
      404,
      `No refund of payment_intent: '${body.id}'`,
      "resource_missing"
    );

    return;
  }

  const deliveries = await deliverEvent(
    secretKey,
    "charge.refunded",
    paymentIntentObject(intent).latest_charge
  );

  const refused = deliveries.find(
    ({ status }) => status < 200 || status >= 300
  );

  if (refused) {
    answerError(
      response,
      502,
      `${refused.url} answered ${refused.status}: ${refused.body}`
    );

    return;
  }

  answerJSON(response, 200, { delivered: deliveries.length });
};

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
type ChangeEvent = [type: string, object: EventObject];

/**
 * Raise the invoice of the subscription's next period and move the
 * subscription on to it, as Stripe does at the end of a period whether or not
 * the invoice is then paid.
 */
const billNextPeriod = (subscription: Subscription): Invoice => {
  const price = prices.get(`${subscription.secretKey}\n${subscription.price}`);
  const periodStart = subscription.currentPeriodEnd;
  const periodEnd = periodAfter(periodStart, price);

  const invoice: Invoice = {
    periodEnd,
    periodStart,
    subscription,
    amount: price?.amount ?? 0,
    created: nowSeconds(),
    currency: price?.currency ?? "",
    id: randomId("in_test_"),
    nextPaymentAttempt: 0,
    paidAt: 0,
    paymentIntent: "",
    status: "open",
  };

  invoices.push(invoice);
  subscription.currentPeriodEnd = periodEnd;

  return invoice;
};

/** The oldest invoice of the subscription still open, or the next period's. */
const openInvoiceOf = (subscription: Subscription): Invoice =>
  invoices.find(
    (invoice) =>
      invoice.subscription === subscription && invoice.status === "open"
  ) ?? billNextPeriod(subscription);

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
const changeSubscription = async (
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

const escapeHTML = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** An amount in the currency's minor unit, as the reader would read it. */
const formatAmount = (amount: number, currency: string): string => {
  const format = new Intl.NumberFormat("en", {
    currency: currency.toUpperCase(),
    style: "currency",
  });

  const digits = format.resolvedOptions().maximumFractionDigits ?? 0;

  return format.format(amount / 10 ** digits);
};

const page = (title: string, body: string): string => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>${escapeHTML(title)}</title>
<main>
${body}
</main>
</html>
`;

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
    paid.subscription = randomId("sub_test_");
    subscriptions.set(`${session.secretKey}\n${paid.subscription}`, {
      canceledAt: 0,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: periodAfter(
        nowSeconds(),
        prices.get(`${session.secretKey}\n${session.subscriptionPrice}`)
      ),
      customer: paid.customer,
      endedAt: 0,
      id: paid.subscription,
      metadata: session.subscriptionMetadata,
      price: session.subscriptionPrice,
      secretKey: session.secretKey,
      status: "active",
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
        page(
          "Webhook refused",
          `<h1>Webhook refused</h1>
<p>${escapeHTML(delivered.url)} answered ${delivered.status}.</p>
<pre>${escapeHTML(delivered.body)}</pre>`
        )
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

  response.writeHead(303, {
    location: session.successURL.replaceAll(
      "{CHECKOUT_SESSION_ID}",
      session.id
    ),
  });
  response.end();
};

/** The page a portal session's `url` names, which leads back to the site. */
const billingPortalPage = (portal: BillingPortalSession): string =>
  page(
    "Billing",
    `<h1>Billing</h1>
<a href="${escapeHTML(portal.returnURL)}">Return to the site</a>`
  );

/** The checkout page a session's `url` names: shown with GET, paid with POST. */
const handleCheckout = async (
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

type Handler = (
  request: IncomingMessage,
  response: ServerResponse
) => Promise<void> | void;

/**
 * The calls that answer one path, by method and path. Each is made under a
 * secret key: Stripe's own under `/v1/`, and the registration of a payment
 * intent, the report of its refunds, and the change of a subscription, which a
 * spec makes on behalf of an account as Stripe's dashboard and Stripe itself
 * would.
 */
const apiRoutes = new Map<string, Handler>([
  ["POST /payment-intents", registerPaymentIntent],
  ["POST /refund-events", reportRefunds],
  ["POST /subscription-changes", changeSubscription],
  ["GET /v1/balance_transactions", listBalanceTransactions],
  ["GET /v1/invoice_payments", listInvoicePayments],
  ["GET /v1/invoices", listInvoices],
  ["POST /v1/billing_portal/sessions", createBillingPortalSession],
  ["POST /v1/checkout/sessions", createCheckoutSession],
  ["POST /v1/coupons", createCoupon],
  ["POST /v1/prices", createPrice],
  ["GET /v1/refunds", listRefunds],
  ["POST /v1/refunds", createRefund],
  ["POST /v1/webhook_endpoints", createWebhookEndpoint],
]);

/** The page a portal session's `url` names, shown with GET. */
const showBillingPortal = (
  id: string,
  _request: IncomingMessage,
  response: ServerResponse
): void => {
  const portal = portals.get(id);

  if (!portal) {
    answer(response, 404, "text/plain", "no such billing portal session");

    return;
  }

  answer(response, 200, "text/html; charset=utf-8", billingPortalPage(portal));
};

/**
 * The calls that answer a path naming one record, by method and the pattern
 * that captures its id.
 */
const recordRoutes: [
  string,
  RegExp,
  (id: string, request: IncomingMessage, response: ServerResponse) => void,
][] = [
  ["GET", /^\/v1\/payment_intents\/(?<id>[^/]+)$/u, getPaymentIntent],
  ["GET", /^\/v1\/prices\/(?<id>[^/]+)$/u, getPrice],
  ["GET", /^\/v1\/checkout\/sessions\/(?<id>[^/]+)$/u, getCheckoutSession],
  [
    "POST",
    /^\/v1\/checkout\/sessions\/(?<id>[^/]+)\/expire$/u,
    expireCheckoutSession,
  ],
  ["GET", /^\/v1\/subscriptions\/(?<id>[^/]+)$/u, getSubscription],
  ["GET", /^\/billing\/(?<id>[^/]+)$/u, showBillingPortal],
];

const handle = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const { pathname } = new URL(request.url ?? "/", origin);

  if (request.method === "GET" && pathname === "/readyz") {
    answerJSON(response, 200, { status: "ok" });

    return;
  }

  const route = apiRoutes.get(`${request.method} ${pathname}`);

  if ((route || pathname.startsWith("/v1/")) && !secretKeyOf(request)) {
    answerError(response, 401, "You did not provide an API key.");

    return;
  }

  if (route) {
    await route(request, response);

    return;
  }

  for (const [method, pattern, answerRecord] of recordRoutes) {
    const id = pattern.exec(pathname)?.groups?.id;

    if (id && request.method === method) {
      answerRecord(id, request, response);

      return;
    }
  }

  const checkout = /^\/checkout\/(?<id>[^/]+)$/u.exec(pathname)?.groups?.id;

  if (checkout) {
    await handleCheckout(checkout, request, response);

    return;
  }

  answer(response, 404, "text/plain", "not found");
};

createServer(async (request, response) => {
  try {
    await handle(request, response);
  } catch (error) {
    answer(response, 500, "text/plain", String(error));
  }
}).listen(port, "127.0.0.1");
