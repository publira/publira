/**
 * Stands in for PayPay during an E2E run: the Open Payment API calls publira
 * server makes to start a checkout and to read the payment back, the web page
 * a reader pays on, and the notification that reports the payment.
 *
 * publira server reaches the API through `PUBLIRA_PAYPAY_API_URL`, which
 * `e2e/scripts/lib.sh` points here for production and sandbox keys alike. A
 * spec first registers the tenant's API key, its secret, its merchant ID, and the
 * storefront's webhook URL with `POST /merchants`, a call of the stand-in's
 * own standing for PayPay for Developers, where a merchant is issued its key
 * and sets where PayPay notifies it. Every call of the API is then checked as
 * PayPay checks it: its `Authorization` header has to be the HMAC of the
 * request under the key's secret, and `X-ASSUME-MERCHANT` the key's merchant.
 *
 * `POST /v2/codes` answers a code whose `url` is `GET /codes/:id` here, which
 * names what is sold and its price. **Pay** completes the payment, notifies
 * the merchant's webhook URL of it as PayPay does, with a body naming the
 * `merchantPaymentId` and nothing anyone could not have sent, and sends the
 * reader on to the code's `redirectUrl` once the storefront has accepted the
 * notification. `GET /v2/codes/payments/:merchantPaymentId` answers the
 * payment, which is what the server trusts rather than the notification.
 *
 * Everything is kept in memory and by API key, so a suite that starts over on
 * a stack that already ran it registers a key of its own.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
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
  parseJSON,
  post,
  readBody,
  readJSON,
  redirect,
  refusedPage,
} from "@publira/emulators-shared/stand-in";

const port = portFromEnv("PUBLIRA_E2E_PAYPAY_PORT");
const origin = `http://127.0.0.1:${port}`;

/** How long a code can be paid after it is made. */
const CODE_VALIDITY_SECONDS = 5 * 60;

/** How far a request's epoch may be from now, as PayPay allows. */
const CLOCK_SKEW_SECONDS = 2 * 60;

interface Merchant {
  apiSecret: string;
  merchantId: string;
  webhookURL: string;
}

interface Payment {
  amount: number;
  /** Unix seconds; when the payment was made, or 0 while it is not. */
  acceptedAt: number;
  apiKey: string;
  codeId: string;
  description: string;
  /** Unix seconds; when the code stops being payable. */
  expiryDate: number;
  merchantPaymentId: string;
  paymentId: string;
  redirectUrl: string;
  requestedAt: number;
  status: "COMPLETED" | "CREATED";
}

const merchants = new Map<string, Merchant>();

/** Payments by API key and merchantPaymentId. */
const payments = new Map<string, Payment>();

/** The payment of each code, by code id. */
const codes = new Map<string, Payment>();

const nowSeconds = (): number =>
  Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

const randomDigits = (): string =>
  BigInt(`0x${randomBytes(8).toString("hex")}`)
    .toString()
    .padStart(19, "0");

/** PayPay's answer: every one is an envelope of a result and its data. */
const answerResult = <Data>(
  response: ServerResponse,
  status: number,
  code: string,
  data: Data | null = null
): void =>
  answerJSON(response, status, {
    data,
    resultInfo: { code, codeId: "", message: code },
  });

/** The Base64 MD5 of a request's content type and body. */
const bodyHash = (contentType: string, body: string): string =>
  // oxlint-disable-next-line sonarjs/hashing -- the digest PayPay's signature is defined over, not a protection of its own
  createHash("md5").update(contentType).update(body).digest("base64");

/**
 * The Authorization header PayPay expects of a request: an HMAC-SHA256 under
 * the secret of its path, method, nonce, epoch, content type, and the Base64
 * MD5 of its content type and body, as PayPay's documentation spells it.
 */
const authorization = (
  apiKey: string,
  apiSecret: string,
  method: string,
  path: string,
  nonce: string,
  epoch: string,
  contentType: string,
  body: string
): string => {
  const kind = body === "" ? "empty" : contentType;

  const hash = body === "" ? "empty" : bodyHash(contentType, body);

  const signature = createHmac("sha256", apiSecret)
    .update([path, method, nonce, epoch, kind, hash].join("\n"))
    .digest("base64");

  return `hmac OPA-Auth:${[apiKey, signature, nonce, epoch, hash].join(":")}`;
};

/**
 * The API key a call is authenticated as, and its body, or `null` once the
 * call has been answered as unauthorized.
 */
