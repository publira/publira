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

interface PaypayEnv {
  Variables: {
    /** The API key a call is authenticated as. */
    apiKey: string;
    /** The payment of the code whose page a call is about. */
    payment: Payment;
  };
}

const nowSeconds = (): number =>
  Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

const randomDigits = (): string =>
  BigInt(`0x${randomBytes(8).toString("hex")}`)
    .toString()
    .padStart(19, "0");

/** PayPay's answer: every one is an envelope of a result and its data. */
const answerResult = <Data, AppEnv extends PaypayEnv>(
  c: Context<AppEnv>,
  status: ContentfulStatusCode,
  code: string,
  data: Data | null = null
) => c.json({ data, resultInfo: { code, codeId: "", message: code } }, status);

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

const codeObject = (origin: string, payment: Payment) => ({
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

const codePage = (payment: Payment) =>
  page(
    "PayPay",
    html`<h1>${payment.description}</h1>
      <p>${formatYen(payment.amount)}</p>
      <form method="post" action="/codes/${payment.codeId}">
        <button type="submit">Pay</button>
      </form>`
  );

/** A stand-in that is reached at `origin` and holds nothing yet. */
export const createApp = (origin: string) => {
  const merchants = new Map<string, Merchant>();

  /** Payments by API key and merchantPaymentId. */
  const payments = new Map<string, Payment>();

  /** The payment of each code, by code id. */
  const codes = new Map<string, Payment>();

  /** Take the API key a call is signed with, and refuse any other call. */
  const authenticated = createMiddleware<PaypayEnv>(async (c, next) => {
    const header = c.req.header("authorization") ?? "";

    const [apiKey = "", , nonce = "", epoch = ""] = header
      .replace(/^hmac OPA-Auth:/u, "")
      .split(":");

    const merchant = merchants.get(apiKey);

    if (
      !merchant ||
      !header.startsWith("hmac OPA-Auth:") ||
      c.req.header("x-assume-merchant") !== merchant.merchantId ||
      Math.abs(nowSeconds() - Number(epoch)) > CLOCK_SKEW_SECONDS ||
      authorization(
        apiKey,
        merchant.apiSecret,
        c.req.method,
        new URL(c.req.url).pathname,
        nonce,
        epoch,
        c.req.header("content-type") ?? "",
        await c.req.text()
      ) !== header
    ) {
      return answerResult(c, 401, "UNAUTHORIZED");
    }

    c.set("apiKey", apiKey);

    return await next();
  });

  /** Take the payment of the code whose page the path names, while it can be paid. */
  const payableCode = createMiddleware<PaypayEnv>(async (c, next) => {
    const payment = codes.get(c.req.param("id") ?? "");

    if (!payment) {
      return c.text("no such code", 404);
    }

    if (payment.status !== "CREATED" || nowSeconds() >= payment.expiryDate) {
      return c.text("the code can no longer be paid", 410);
    }

    c.set("payment", payment);

    return await next();
  });

  return standIn<PaypayEnv>()
    /** Register a merchant's key and where it is notified. */
    .post("/merchants", async (c) => {
      const body = parseJSON(await c.req.text(), isMerchantRequest);

      if (!body) {
        return answerResult(c, 400, "INVALID_PARAMS");
      }

      merchants.set(body.apiKey, {
        apiSecret: body.apiSecret,
        merchantId: body.merchantId,
        webhookURL: body.webhookURL,
      });

      return c.json({ status: "ok" });
    })
    .get("/codes/:id", payableCode, (c) => c.html(codePage(c.var.payment)))
    /**
     * Pay the code: complete its payment, notify the merchant, and send the
     * reader to the code's redirect URL. A notification the storefront
     * refuses stops here with what it answered.
     */
    .post("/codes/:id", payableCode, async (c) => {
      const { payment } = c.var;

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

        if (isRefused(delivered)) {
          return c.html(refusedPage(merchant.webhookURL, delivered), 502);
        }
      }

      return c.redirect(payment.redirectUrl, 303);
    })
    .all("/codes/:id", payableCode, (c) => c.text("method not allowed", 405))
    .use("/v2/*", authenticated)
    .post("/v2/codes", async (c) => {
      const { apiKey } = c.var;
      const body = parseJSON(await c.req.text(), isCodeRequest);

      if (!body) {
        return answerResult(c, 400, "INVALID_PARAMS");
      }

      const { merchantPaymentId } = body;
      const held = payments.get(`${apiKey}\n${merchantPaymentId}`);

      // A code asked for again under the same merchantPaymentId is the one
      // first made, as the provider's own fake answers it.
      if (held) {
        return answerResult(c, 201, "SUCCESS", codeObject(origin, held));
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

      return answerResult(c, 201, "SUCCESS", codeObject(origin, payment));
    })
    /**
     * A payment's details. A code that expired unpaid is one PayPay no longer
     * holds a payment of.
     */
    .get("/v2/codes/payments/:merchantPaymentId", (c) => {
      const payment = payments.get(
        `${c.var.apiKey}\n${c.req.param("merchantPaymentId")}`
      );

      return !payment ||
        (payment.status === "CREATED" && nowSeconds() >= payment.expiryDate)
        ? answerResult(c, 400, "DYNAMIC_QR_PAYMENT_NOT_FOUND")
        : answerResult(c, 200, "SUCCESS", paymentObject(payment));
    })
    .all("/v2/*", (c) => answerResult(c, 404, "RESOURCE_NOT_FOUND"));
};
