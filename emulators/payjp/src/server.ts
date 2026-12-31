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
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  answer,
  answerJSON,
  escapeHTML,
  formatYen,
  page,
  portFromEnv,
  isObject,
  isString,
  post,
  readJSON,
  redirect,
  refusedPage,
} from "@publira/emulators-shared/stand-in";

const port = portFromEnv("PUBLIRA_E2E_PAYJP_PORT");
const origin = `http://127.0.0.1:${port}`;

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

const accounts = new Map<string, Account>();
const sessions = new Map<string, CheckoutSession>();

/** Payment flows by secret key and id. */
const paymentFlows = new Map<string, PaymentFlow>();

/** The session each secret key's idempotency key made. */
const idempotent = new Map<string, string>();

const randomId = (prefix: string): string =>
  `${prefix}${randomBytes(12).toString("hex")}`;

/** Now, as PAY.JP writes an instant. */
const now = (): string => Temporal.Now.instant().toString();

const accountOf = (secretKey: string): Account => {
  let account = accounts.get(secretKey);

  if (!account) {
    account = { token: randomId("whook_"), urls: new Set() };
    accounts.set(secretKey, account);
  }

  return account;
};

/** The secret key a call of the API is made under. */
const secretKeyOf = (request: IncomingMessage): string =>
  /^Bearer (?<key>sk_\S+)$/u.exec(request.headers.authorization ?? "")?.groups
    ?.key ?? "";

/** PAY.JP's error shape, RFC 9457 problem details. */
const answerError = (
  response: ServerResponse,
  code: number,
  problem: string
): void =>
  answerJSON(response, code, {
    detail: problem,
    status: code,
    title: problem,
    type: "about:blank",
  });

const sessionObject = (session: CheckoutSession) => ({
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

/** Register the URL the request names under its secret key. */
const registerWebhook = async (
  request: IncomingMessage,
  response: ServerResponse,
  secretKey: string
): Promise<void> => {
  const body = await readJSON(request, isWebhookRequest);

  if (!body) {
    answerError(response, 400, "url is required");

    return;
  }

  const account = accountOf(secretKey);
  account.urls.add(body.url);
  answerJSON(response, 200, { token: account.token });
};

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

const createCheckoutSession = async (
  request: IncomingMessage,
  response: ServerResponse,
  secretKey: string
): Promise<void> => {
  const replayKey = `${secretKey}\n${request.headers["idempotency-key"] ?? ""}`;
  const replayed = sessions.get(idempotent.get(replayKey) ?? "");

  if (replayed) {
    answerJSON(response, 200, sessionObject(replayed));

    return;
  }

  const body = await readJSON(request, isCheckoutSessionRequest);

  if (!body) {
    answerError(response, 400, "the session names no line item or no URL");

    return;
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

  if (request.headers["idempotency-key"]) {
    idempotent.set(replayKey, session.id);
  }

  answerJSON(response, 200, sessionObject(session));
};

const getCheckoutSession = (
  response: ServerResponse,
  secretKey: string,
  id: string
): void => {
  const session = sessions.get(id);

  if (session?.secretKey !== secretKey) {
    answerError(response, 404, "No such checkout session");

    return;
  }

  answerJSON(response, 200, sessionObject(session));
};

const getPaymentFlow = (
  response: ServerResponse,
  secretKey: string,
  id: string
): void => {
  const flow = paymentFlows.get(`${secretKey}\n${id}`);

  if (!flow) {
    answerError(response, 404, "No such payment flow");

    return;
  }

  answerJSON(response, 200, paymentFlowObject(flow));
};

/**
 * What the session sells: the one item by its name, or several under a
 * count, each with its own price.
 */
const itemsHTML = (session: CheckoutSession): string => {
  const [first] = session.lineItems;

  if (session.lineItems.length === 1 && first) {
    return `<h1>${escapeHTML(first.name)}</h1>`;
  }

  const items = session.lineItems
    .map(
      ({ amount, name }) =>
        `<li>${escapeHTML(name)} ${escapeHTML(formatYen(amount))}</li>`
    )
    .join("\n");

  return `<h1>${session.lineItems.length} items</h1>
<ul>
${items}
</ul>`;
};

const checkoutPage = (session: CheckoutSession): string =>
  page(
    "PAY.JP Checkout",
    `${itemsHTML(session)}
<p>${escapeHTML(formatYen(session.amount))}</p>
<form method="post" action="/checkout/${escapeHTML(session.id)}">
  <button type="submit">Pay</button>
</form>
<a href="${escapeHTML(session.cancelURL)}">Cancel</a>`
  );

/**
 * Pay for the session: make the payment flow that paid it, complete it,
 * deliver `checkout.session.completed` to the secret key's URLs, and send the
 * reader to the success URL. A delivery the storefront refuses stops here
 * with what it answered.
 */
const pay = async (
  session: CheckoutSession,
  response: ServerResponse
): Promise<void> => {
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

    if (delivered.status < 200 || delivered.status >= 300) {
      answer(
        response,
        502,
        "text/html; charset=utf-8",
        refusedPage(url, delivered.status, delivered.body)
      );

      return;
    }
  }

  redirect(response, session.successURL);
};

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

const handle = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const { pathname } = new URL(request.url ?? "/", origin);

  if (request.method === "GET" && pathname === "/readyz") {
    answerJSON(response, 200, { status: "ok" });

    return;
  }

  const checkout = /^\/checkout\/(?<id>[^/]+)$/u.exec(pathname)?.groups?.id;

  if (checkout) {
    await handleCheckout(checkout, request, response);

    return;
  }

  const secretKey = secretKeyOf(request);

  if (!secretKey) {
    answerError(response, 401, "Invalid API key");

    return;
  }

  const route = `${request.method} ${pathname}`;

  if (route === "POST /webhooks") {
    await registerWebhook(request, response, secretKey);

    return;
  }

  if (route === "POST /v2/checkout/sessions") {
    await createCheckoutSession(request, response, secretKey);

    return;
  }

  const session = /^GET \/v2\/checkout\/sessions\/(?<id>[^/]+)$/u.exec(route)
    ?.groups?.id;

  if (session) {
    getCheckoutSession(response, secretKey, session);

    return;
  }

  const flow = /^GET \/v2\/payment_flows\/(?<id>[^/]+)$/u.exec(route)?.groups
    ?.id;

  if (flow) {
    getPaymentFlow(response, secretKey, flow);

    return;
  }

  answerError(response, 404, "Not found");
};

createServer(async (request, response) => {
  try {
    await handle(request, response);
  } catch (error) {
    answer(response, 500, "text/plain", String(error));
  }
}).listen(port, "127.0.0.1");
