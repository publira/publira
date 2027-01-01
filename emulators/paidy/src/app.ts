/**
 * Stands in for Paidy during an E2E run: the API calls publira server makes to
 * complete a checkout, read a payment, and refund it, and a fake of Paidy
 * Checkout, the script a storefront page loads from `https://apps.paidy.com/`.
 *
 * publira server reaches the API through `PUBLIRA_PAIDY_API_URL`, which
 * `e2e/scripts/lib.sh` points here. `GET /payments/:id` answers a payment,
 * `POST /payments/:id/captures` captures one Paidy Checkout authorized, and
 * `POST /payments/:id/refunds` refunds what is left of a captured payment, or
 * the amount it names, keeping the metadata the request carries beside the
 * refund. Every call names the version of the API publira server is written
 * against in `Paidy-Version`, and a secret key in `Authorization`.
 *
 * A spec never opens `https://apps.paidy.com/`: it routes the page's request
 * for the script to `GET /paidy.js` here. The fake defines `Paidy.configure`,
 * whose `launch` shows a dialog naming the amount the payload charges and the
 * order it names. **Authorize** asks `POST /checkout/authorize` here for a
 * payment of the payload, authorized and not captured, and hands the page's
 * `closed` callback its id with the `authorized` status; **Close** hands it
 * the `closed` status alone, as Paidy Checkout does for a reader who closes
 * it before paying.
 *
 * Paidy keeps a public key and a secret key for each mode of an account, and
 * the stand-in reads the account from a key with its `pk_` or `sk_` taken
 * off, so `pk_test_abc` and `sk_test_abc` name the same account. A payment
 * made under a key that starts `pk_test_` is a test payment. Everything is
 * kept in memory.
 *
 * The stand-in sends a notification only when a spec asks it to: the page
 * hands a checkout's payment to publira server itself, and
 * `POST /refund-notifications`, under the account's secret key, sends the
 * `refund_success` notification of a payment's latest refund to the URL the
 * request names, as Paidy notifies the webhook URL registered in its
 * dashboard once a refund is made, and answers what that URL answered.
 */
import { randomBytes } from "node:crypto";

import {
  isObject,
  isString,
  parseJSON,
  post,
  standIn,
} from "@publira/emulator-shared/stand-in";
import type { Context } from "hono";
import { cors } from "hono/cors";
import { createMiddleware } from "hono/factory";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/** The version of the API publira server is written against. */
const API_VERSION = "2018-04-10";

interface Capture {
  amount: number;
  created_at: string;
  id: string;
}

interface Refund {
  amount: number;
  capture_id: string;
  created_at: string;
  id: string;
  metadata: Record<string, string>;
}

interface Payment {
  amount: number;
  captures: Capture[];
  created_at: string;
  currency: string;
  id: string;
  order: { order_ref: string };
  refunds: Refund[];
  status: "authorized" | "closed";
  test: boolean;
}

/** What the fake script asks `POST /checkout/authorize` for. */
interface AuthorizeRequest {
  api_key: string;
  payload: {
    amount: number;
    currency: string;
    order: { order_ref: string };
  };
}

/** What publira server asks `POST /payments/:id/refunds` for. */
interface RefundRequest {
  amount?: number;
  capture_id: string;
  metadata?: Record<string, string>;
}

const isAuthorizeRequest = (body: unknown): body is AuthorizeRequest =>
  isObject(body) &&
  "api_key" in body &&
  isString(body.api_key) &&
  body.api_key.startsWith("pk_") &&
  "payload" in body &&
  isObject(body.payload) &&
  "amount" in body.payload &&
  typeof body.payload.amount === "number" &&
  "currency" in body.payload &&
  isString(body.payload.currency) &&
  "order" in body.payload &&
  isObject(body.payload.order) &&
  "order_ref" in body.payload.order &&
  isString(body.payload.order.order_ref);

/** What a spec asks `POST /refund-notifications` for. */
interface RefundNotificationRequest {
  id: string;
  url: string;
}

const isMetadata = (value: unknown): value is Record<string, string> =>
  isObject(value) && Object.values(value).every(isString);

const isRefundRequest = (body: unknown): body is RefundRequest =>
  isObject(body) &&
  "capture_id" in body &&
  isString(body.capture_id) &&
  (!("amount" in body) || typeof body.amount === "number") &&
  (!("metadata" in body) || isMetadata(body.metadata));

