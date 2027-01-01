/**
 * The hosts of the tenants the suite opens, without the edge's port.
 *
 * This list is where a scenario tenant's host is written for the suite:
 * `urls.ts` builds the base URLs from it, and `scripts/up.sh` the hosts the
 * edge routes. The seed stores the same hosts in `tenants`, and
 * `scripts/checks/e2e-tenant-hosts.test.ts` fails naming a tenant that only one
 * of the two has.
 */

/**
 * Every tenant `db/seeds/scenarios/` adds, by the label of its hosts: `age` is
 * served on `age.localhost` and its console on `admin.age.localhost`.
 */
export const SCENARIO_TENANTS = [
  "age",
  "agree",
  "analytics",
  "announce",
  "app-links",
  "aset",
  "audience",
  "banner",
  "bilingual",
  "bounced",
  "brand",
  "closed",
  "coin-settings",
  "coins",
  "coins-off",
  "comment",
  "consent",
  "console-sign-in",
  "crawlers",
  "delete",
  "delivered",
  "desk",
  "google-tag",
  "hook-docs",
  "langs",
  "lifecycle",
  "locale",
  "measure",
  "mobile-push",
  "moderate",
  "neighbour.rentals",
  "notify",
  "other",
  "page-delivery",
  "paidy",
  "payjp",
  "payment",
  "paypay",
  "plans",
  "platform-docs",
  "policy",
  "promo",
  "purchases",
  "reject",
  "rentals",
  "review",
  "royalty",
  "shared-consent",
  "shuffled",
  "sign-in",
  "social",
  "social-consent",
  "stores",
  "subs",
  "suspend",
  "suspended-docs",
  "tag-docs",
  "targeted",
  "tax",
  "team",
  "verify",
  "waitfree",
  "webhooks",
] as const;

export type ScenarioTenant = (typeof SCENARIO_TENANTS)[number];

/** The host name of a scenario tenant's public site. */
export const siteHostname = (tenant: ScenarioTenant): string =>
  `${tenant}.localhost`;

/** The host name of a scenario tenant's console. */
export const adminHostname = (tenant: ScenarioTenant): string =>
  `admin.${siteHostname(tenant)}`;

/**
 * A site host no tenant holds, routed so that a spec sees web-storefront's own
 * answer to one rather than the edge's.
 */
export const UNKNOWN_TENANT_HOSTNAME = "unknown-tenant.localhost";

/**
 * The hosts the edge sends to each app, the development seed's tenant first. It
 * routes no other, so a host made up during a run is reached on the app's own
 * port instead.
 */
export const EDGE_HOSTS = {
  admin: ["admin.localhost", ...SCENARIO_TENANTS.map(adminHostname)],
  site: [
    "localhost",
    ...SCENARIO_TENANTS.map(siteHostname),
    UNKNOWN_TENANT_HOSTNAME,
  ],
} as const;
