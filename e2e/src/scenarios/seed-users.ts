/**
 * The dev seed tenant's accounts, which `db/seeds/dev/001_tenant_users.sql`
 * writes. Every spec reads their values from here, so a change to the seed is
 * followed in this file alone.
 */

/** The tenant's administrator (Host `admin.localhost`). */
export const SEED_ADMIN = {
  email: "admin@example.com",
  name: "Tenant Admin",
  password: "adminpass",
  publicId: "SeedADMNAAA1",
} as const;

/** The tenant's reader (Host `localhost`), who holds no role on its staff. */
export const SEED_MEMBER = {
  email: "member@example.com",
  name: "Sample Member",
  password: "memberpass",
  publicId: "SeedMMBRAAA1",
} as const;
