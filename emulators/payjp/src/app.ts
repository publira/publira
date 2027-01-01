/**
 * Stands in for PAY.JP during an E2E run: the API calls publira server makes
 * to start a checkout and to read back what paid for it, the hosted page a
 * reader pays on, and the notification that reports the payment.
 *
 * publira server reaches the API through `PUBLIRA_PAYJP_API_URL`, which
 * `e2e/scripts/lib.sh` points here, under the secret key the tenant stored,
 * sent as a bearer token. A spec first registers the storefront's webhook URL under that
 * key with `POST /webhooks`, a call of the stand-in's own standing for the
 * account settings of PAY.JP's dashboard, and stores the webhook token the
 * answer carries beside the key. `POST /v2/checkout/sessions` then answers a
 * Checkout Session whose `url` is `GET /checkout/:id` here, which names what is
 * sold and at what price, with **Pay** and a **Cancel** link back to the
 * session's cancel URL. Paying makes a payment flow that succeeded, delivers
 * `checkout.session.completed` to every URL the key registered, carrying the
 * account's webhook token in `X-Payjp-Webhook-Token` as PAY.JP does, and sends
 * the reader on to the session's success URL once the storefront has accepted
 * it. `GET /v2/checkout/sessions/:id` and `GET /v2/payment_flows/:id` answer
 * what the server reads back on receiving the notification.
 *
 * Everything is kept in memory and by secret key, as each PAY.JP account keeps
 * its own, so a suite that starts over on a stack that already ran it uses a
 * secret key of its own. A key that starts `sk_live_` takes live payments, and
 * any other a test one.
 */
import { randomBytes } from "node:crypto";

import {
  formatYen,
  isObject,
  isRefused,
  isString,
  page,
  parseJSON,
  post,
  refusedPage,
  standIn,
} from "@publira/emulator-shared/stand-in";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { html } from "hono/html";
import type { ContentfulStatusCode } from "hono/utils/http-status";

interface Account {
  /** What every notification to the account's URLs carries. */
  token: string;
  urls: Set<string>;
}

interface LineItem {
  amount: number;
  name: string;
}

interface CheckoutSession {
  amount: number;
  cancelURL: string;
  createdAt: string;
  id: string;
  lineItems: LineItem[];
  livemode: boolean;
  metadata: Record<string, string>;
  /** The payment flow that paid for it; empty until it is paid. */
  paymentFlow: string;
  secretKey: string;
  status: "complete" | "open";
  successURL: string;
}

interface PaymentFlow {
  amount: number;
  createdAt: string;
  id: string;
  livemode: boolean;
}

const randomId = (prefix: string): string =>
  `${prefix}${randomBytes(12).toString("hex")}`;

/** Now, as PAY.JP writes an instant. */
const now = (): string => Temporal.Now.instant().toString();

/** PAY.JP's error shape, RFC 9457 problem details. */
const answerError = <AppEnv extends PayjpEnv>(
  c: Context<AppEnv>,
  status: ContentfulStatusCode,
  problem: string
) =>
  c.json(
    { status, detail: problem, title: problem, type: "about:blank" },
    status
  );

const sessionObject = (origin: string, session: CheckoutSession) => ({
  amount_subtotal: session.amount,
  amount_total: session.amount,
  cancel_url: session.cancelURL,
  created_at: session.createdAt,
  currency: "jpy",
  id: session.id,
  livemode: session.livemode,
  locale: "auto",
  metadata: session.metadata,
  mode: "payment",
  object: "checkout.session",
  payment_flow_id: session.paymentFlow || null,
  payment_method_types: ["card"],
  status: session.status,
  submit_type: "auto",
  success_url: session.successURL,
  ui_mode: "hosted",
  updated_at: session.createdAt,
  url: `${origin}/checkout/${session.id}`,
});

const paymentFlowObject = (flow: PaymentFlow) => ({
  amount: flow.amount,
  amount_received: flow.amount,
  capture_method: "automatic",
  client_secret: `${flow.id}_secret`,
  created_at: flow.createdAt,
  currency: "jpy",
  id: flow.id,
  livemode: flow.livemode,
  metadata: {},
  object: "payment_flow",
  payment_method_types: ["card"],
  status: "succeeded",
  updated_at: flow.createdAt,
});

