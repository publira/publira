/**
 * Records created by `db/seeds/scenarios/980_page_delivery.sql`.
 * Re-applying the file deletes the tenant and writes it again, which takes the
 * setting the suites save.
 */

export const PAGE_DELIVERY_SCENARIO = "980_page_delivery";

export const PAGE_DELIVERY_TENANT = "PgdvTNNTAAA1";

/**
 * Tenant admin, who edits the setting. Password hash is the same as
 * `adminpass`.
 */
export const PAGE_DELIVERY_ADMIN = {
  email: "page-delivery-admin@example.com",
  password: "adminpass",
} as const;

/**
 * Tenant editor, who reads the setting and cannot change it. Password hash is
 * the same as `adminpass`.
 */
export const PAGE_DELIVERY_EDITOR = {
  email: "page-delivery-editor@example.com",
  password: "adminpass",
} as const;

/** Free, with three pages. */
export const PAGE_DELIVERY_EPISODE = {
  path: "/series/PgdvSERSAAA1/episodes/PgdvEPSDAAA1",
  publicId: "PgdvEPSDAAA1",
  title: "Page Delivery Episode 001-01",
} as const;
