/**
 * Records created by `db/seeds/scenarios/960_brand_settings.sql`.
 *
 * What the brand settings suite saves shows on every page of its tenant's
 * site, so it saves on a tenant of its own rather than on the development
 * seed's, whose header the storefront suites read.
 */

export const BRAND_SETTINGS_SCENARIO = "960_brand_settings";

/** Tenant whose brand the suite saves, by `public_id`. */
export const BRAND_SETTINGS_TENANT = "BrndTNNTAAA1";

/** The name the site's header shows while the tenant has no logo. */
export const BRAND_SETTINGS_TENANT_NAME = "Brand Tenant";

/** Tenant admin that saves the branding. Password hash is `adminpass`. */
export const BRAND_SETTINGS_ADMIN = {
  email: "brand-admin@example.com",
  password: "adminpass",
} as const;
