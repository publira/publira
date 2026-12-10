/**
 * Records created by `db/seeds/scenarios/880_payjp_checkout.sql`. Re-applying
 * it deletes the tenant and writes it again, which takes the payment settings
 * the suite stores and every sale with it.
 */

export const PAYJP_CHECKOUT_SCENARIO = "880_payjp_checkout";

export const PAYJP_CHECKOUT_TENANT = {
  adminDomain: "admin.payjp.localhost",
  domain: "payjp.localhost",
  name: "PAY.JP Tenant",
  publicId: "PyjpTNNTAAA1",
} as const;

/** Tenant admin of that tenant. Password hash is the same as `adminpass`. */
export const PAYJP_CHECKOUT_ADMIN = {
  email: "payjp-admin@example.com",
  name: "PAY.JP E2E Admin",
  password: "adminpass",
  publicId: "PyjpADMNAAA1",
} as const;

/** The reader of that tenant. Password hash is the same as `memberpass`. */
export const PAYJP_CHECKOUT_READER = {
  email: "payjp-payer@example.com",
  name: "PAY.JP Payer",
  password: "memberpass",
  publicId: "PyjpMMBRAAA1",
} as const;

export const PAYJP_CHECKOUT_SERIES = {
  publicId: "PyjpSERSAAA1",
  title: "PAY.JP Series 001",
} as const;

/** 500 yen, with three pages. */
export const PAYJP_CHECKOUT_EPISODE = {
  publicId: "PyjpEPSDAAA1",
  title: "PAY.JP Episode 001-01",
} as const;

export const PAYJP_CHECKOUT_EPISODE_PATH = `/series/${PAYJP_CHECKOUT_SERIES.publicId}/episodes/${PAYJP_CHECKOUT_EPISODE.publicId}`;