const isRefundNotificationRequest = (
  body: unknown
): body is RefundNotificationRequest =>
  isObject(body) &&
  "id" in body &&
  isString(body.id) &&
  "url" in body &&
  isString(body.url);

const randomId = (prefix: string): string =>
  `${prefix}${randomBytes(8).toString("hex")}`;

/** Now, as Paidy writes an instant. */
const now = (): string => Temporal.Now.instant().toString();

interface PaidyEnv {
  Variables: {
    /** The payment a call of the API names. */
    payment: Payment;
    /** The payments of the account a call's secret key names, by id. */
    payments: Map<string, Payment>;
  };
}

/** Paidy's error shape. */
const answerError = <AppEnv extends PaidyEnv>(
  c: Context<AppEnv>,
  status: ContentfulStatusCode,
  code: string,
  title: string
) =>
  c.json(
    {
      code,
      title,
      description: title,
      reference: "paidy-stand-in",
      status: String(status),
    },
    status
  );

const answerMalformed = <AppEnv extends PaidyEnv>(c: Context<AppEnv>) =>
  answerError(c, 400, "request_content.malformed", "Malformed request content");

/**
 * The fake of Paidy Checkout. It asks this stand-in for the payment, which a
 * page on the storefront's origin may do since the stand-in allows any.
 */
const fakeScript = (origin: string): string => `(() => {
  const stand = ${JSON.stringify(origin)};
  const configure = (config) => ({
    launch: (payload) => {
      const dialog = document.createElement("dialog");
      dialog.setAttribute("aria-label", "Paidy Checkout");
      const heading = document.createElement("h2");
      heading.textContent = "Paidy Checkout";
      const amount = document.createElement("p");
      amount.textContent = "Amount: " + payload.amount + " " + payload.currency;
      const buyer = document.createElement("p");
      buyer.textContent = "Buyer: " + ((payload.buyer && payload.buyer.name1) || "");
      const authorize = document.createElement("button");
      authorize.type = "button";
      authorize.textContent = "Authorize";
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "Close";
      dialog.append(heading, amount, buyer, authorize, close);
      document.body.append(dialog);
      dialog.showModal();
      const finish = (data) => {
        dialog.close();
        dialog.remove();
        config.closed(data);
      };
      authorize.addEventListener("click", async () => {
        const response = await fetch(stand + "/checkout/authorize", {
          body: JSON.stringify({ api_key: config.api_key, payload }),
          headers: { "content-type": "application/json" },
          method: "POST",
        });
        const payment = await response.json();
        finish({
          amount: payment.amount,
          created_at: payment.created_at,
          currency: payment.currency,
          id: payment.id,
          status: "authorized",
        });
      });
      close.addEventListener("click", () => finish({ status: "closed" }));
    },
  });
  window.Paidy = { configure };
})();
`;

/** A payment as the API answers it. */
const paymentAnswer = (payment: Payment) => ({
  ...payment,
  expires_at: Temporal.Instant.from(payment.created_at)
    .add({ hours: 30 * 24 })
    .toString(),
  metadata: {},
  tier: "classic",
});

/** Refuse a call that names another version of the API. */
const currentVersion = createMiddleware<PaidyEnv>(async (c, next) =>
  c.req.header("paidy-version") === API_VERSION
    ? await next()
    : answerError(c, 400, "version.unknown", "Unknown API version")
);

/** Take the payment the path names out of the account's. */
const ownPayment = createMiddleware<PaidyEnv>(async (c, next) => {
  const payment = c.var.payments.get(c.req.param("id") ?? "");

  if (!payment) {
    return answerError(c, 404, "404", "Not found");
  }

  c.set("payment", payment);

  return await next();
});

