/**
 * Stands in for Stripe during an E2E run: the API calls publira server and the
 * worker make, the pages a reader pays and manages a subscription on, and the
 * signed events that report what happened. publira server reaches the API
 * through `PUBLIRA_STRIPE_API_URL`, which `e2e/scripts/lib.sh` points here.
 *
 * This file routes a call to the module of its resource. Everything is kept in
 * memory and by secret key, as each Stripe account keeps its own, so a suite
 * that starts over on a stack that already ran it uses a secret key of its own:
 * the old one still answers its idempotency keys with the sessions the suite
 * paid before.
 */
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import { answer, answerJSON } from "@publira/emulator-shared/stand-in";

import { answerError, origin, port, secretKeyOf } from "./api.ts";
import {
  createBillingPortalSession,
  showBillingPortal,
} from "./billing-portal.ts";
import {
  createCheckoutSession,
  expireCheckoutSession,
  getCheckoutSession,
  handleCheckout,
} from "./checkout-sessions.ts";
import { createCoupon } from "./coupons.ts";
import { listInvoicePayments, listInvoices } from "./invoices.ts";
import {
  getPaymentIntent,
  listBalanceTransactions,
  registerPaymentIntent,
} from "./payment-intents.ts";
import { createPrice, getPrice } from "./prices.ts";
import { createRefund, listRefunds, reportRefunds } from "./refunds.ts";
import { changeSubscription } from "./subscription-changes.ts";
import { getSubscription } from "./subscriptions.ts";
import { createWebhookEndpoint } from "./webhooks.ts";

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
