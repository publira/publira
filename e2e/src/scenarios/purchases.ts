/**
 * Records created by `db/seeds/scenarios/520_purchases.sql`. Re-applying it
 * deletes the tenant and writes it again, which takes the payment settings the
 * suite stores with it.
 */

export const PURCHASES_SCENARIO = "520_purchases";

/** Tenant whose console the purchases suite signs in on. */
export const PURCHASES_TENANT = {
  name: "Purchases Tenant",
  publicId: "PrchTNNTAAA1",
} as const;

/** Tenant admin of that tenant. Password hash is the same as `adminpass`. */
export const PURCHASES_ADMIN = {
  email: "purchases-admin@example.com",
  name: "Purchases E2E Admin",
  password: "adminpass",
  publicId: "PrchADMNAAA1",
} as const;

export const PURCHASES_SERIES = {
  publicId: "PrchSERSAAA1",
  title: "Purchase Series 001",
} as const;

export const PURCHASES_EPISODES = {
  first: { publicId: "PrchEPSDAAA1", title: "Purchase Episode 001-01" },
  second: { publicId: "PrchEPSDAAA2", title: "Purchase Episode 001-02" },
} as const;

export const PURCHASES_READERS = {
  one: { email: "purchase-buyer-one@example.com", name: "Purchase Buyer One" },
  three: {
    email: "purchase-buyer-three@example.com",
    name: "Purchase Buyer Three",
  },
  two: { email: "purchase-buyer-two@example.com", name: "Purchase Buyer Two" },
} as const;

/**
 * The tenant's purchases, newest first: one paid through Stripe, one made in
 * the app through Google Play, one paid through Stripe and refunded in full in
 * the Stripe Dashboard, and one of the rest of the series, both its episodes.
 */
export const PURCHASES = {
  bundle: {
    id: "018f10d0-0006-7000-8000-000000000004",
  },
  googlePlay: {
    id: "018f10d0-0006-7000-8000-000000000002",
    purchasedOn: "2026-02-15",
  },
  refunded: {
    id: "018f10d0-0006-7000-8000-000000000003",
    purchasedOn: "2026-01-20",
  },
  stripe: {
    id: "018f10d0-0006-7000-8000-000000000001",
    /** The payment intent Stripe reported for it, and what was paid on it. */
    payment: { amount: 500, currency: "jpy", id: "pi_purchases_e2e_1" },
    purchasedOn: "2026-03-01",
  },
} as const;

/**
 * What the stand-in for Stripe is told the tenant was paid on the day of the
 * Stripe purchase, for a reconciliation of that day: the purchase's own
 * payment, for less than the purchase recorded, and a payment no purchase
 * records, as one whose notification never reached the install. Both stand
 * for live payments, as the seeded purchase is one.
 */
export const PURCHASES_RECONCILIATION = {
  day: "2026-03-01",
  short: {
    amount: 400,
    created: "2026-03-01T11:59:00Z",
    currency: "jpy",
    id: PURCHASES.stripe.payment.id,
    livemode: true,
  },
  unrecorded: {
    amount: 300,
    created: "2026-03-01T09:00:00Z",
    currency: "jpy",
    id: "pi_purchases_e2e_unrecorded",
    livemode: true,
  },
} as const;
