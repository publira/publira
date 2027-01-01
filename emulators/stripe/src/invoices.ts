import { Hono } from "hono";

import { isLiveKey, nowSeconds, randomId } from "./api.ts";
import type { StripeEnv } from "./api.ts";
import { periodAfter } from "./prices.ts";
import type { State } from "./state.ts";
import type { Subscription } from "./subscriptions.ts";

/** An invoice Stripe raised to bill a subscription for one of its periods. */
export interface Invoice {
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

/**
 * An invoice in the shape Stripe answers it: the subscription it bills under
 * its parent, and one line for the period of the plan it bills.
 */
export const invoiceObject = (invoice: Invoice) => {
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

/**
 * Raise the invoice of the subscription's next period and move the
 * subscription on to it, as Stripe does at the end of a period whether or not
 * the invoice is then paid.
 */
export const billNextPeriod = (
  { invoices, prices }: State,
  subscription: Subscription
): Invoice => {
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
export const openInvoiceOf = (
  state: State,
  subscription: Subscription
): Invoice =>
  state.invoices.find(
    (invoice) =>
      invoice.subscription === subscription && invoice.status === "open"
  ) ?? billNextPeriod(state, subscription);

/**
 * The secret key's invoices that match a list request's filters, newest first
 * as Stripe lists them.
 */
const invoicesOf = (
  { invoices }: State,
  secretKey: string,
  matches: (invoice: Invoice) => boolean
): Invoice[] =>
  invoices
    .filter(
      (invoice) =>
        invoice.subscription.secretKey === secretKey && matches(invoice)
    )
    .toReversed();

export const invoiceRoutes = new Hono<StripeEnv>()
  /**
   * The invoices of the subscription `subscription` names, in the `status` it
   * names if any, in one page: publira server dates the grace of a past-due
   * subscription from the oldest of those still open.
   */
  .get("/v1/invoices", (c) => {
    const { secretKey, state } = c.var;
    const subscription = c.req.query("subscription");
    const status = c.req.query("status");

    const data = invoicesOf(
      state,
      secretKey,
      (invoice) =>
        (subscription === undefined ||
          invoice.subscription.id === subscription) &&
        (status === undefined || invoice.status === status)
    ).map(invoiceObject);

    return c.json({
      data,
      has_more: false,
      object: "list",
      url: "/v1/invoices",
    });
  })
  /**
   * The payments of the paid invoices `invoice` names, or of those paid
   * through the payment intent `payment[payment_intent]` names, in one page:
   * publira server reads the payment a renewal was paid through, and a
   * reconciliation asks whether a payment no purchase names paid an invoice. A
   * subscription checkout here starts its subscription without an invoice to
   * pay, so only a renewal's payment is among them.
   */
  .get("/v1/invoice_payments", (c) => {
    const { secretKey, state } = c.var;
    const invoice = c.req.query("invoice");
    const paymentIntent = c.req.query("payment[payment_intent]");
    const status = c.req.query("status");

    const data = invoicesOf(
      state,
      secretKey,
      (paid) =>
        paid.status === "paid" &&
        (status === undefined || status === "paid") &&
        (invoice === undefined || paid.id === invoice) &&
        (paymentIntent === undefined || paid.paymentIntent === paymentIntent)
    ).map((paid) => ({
      id: `inpay_${paid.id}`,
      invoice: paid.id,
      is_default: true,
      object: "invoice_payment",
      payment: { payment_intent: paid.paymentIntent, type: "payment_intent" },
      status: "paid",
    }));

    return c.json({
      data,
      has_more: false,
      object: "list",
      url: "/v1/invoice_payments",
    });
  });
