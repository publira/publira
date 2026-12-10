/**
 * Records created by `db/seeds/scenarios/900_store_purchases.sql`. Re-applying
 * it deletes the tenant and writes it again, which takes the store settings
 * the suite stores and every sale with it.
 */

export const STORE_PURCHASES_SCENARIO = "900_store_purchases";

export const STORE_PURCHASES_TENANT = {
  adminDomain: "admin.stores.localhost",
  domain: "stores.localhost",
  id: "018f1230-0001-7000-8000-000000000001",
  name: "Stores Tenant",
  publicId: "StorTNNTAAA1",
} as const;

/** The app the tenant names under App links, on both stores. */
export const STORE_PURCHASES_APP = "com.example.stores";

/** Tenant admin of that tenant. Password hash is the same as `adminpass`. */
export const STORE_PURCHASES_ADMIN = {
  email: "stores-admin@example.com",
  name: "Stores E2E Admin",
  password: "adminpass",
  publicId: "StorADMNAAA1",
} as const;

/** Readers of that tenant, one for each store. */
export const STORE_PURCHASES_READERS = {
  appStore: {
    email: "app-store-buyer@example.com",
    name: "App Store Buyer",
    publicId: "StorMMBRAAA1",
  },
  googlePlay: {
    email: "google-play-buyer@example.com",
    name: "Google Play Buyer",
    publicId: "StorMMBRAAA2",
  },
} as const;

/** 500 yen, which the stores sell as `episode_500`. */
export const STORE_PURCHASES_EPISODE = {
  id: "018f1230-0005-7000-8000-000000000001",
  productId: "episode_500",
  publicId: "StorEPSDAAA1",
  title: "Stores Episode 001-01",
} as const;
