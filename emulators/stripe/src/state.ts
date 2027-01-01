/**
 * What one stand-in keeps, in memory and by secret key, as each Stripe account
 * keeps its own.
 */
import type { CreatedObject } from "./api.ts";
import type { BillingPortalSession } from "./billing-portal.ts";
import type { CheckoutSession } from "./checkout-sessions.ts";
import type { Invoice } from "./invoices.ts";
import type { PaymentIntent } from "./payment-intents.ts";
import type { Price } from "./prices.ts";
import type { Refund } from "./refunds.ts";
import type { Subscription } from "./subscriptions.ts";
import type { WebhookEndpoint } from "./webhooks.ts";

export interface State {
  /** The fixed amount each coupon takes off, by secret key and coupon id. */
  coupons: Map<string, number>;
  /** The endpoints each secret key registered, one per URL. */
  endpoints: Map<string, WebhookEndpoint[]>;
  /**
   * What each secret key's idempotency key was first answered, which Stripe
   * answers again however the session has moved on since.
   */
  idempotent: Map<string, CreatedObject>;
  /** The invoices of each secret key's subscriptions, oldest first. */
  invoices: Invoice[];
  /** Where the stand-in is reached, which the pages it names are under. */
  origin: string;
  /** The payment intents each secret key paid, by secret key and id. */
  paymentIntents: Map<string, PaymentIntent>;
  /** The sessions of the customer portal, by id. */
  portals: Map<string, BillingPortalSession>;
  /** The Prices each secret key made, by secret key and id. */
  prices: Map<string, Price>;
  /**
   * The refunds made from each secret key's payment intents, newest first, by
   * secret key and payment intent id, which `GET /v1/refunds` lists.
   */
  refunds: Map<string, Refund[]>;
  /** The Checkout Sessions of every secret key, by id. */
  sessions: Map<string, CheckoutSession>;
  /** The subscriptions each secret key's checkouts started, by secret key and id. */
  subscriptions: Map<string, Subscription>;
}

/** The state of a stand-in that is reached at `origin` and holds nothing yet. */
export const createState = (origin: string): State => ({
  origin,
  coupons: new Map(),
  endpoints: new Map(),
  idempotent: new Map(),
  invoices: [],
  paymentIntents: new Map(),
  portals: new Map(),
  prices: new Map(),
  refunds: new Map(),
  sessions: new Map(),
  subscriptions: new Map(),
});