const authenticate = async (
  request: IncomingMessage,
  response: ServerResponse,
  path: string
): Promise<{ apiKey: string; body: string } | null> => {
  const body = await readBody(request);
  const header = request.headers.authorization ?? "";

  const [apiKey = "", , nonce = "", epoch = ""] = header
    .replace(/^hmac OPA-Auth:/u, "")
    .split(":");

  const merchant = merchants.get(apiKey);

  if (
    !merchant ||
    !header.startsWith("hmac OPA-Auth:") ||
    request.headers["x-assume-merchant"] !== merchant.merchantId ||
    Math.abs(nowSeconds() - Number(epoch)) > CLOCK_SKEW_SECONDS ||
    authorization(
      apiKey,
      merchant.apiSecret,
      request.method ?? "",
      path,
      nonce,
      epoch,
      request.headers["content-type"] ?? "",
      body
    ) !== header
  ) {
    answerResult(response, 401, "UNAUTHORIZED");

    return null;
  }

  return { apiKey, body };
};

/** The body of `POST /merchants`, as `e2e/src/paypay.ts` sends it. */
interface MerchantRequest {
  apiKey: string;
  apiSecret: string;
  merchantId: string;
  webhookURL: string;
}

const isMerchantRequest = (body: unknown): body is MerchantRequest =>
  isObject(body) &&
  "apiKey" in body &&
  isString(body.apiKey) &&
  "apiSecret" in body &&
  isString(body.apiSecret) &&
  "merchantId" in body &&
  isString(body.merchantId) &&
  "webhookURL" in body &&
  isString(body.webhookURL);

/** Register a merchant's key and where it is notified. */
const registerMerchant = async (
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const body = await readJSON(request, isMerchantRequest);

  if (!body) {
    answerResult(response, 400, "INVALID_PARAMS");

    return;
  }

  merchants.set(body.apiKey, {
    apiSecret: body.apiSecret,
    merchantId: body.merchantId,
    webhookURL: body.webhookURL,
  });
  answerJSON(response, 200, { status: "ok" });
};

const codeObject = (payment: Payment) => ({
  amount: { amount: payment.amount, currency: "JPY" },
  codeId: payment.codeId,
  codeType: "ORDER_QR",
  deeplink: `paypay://payment?link_key=${payment.codeId}`,
  expiryDate: payment.expiryDate,
  isAuthorization: false,
  merchantPaymentId: payment.merchantPaymentId,
  orderDescription: payment.description,
  redirectType: "WEB_LINK",
  redirectUrl: payment.redirectUrl,
  requestedAt: payment.requestedAt,
  url: `${origin}/codes/${payment.codeId}`,
});

const paymentObject = (payment: Payment) => ({
  acceptedAt: payment.acceptedAt,
  amount: { amount: payment.amount, currency: "JPY" },
  expiresAt: payment.expiryDate,
  merchantPaymentId: payment.merchantPaymentId,
  orderDescription: payment.description,
  paymentId: payment.paymentId,
  refunds: { data: [] },
  requestedAt: payment.requestedAt,
  status: payment.status,
});

/** The body of `POST /v2/codes`, as publira server sends it. */
interface CodeRequest {
  amount: { amount: number; currency: "JPY" };
  codeType: "ORDER_QR";
  merchantPaymentId: string;
  orderDescription: string;
  redirectUrl: string;
  requestedAt?: number;
}

/** Whether `value` is an amount of yen as the API carries one. */
const isYen = (value: unknown): value is CodeRequest["amount"] =>
  isObject(value) &&
  "amount" in value &&
  typeof value.amount === "number" &&
  value.amount > 0 &&
  "currency" in value &&
  value.currency === "JPY";

const isCodeRequest = (body: unknown): body is CodeRequest =>
  isObject(body) &&
  "merchantPaymentId" in body &&
  isString(body.merchantPaymentId) &&
  /^[A-Za-z0-9_-]{1,64}$/u.test(body.merchantPaymentId) &&
  "codeType" in body &&
  body.codeType === "ORDER_QR" &&
  "amount" in body &&
  isYen(body.amount) &&
  "orderDescription" in body &&
  isString(body.orderDescription) &&
  "redirectUrl" in body &&
  isString(body.redirectUrl) &&
  (!("requestedAt" in body) || typeof body.requestedAt === "number");