/** The body of `POST /webhooks`, as `e2e/src/payjp.ts` sends it. */
interface WebhookRequest {
  url: string;
}

const isWebhookRequest = (body: unknown): body is WebhookRequest =>
  isObject(body) && "url" in body && isString(body.url);

/** One line item of a request to create a session, priced inline. */
interface LineItemRequest {
  price_data: { product_data: { name: string }; unit_amount: number };
}

const isLineItemRequest = (item: unknown): item is LineItemRequest =>
  isObject(item) &&
  "price_data" in item &&
  isObject(item.price_data) &&
  "unit_amount" in item.price_data &&
  typeof item.price_data.unit_amount === "number" &&
  "product_data" in item.price_data &&
  isObject(item.price_data.product_data) &&
  "name" in item.price_data.product_data &&
  isString(item.price_data.product_data.name);

const isMetadata = (value: unknown): value is Record<string, string> =>
  isObject(value) && Object.values(value).every(isString);

/** The body of `POST /v2/checkout/sessions`, as publira server sends it. */
interface CheckoutSessionRequest {
  cancel_url: string;
  line_items: LineItemRequest[];
  metadata?: Record<string, string>;
  success_url: string;
}

const isCheckoutSessionRequest = (
  body: unknown
): body is CheckoutSessionRequest =>
  isObject(body) &&
  "line_items" in body &&
  Array.isArray(body.line_items) &&
  body.line_items.length > 0 &&
  body.line_items.every(isLineItemRequest) &&
  "success_url" in body &&
  isString(body.success_url) &&
  "cancel_url" in body &&
  isString(body.cancel_url) &&
  (!("metadata" in body) || isMetadata(body.metadata));

/**
 * What the session sells: the one item by its name, or several under a
 * count, each with its own price.
 */
const itemsHTML = ({ lineItems }: CheckoutSession) => {
  const [first] = lineItems;

  if (lineItems.length === 1 && first) {
    return html`<h1>${first.name}</h1>`;
  }

  return html`<h1>${lineItems.length} items</h1>
    <ul>
      ${lineItems.map(({ amount, name }) => html`<li>${name} ${formatYen(amount)}</li>`)}
    </ul>`;
};

const checkoutPage = (session: CheckoutSession) =>
  page(
    "PAY.JP Checkout",
    html`${itemsHTML(session)}
      <p>${formatYen(session.amount)}</p>
      <form method="post" action="/checkout/${session.id}">
        <button type="submit">Pay</button>
      </form>
      <a href="${session.cancelURL}">Cancel</a>`
  );

interface PayjpEnv {
  Variables: {
    /** The secret key a call of the API is made under. */
    secretKey: string;
    /** The session whose page a call is about. */
    session: CheckoutSession;
  };
}

/** Take the secret key a call is made under, and refuse a call without one. */
const underSecretKey = createMiddleware<PayjpEnv>(async (c, next) => {
  const secretKey = /^Bearer (?<key>sk_\S+)$/u.exec(
    c.req.header("authorization") ?? ""
  )?.groups?.key;

  if (!secretKey) {
    return answerError(c, 401, "Invalid API key");
  }

  c.set("secretKey", secretKey);

  return await next();
});