/** A stand-in that is reached at `origin` and holds nothing yet. */
export const createApp = (origin: string) => {
  /** Payments by account, then by id. */
  const accounts = new Map<string, Map<string, Payment>>();

  const accountOf = (key: string): Map<string, Payment> => {
    const account = key.replace(/^[ps]k_/u, "");
    let payments = accounts.get(account);

    if (!payments) {
      payments = new Map();
      accounts.set(account, payments);
    }

    return payments;
  };

  /** Take the account a call's secret key names, and refuse a call without one. */
  const underSecretKey = createMiddleware<PaidyEnv>(async (c, next) => {
    const secretKey = /^Bearer (?<key>sk_\S+)$/u.exec(
      c.req.header("authorization") ?? ""
    )?.groups?.key;

    if (!secretKey) {
      return answerError(
        c,
        401,
        "authentication.failed",
        "Authentication failed"
      );
    }

    c.set("payments", accountOf(secretKey));

    return await next();
  });

  return standIn<PaidyEnv>()
    // The fake script calls `POST /checkout/authorize` from the page's origin.
    .use(
      cors({
        allowHeaders: ["content-type"],
        allowMethods: ["POST"],
        origin: "*",
      })
    )
    .get("/paidy.js", (c) =>
      c.body(fakeScript(origin), 200, { "content-type": "text/javascript" })
    )
    /** Make the payment the fake script's payload asks for, authorized. */
    .post("/checkout/authorize", async (c) => {
      const body = parseJSON(await c.req.text(), isAuthorizeRequest);

      if (!body) {
        return answerError(
          c,
          401,
          "authentication.failed",
          "Authentication failed"
        );
      }

      const payment: Payment = {
        amount: body.payload.amount,
        captures: [],
        created_at: now(),
        currency: body.payload.currency,
        id: randomId("pay_"),
        order: { order_ref: body.payload.order.order_ref },
        refunds: [],
        status: "authorized",
        test: body.api_key.startsWith("pk_test_"),
      };

      accountOf(body.api_key).set(payment.id, payment);

      return c.json(paymentAnswer(payment));
    })
    /**
     * Send the `refund_success` notification of the latest refund of a
     * payment the account holds to the URL the request names, in the shape
     * Paidy sends one, and answer the status and the body that URL answered.
     */
    .post("/refund-notifications", underSecretKey, async (c) => {
      const body = parseJSON(await c.req.text(), isRefundNotificationRequest);

      if (!body) {
        return answerMalformed(c);
      }

      const payment = c.var.payments.get(body.id);
      const made = payment?.refunds.at(-1);

      if (!payment || !made) {
        return answerError(c, 404, "404", "Not found");
      }

      const delivered = await post(
        body.url,
        JSON.stringify({
          capture_id: made.capture_id,
          event_type: "payment",
          order_ref: payment.order.order_ref,
          payment_id: payment.id,
          status: "refund_success",
          timestamp: made.created_at,
        })
      );

      return c.json(delivered);
    })
    .on(
      "ALL",
      ["/payments/:id", "/payments/:id/:action{captures|refunds}"],
      currentVersion,
      underSecretKey,
      ownPayment
    )
    .get("/payments/:id", (c) => c.json(paymentAnswer(c.var.payment)))
    /** Capture a payment Paidy Checkout authorized, in full. */
    .post("/payments/:id/captures", async (c) => {
      const { payment } = c.var;

      if (!parseJSON(await c.req.text(), isObject)) {
        return answerMalformed(c);
      }

      if (payment.status !== "authorized") {
        return answerError(c, 403, "service.forbidden", "Not capturable");
      }

      payment.status = "closed";
      payment.captures = [
        { amount: payment.amount, created_at: now(), id: randomId("cap_") },
      ];

      return c.json(paymentAnswer(payment));
    })
    /** Refund the amount the request names of a payment's capture, or the rest. */
    .post("/payments/:id/refunds", async (c) => {
      const { payment } = c.var;
      const body = parseJSON(await c.req.text(), isRefundRequest);

      if (!body) {
        return answerMalformed(c);
      }

      const [captured] = payment.captures;

      if (!captured || body.capture_id !== captured.id) {
        return answerError(
          c,
          400,
          "payment.refund.captureId",
          "Invalid capture"
        );
      }

      const remaining =
        captured.amount -
        payment.refunds.reduce((total, made) => total + made.amount, 0);

      const amount = body.amount ?? remaining;

      if (remaining <= 0) {
        return answerError(c, 403, "service.forbidden", "Refunded in full");
      }

      if (amount <= 0 || amount > remaining) {
        return answerError(c, 400, "payment.refund.amount", "Invalid amount");
      }

      payment.refunds.push({
        amount,
        capture_id: captured.id,
        created_at: now(),
        id: randomId("ref_"),
        metadata: body.metadata ?? {},
      });

      return c.json(paymentAnswer(payment));
    })
    .on(
      "ALL",
      ["/payments/:id", "/payments/:id/:action{captures|refunds}"],
      answerMalformed
    );
};