const createCode = (
  response: ServerResponse,
  apiKey: string,
  raw: string
): void => {
  const body = parseJSON(raw, isCodeRequest);

  if (!body) {
    answerResult(response, 400, "INVALID_PARAMS");

    return;
  }

  const { merchantPaymentId } = body;
  const held = payments.get(`${apiKey}\n${merchantPaymentId}`);

  // A code asked for again under the same merchantPaymentId is the one first
  // made, as the provider's own fake answers it.
  if (held) {
    answerResult(response, 201, "SUCCESS", codeObject(held));

    return;
  }

  const payment: Payment = {
    apiKey,
    merchantPaymentId,
    acceptedAt: 0,
    amount: body.amount.amount,
    codeId: `04-${randomDigits()}`,
    description: body.orderDescription,
    expiryDate: nowSeconds() + CODE_VALIDITY_SECONDS,
    paymentId: "",
    redirectUrl: body.redirectUrl,
    requestedAt: body.requestedAt ?? 0,
    status: "CREATED",
  };

  payments.set(`${apiKey}\n${merchantPaymentId}`, payment);
  codes.set(payment.codeId, payment);
  answerResult(response, 201, "SUCCESS", codeObject(payment));
};

/**
 * A payment's details. A code that expired unpaid is one PayPay no longer
 * holds a payment of.
 */
const getPayment = (
  response: ServerResponse,
  apiKey: string,
  merchantPaymentId: string
): void => {
  const payment = payments.get(`${apiKey}\n${merchantPaymentId}`);

  if (
    !payment ||
    (payment.status === "CREATED" && nowSeconds() >= payment.expiryDate)
  ) {
    answerResult(response, 400, "DYNAMIC_QR_PAYMENT_NOT_FOUND");

    return;
  }

  answerResult(response, 200, "SUCCESS", paymentObject(payment));
};

const codePage = (payment: Payment): string =>
  page(
    "PayPay",
    `<h1>${escapeHTML(payment.description)}</h1>
<p>${escapeHTML(formatYen(payment.amount))}</p>
<form method="post" action="/codes/${escapeHTML(payment.codeId)}">
  <button type="submit">Pay</button>
</form>`
  );

/**
 * Pay the code: complete its payment, notify the merchant, and send the
 * reader to the code's redirect URL. A notification the storefront refuses
 * stops here with what it answered.
 */
const pay = async (
  payment: Payment,
  response: ServerResponse
): Promise<void> => {
  payment.status = "COMPLETED";
  payment.acceptedAt = nowSeconds();
  payment.paymentId = randomDigits();

  const merchant = merchants.get(payment.apiKey);

  if (merchant) {
    const delivered = await post(
      merchant.webhookURL,
      JSON.stringify({
        merch_id: merchant.merchantId,
        merchant_order_id: payment.merchantPaymentId,
        notification_type: "Transaction",
        order_amount: String(payment.amount),
        order_id: payment.paymentId,
        paid_at: Temporal.Now.instant().toString(),
        state: "COMPLETED",
      })
    );

    if (delivered.status < 200 || delivered.status >= 300) {
      answer(
        response,
        502,
        "text/html; charset=utf-8",
        refusedPage(merchant.webhookURL, delivered.status, delivered.body)
      );

      return;
    }
  }

  redirect(response, payment.redirectUrl);
};

/** The page a code's `url` names: shown with GET, paid with POST. */
const handleCode = async (
  id: string,
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> => {
  const payment = codes.get(id);

  if (!payment) {
    answer(response, 404, "text/plain", "no such code");

    return;
  }

  if (payment.status !== "CREATED" || nowSeconds() >= payment.expiryDate) {
    answer(response, 410, "text/plain", "the code can no longer be paid");

    return;
  }

  if (request.method === "GET") {
    answer(response, 200, "text/html; charset=utf-8", codePage(payment));

    return;
  }

  if (request.method === "POST") {
    await pay(payment, response);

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

  if (request.method === "POST" && pathname === "/merchants") {
    await registerMerchant(request, response);

    return;
  }

  const code = /^\/codes\/(?<id>[^/]+)$/u.exec(pathname)?.groups?.id;

  if (code) {
    await handleCode(code, request, response);

    return;
  }

  if (!pathname.startsWith("/v2/")) {
    answer(response, 404, "text/plain", "not found");

    return;
  }

  const authenticated = await authenticate(request, response, pathname);

  if (!authenticated) {
    return;
  }

  if (request.method === "POST" && pathname === "/v2/codes") {
    createCode(response, authenticated.apiKey, authenticated.body);

    return;
  }

  const payment = /^\/v2\/codes\/payments\/(?<id>[^/]+)$/u.exec(pathname)
    ?.groups?.id;

  if (request.method === "GET" && payment) {
    getPayment(response, authenticated.apiKey, payment);

    return;
  }

  answerResult(response, 404, "RESOURCE_NOT_FOUND");
};

createServer(async (request, response) => {
  try {
    await handle(request, response);
  } catch (error) {
    answer(response, 500, "text/plain", String(error));
  }
}).listen(port, "127.0.0.1");