/** A stand-in that is reached at `origin` and holds nothing yet. */
export const createApp = (origin: string) => {
  const accounts = new Map<string, Account>();
  const sessions = new Map<string, CheckoutSession>();

  /** Payment flows by secret key and id. */
  const paymentFlows = new Map<string, PaymentFlow>();

  /** The session each secret key's idempotency key made. */
  const idempotent = new Map<string, string>();

  const accountOf = (secretKey: string): Account => {
    let account = accounts.get(secretKey);

    if (!account) {
      account = { token: randomId("whook_"), urls: new Set() };
      accounts.set(secretKey, account);
    }

    return account;
  };

  /** Take the session whose page the path names, which shows while it is open. */
  const payableSession = createMiddleware<PayjpEnv>(async (c, next) => {
    const session = sessions.get(c.req.param("id") ?? "");

    if (!session) {
      return c.text("no such checkout session", 404);
    }

    if (session.status !== "open") {
      return c.text("the checkout session is complete", 410);
    }

    c.set("session", session);

    return await next();
  });

  return standIn<PayjpEnv>()
    .get("/checkout/:id", payableSession, (c) =>
      c.html(checkoutPage(c.var.session))
    )
    /**
     * Pay for the session: make the payment flow that paid it, complete it,
     * deliver `checkout.session.completed` to the secret key's URLs, and
     * send the reader to the success URL. A delivery the storefront refuses
     * stops here with what it answered.
     */
    .post("/checkout/:id", payableSession, async (c) => {
      const { session } = c.var;

      const flow: PaymentFlow = {
        amount: session.amount,
        createdAt: now(),
        id: randomId("pfw_"),
        livemode: session.livemode,
      };

      paymentFlows.set(`${session.secretKey}\n${flow.id}`, flow);
      session.paymentFlow = flow.id;
      session.status = "complete";

      const account = accountOf(session.secretKey);

      const payload = JSON.stringify({
        created_at: now(),
        data: { id: session.id, object: "checkout.session" },
        id: randomId("evnt_"),
        livemode: session.livemode,
        object: "event",
        type: "checkout.session.completed",
      });

      for (const url of account.urls) {
        // oxlint-disable-next-line no-await-in-loop -- a refusal stops the reader at the URL that refused, as the page shows
        const delivered = await post(url, payload, {
          "x-payjp-webhook-token": account.token,
        });

        if (isRefused(delivered)) {
          return c.html(refusedPage(url, delivered), 502);
        }
      }

      return c.redirect(session.successURL, 303);
    })
    .all("/checkout/:id", payableSession, (c) =>
      c.text("method not allowed", 405)
    )
    // Every call but the page's is the API's, one it does not have included.
    .use(underSecretKey)
    .notFound((c) => answerError(c, 404, "Not found"))
    /** Register the URL the request names under its secret key. */
    .post("/webhooks", async (c) => {
      const body = parseJSON(await c.req.text(), isWebhookRequest);

      if (!body) {
        return answerError(c, 400, "url is required");
      }

      const account = accountOf(c.var.secretKey);
      account.urls.add(body.url);

      return c.json({ token: account.token });
    })
    .post("/v2/checkout/sessions", async (c) => {
      const { secretKey } = c.var;
      const idempotencyKey = c.req.header("idempotency-key") ?? "";
      const replayKey = `${secretKey}\n${idempotencyKey}`;
      const replayed = sessions.get(idempotent.get(replayKey) ?? "");

      if (replayed) {
        return c.json(sessionObject(origin, replayed));
      }

      const body = parseJSON(await c.req.text(), isCheckoutSessionRequest);

      if (!body) {
        return answerError(c, 400, "the session names no line item or no URL");
      }

      const lineItems = body.line_items.map(({ price_data: price }) => ({
        amount: price.unit_amount,
        name: price.product_data.name,
      }));

      const session: CheckoutSession = {
        lineItems,
        secretKey,
        amount: lineItems.reduce((total, { amount }) => total + amount, 0),
        cancelURL: body.cancel_url,
        createdAt: now(),
        id: randomId("cs_"),
        livemode: secretKey.startsWith("sk_live_"),
        metadata: { ...body.metadata },
        paymentFlow: "",
        status: "open",
        successURL: body.success_url,
      };

      sessions.set(session.id, session);

      if (idempotencyKey) {
        idempotent.set(replayKey, session.id);
      }

      return c.json(sessionObject(origin, session));
    })
    .get("/v2/checkout/sessions/:id", (c) => {
      const session = sessions.get(c.req.param("id"));

      return session?.secretKey === c.var.secretKey
        ? c.json(sessionObject(origin, session))
        : answerError(c, 404, "No such checkout session");
    })
    .get("/v2/payment_flows/:id", (c) => {
      const flow = paymentFlows.get(`${c.var.secretKey}\n${c.req.param("id")}`);

      return flow
        ? c.json(paymentFlowObject(flow))
        : answerError(c, 404, "No such payment flow");
    });
};
