/**
 * Records created by `db/seeds/scenarios/890_paypay_checkout.sql`. Re-applying
 * it deletes the tenant and writes it again, which takes the payment settings
 * the suite stores and every sale with it.
 */

export const PAYPAY_CHECKOUT_SCENARIO = "890_paypay_checkout";

export const PAYPAY_CHECKOUT_TENANT = {
  adminDomain: "admin.paypay.localhost",
  domain: "paypay.localhost",
  name: "PayPay Tenant",
  publicId: "PpayTNNTAAA1",
} as const;

/** Tenant admin of that tenant. Password hash is the same as `adminpass`. */
export const PAYPAY_CHECKOUT_ADMIN = {
  email: "paypay-admin@example.com",
  name: "PayPay E2E Admin",
  password: "adminpass",
  publicId: "PpayADMNAAA1",
} as const;

/** The reader of that tenant. Password hash is the same as `memberpass`. */
export const PAYPAY_CHECKOUT_READER = {
  email: "paypay-payer@example.com",
  name: "PayPay Payer",
  password: "memberpass",
  publicId: "PpayMMBRAAA1",
} as const;

export const PAYPAY_CHECKOUT_SERIES = {
  publicId: "PpaySERSAAA1",
  title: "PayPay Series 001",
} as const;

/** 500 yen, with three pages. */
export const PAYPAY_CHECKOUT_EPISODE = {
  publicId: "PpayEPSDAAA1",
  title: "PayPay Episode 001-01",
} as const;

export const PAYPAY_CHECKOUT_EPISODE_PATH = `/series/${PAYPAY_CHECKOUT_SERIES.publicId}/episodes/${PAYPAY_CHECKOUT_EPISODE.publicId}`;
