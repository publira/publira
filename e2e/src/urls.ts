import { randomBytes, randomUUID } from "node:crypto";

import {
  adminHostname,
  siteHostname,
  UNKNOWN_TENANT_HOSTNAME,
} from "./tenant-hosts";
import type { ScenarioTenant } from "./tenant-hosts";

/**
 * Host-based URL helpers for E2E.
 *
 * Every tenant host is reached on the edge, and each is stored with that port
 * (`tenantHost`): the development seed's `localhost:<edge>` and
 * `admin.localhost:<edge>`, and every scenario tenant the same way. The edge
 * routes only the hosts `tenant-hosts.ts` lists, so a host made up during a
 * run is reached on the app's own port instead.
 */

const envUrl = (name: string, fallback: string): string => {
  const value = process.env[name]?.trim();

  return value && value.length > 0 ? value.replace(/\/$/u, "") : fallback;
};

/** Public-site path under the default locale: `/series` → `/series`. */
export const storefrontPath = (pathname: string): string => pathname;

/**
 * Public-site path under an explicit locale prefix:
 * `("en", "/series")` → `/en/series`.
 *
 * Only a locale other than the tenant's own default is canonical this way — the
 * default is served by {@link storefrontPath}, and spelling it out redirects. A
 * test therefore says which locale it means rather than which tenant it is
 * talking to, and the two tenants the suite uses read the same way.
 */
export const localeStorefrontPath = (
  locale: string,
  pathname: string
): string => (pathname === "/" ? `/${locale}` : `/${locale}${pathname}`);

/**
 * Public catalog site (web-storefront), through the E2E Traefik edge, the way a
 * deployment serves it: an episode body image is `/images/episodes/{id}` on the
 * reader's own origin, and only the edge joins web-storefront and the image
 * routes under one host and port. Matches the seed domain `localhost:<edge>`.
 */
export const WEB_STOREFRONT_BASE_URL = envUrl(
  "PUBLIRA_E2E_WEB_STOREFRONT_BASE_URL",
  "http://localhost:3080"
);

/**
 * A tenant's stored host for `hostname`: the name on the edge's port, the one
 * port the suite reaches every tenant on.
 */
export const tenantHost = (hostname: string): string =>
  `${hostname}:${new URL(WEB_STOREFRONT_BASE_URL).port}`;

/**
 * The browser the screenshot projects render in (`e2e/browser/Dockerfile`).
 *
 * A baseline and the run comparing against it have to be rasterized by the
 * same fonts and the same Chromium, which the host machine cannot promise, so
 * those projects connect to a pinned image instead of launching a local
 * browser. Every other project keeps using the host's Playwright Chromium.
 */
export const BROWSER_WS_ENDPOINT = `${envUrl(
  "PUBLIRA_E2E_BROWSER_WS_ENDPOINT",
  "ws://127.0.0.1:3090"
)}/`;

/**
 * Mailpit's HTTP API (the `mailpit` service in `e2e/compose.yaml`).
 *
 * A confirmation token is stored hashed, so the link a flow mailed is the only
 * readable form of it: a spec that finishes such a round trip reads the message
 * back from here.
 */
export const MAILPIT_BASE_URL = envUrl(
  "PUBLIRA_E2E_MAILPIT_BASE_URL",
  "http://127.0.0.1:8026"
);

/**
 * web-storefront on loopback, the way the Go servers reach it.
 *
 * `WEB_STOREFRONT_BASE_URL` is a Host header the browser resolves; this is the
 * address a Node-side request can actually connect to, and it is what
 * `src/revalidate.ts` posts cache tags to. A browser opens it only under a
 * host made up during the run, which no list of the edge's names, so the
 * edge would answer it with a 404 of its own.
 */
export const WEB_STOREFRONT_INTERNAL_URL = envUrl(
  "PUBLIRA_WEB_STOREFRONT_INTERNAL_URL",
  WEB_STOREFRONT_BASE_URL
);

/**
 * `/rpc` on `publira server`, the base URL the web apps make every server-side
 * RPC on, for a spec that calls a procedure the way they do.
 */
export const PUBLIC_API_BASE_URL = envUrl(
  "PUBLIRA_E2E_PUBLIC_API_BASE_URL",
  "http://127.0.0.1:8000/rpc"
);

/**
 * Same web-storefront origin under a different Host header.
 *
 * Chromium resolves every `*.localhost` name to loopback itself (RFC 6761), so
 * no DNS entry or hosts file is needed — but only the browser does, so a
 * Node-side request reaches them through `requestOnEdge()`.
 */
export const withHostname = (baseUrl: string, hostname: string): string => {
  const url = new URL(baseUrl);
  url.hostname = hostname;

  return url.toString().replace(/\/$/u, "");
};

/** Tenant admin console (web-admin). Matches the seed admin domain. */
export const WEB_ADMIN_BASE_URL = envUrl(
  "PUBLIRA_E2E_WEB_ADMIN_BASE_URL",
  withHostname(WEB_STOREFRONT_BASE_URL, "admin.localhost")
);

/**
 * web-admin on loopback, the way the Go servers reach it, for the same use as
 * {@link WEB_STOREFRONT_INTERNAL_URL}: a console host made up during the run.
 */
export const WEB_ADMIN_INTERNAL_URL = envUrl(
  "PUBLIRA_WEB_ADMIN_INTERNAL_URL",
  WEB_ADMIN_BASE_URL
);

/** Platform console (web-platform). */
export const WEB_PLATFORM_BASE_URL = envUrl(
  "PUBLIRA_E2E_WEB_PLATFORM_BASE_URL",
  withHostname(WEB_STOREFRONT_BASE_URL, "platform.localhost")
);

/**
 * web-platform as a Node-side request reaches it, for the cache tags
 * `src/revalidate.ts` posts — the same address `publira server` revalidates.
 */
export const WEB_PLATFORM_INTERNAL_URL = envUrl(
  "PUBLIRA_WEB_PLATFORM_INTERNAL_URL",
  WEB_PLATFORM_BASE_URL
);

/**
 * `pathname` on the tenant console at `baseUrl`, the seed tenant's unless a
 * spec names another tenant's.
 */
export const adminUrl = (
  pathname: string,
  baseUrl: string = WEB_ADMIN_BASE_URL
): string => new URL(pathname, baseUrl).toString();

/**
 * `pathname` on the public site at `baseUrl`, the seed tenant's unless a spec
 * names another tenant's, under that tenant's default locale. Another locale's
 * page is `storefrontUrl(localeStorefrontPath(locale, pathname))`.
 */
export const storefrontUrl = (
  pathname: string,
  baseUrl: string = WEB_STOREFRONT_BASE_URL
): string => new URL(storefrontPath(pathname), baseUrl).toString();

/** `pathname` on the Platform Console, which has one host for the install. */
export const platformUrl = (pathname: string): string =>
  new URL(pathname, WEB_PLATFORM_BASE_URL).toString();

/** Public site of a scenario tenant. */
const siteBaseUrl = (tenant: ScenarioTenant): string =>
  withHostname(WEB_STOREFRONT_BASE_URL, siteHostname(tenant));

/** Admin console of a scenario tenant. */
const adminBaseUrl = (tenant: ScenarioTenant): string =>
  withHostname(WEB_ADMIN_BASE_URL, adminHostname(tenant));

/** Second tenant from the scenario seed `db/seeds/scenarios/010_multi_tenant.sql`. */
export const WEB_STOREFRONT_OTHER_TENANT_BASE_URL = siteBaseUrl("other");

/**
 * Admin console of the same second tenant, whose admin the same scenario
 * seeds.
 */
export const WEB_ADMIN_OTHER_TENANT_BASE_URL = adminBaseUrl("other");

/**
 * Inbox tenant from the scenario seed
 * `db/seeds/scenarios/060_notification_inbox.sql`.
 *
 * Its accounts exist so the bell specs cannot see a publish notification
 * another spec delivered — publish fans out to every admin of the published
 * episode's tenant, and to every reader following it, its series, or one of
 * its creators.
 */
export const WEB_STOREFRONT_NOTIFICATION_INBOX_BASE_URL = siteBaseUrl("notify");

/** Admin console of the same inbox tenant. */
export const WEB_ADMIN_NOTIFICATION_INBOX_BASE_URL = adminBaseUrl("notify");

/**
 * Public site of the delivery tenant from the scenario seed
 * `db/seeds/scenarios/180_announcement_delivery.sql`.
 *
 * Posting an announcement notifies every reader it addresses, so the tenant a
 * delivery is posted into is the opposite of the inbox tenant above: everything
 * that arrives in it arrived on purpose.
 */
export const WEB_STOREFRONT_ANNOUNCEMENT_DELIVERY_BASE_URL =
  siteBaseUrl("announce");

/** Admin console of the same delivery tenant. */
export const WEB_ADMIN_ANNOUNCEMENT_DELIVERY_BASE_URL =
  adminBaseUrl("announce");

/**
 * Admin console of the audience tenant from the scenario seed
 * `db/seeds/scenarios/760_announcement_audience.sql`.
 *
 * A targeted announcement notifies the readers its conditions select, and a
 * scheduled one stays on the list, so both are posted in a tenant no other
 * spec counts the rows or the bells of.
 */
export const WEB_ADMIN_ANNOUNCEMENT_AUDIENCE_BASE_URL =
  adminBaseUrl("audience");

/**
 * Public site of the targeted announcement tenant from the scenario seed
 * `db/seeds/scenarios/770_targeted_announcements.sql`.
 *
 * A targeted announcement is listed only to the readers it was delivered to,
 * so it is read in a tenant no other spec counts the list or the bell of.
 */
export const WEB_STOREFRONT_TARGETED_ANNOUNCEMENTS_BASE_URL =
  siteBaseUrl("targeted");

/**
 * Public site of the agreement tenant from the scenario seed
 * `db/seeds/scenarios/500_legal_page_agreement.sql`.
 *
 * Publishing a version that asks readers to agree asks every reader of the
 * tenant, so it is published in a tenant no other spec signs in to.
 */
export const WEB_STOREFRONT_LEGAL_PAGE_AGREEMENT_BASE_URL =
  siteBaseUrl("agree");

/** Admin console of the same agreement tenant. */
export const WEB_ADMIN_LEGAL_PAGE_AGREEMENT_BASE_URL = adminBaseUrl("agree");

/**
 * Admin console of the languages tenant from the scenario seed
 * `db/seeds/scenarios/510_tenant_languages.sql`.
 *
 * Switching a language off changes every page of the tenant, so it is
 * switched in a tenant no other spec signs in to.
 */
export const WEB_ADMIN_TENANT_LANGUAGES_BASE_URL = adminBaseUrl("langs");

/**
 * Public site of the banner tenant from the scenario seed
 * `db/seeds/scenarios/200_announcement_banner.sql`.
 *
 * A pinned announcement is drawn above every page of its tenant's site, so it
 * is pinned in a tenant no other spec browses.
 */
export const WEB_STOREFRONT_ANNOUNCEMENT_BANNER_BASE_URL =
  siteBaseUrl("banner");

/** Admin console of the same banner tenant. */
export const WEB_ADMIN_ANNOUNCEMENT_BANNER_BASE_URL = adminBaseUrl("banner");

/**
 * Admin console of the operator-settings tenant from
 * `db/seeds/scenarios/130_admin_operator_settings.sql`.
 *
 * That suite rewrites the tenant admin's address and this tenant's SMTP
 * override, so it cannot share `admin.localhost` with the suites that sign in
 * as the development seed admin or send mail through the seed tenant.
 */
export const WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL = adminBaseUrl("aset");

/**
 * Admin console of the policy tenant from
 * `db/seeds/scenarios/240_tenant_policy.sql`. Its suite rewrites tenant-wide
 * limits and retention periods, so it needs a console of its own.
 */
export const WEB_ADMIN_TENANT_POLICY_BASE_URL = adminBaseUrl("policy");

/**
 * Admin console of the mobile push tenant from
 * `db/seeds/scenarios/270_mobile_push.sql`. Its suite stores and removes the
 * tenant's Firebase credentials, so it needs a console of its own.
 */
export const WEB_ADMIN_MOBILE_PUSH_BASE_URL = adminBaseUrl("mobile-push");

/**
 * Admin console of the Google tag tenant from
 * `db/seeds/scenarios/570_google_tag.sql`. Its suite saves the tenant's Google
 * tag settings in every serving mode, so it needs a console of its own.
 */
export const WEB_ADMIN_GOOGLE_TAG_BASE_URL = adminBaseUrl("google-tag");

/**
 * Admin console of the tenant from
 * `db/seeds/scenarios/600_docs_google_tag.sql`, whose Google tag the
 * documentation's screenshots show in the gateway mode, on a console of its
 * own beside the Google tag suite's.
 */
export const WEB_ADMIN_DOCS_GOOGLE_TAG_BASE_URL = adminBaseUrl("tag-docs");

/**
 * Admin console of the tenant from `db/seeds/scenarios/800_webhooks.sql`. Its
 * suite creates and revokes API keys and saves, tests, and deletes webhook
 * endpoints, which every sale and sign-up of the tenant is owed to, so it
 * needs a console of its own.
 */
export const WEB_ADMIN_WEBHOOKS_BASE_URL = adminBaseUrl("webhooks");

/**
 * Admin console of the tenant from
 * `db/seeds/scenarios/801_docs_webhooks.sql`, whose API keys, endpoint, and
 * deliveries the documentation's screenshots show, on a console of its own
 * beside the suite's. `db/seeds/scenarios/995_docs_episode_review.sql` has it
 * require review, for the shot of the episodes waiting for one.
 */
export const WEB_ADMIN_DOCS_WEBHOOKS_BASE_URL = adminBaseUrl("hook-docs");

/**
 * Public site of the tenant from
 * `db/seeds/scenarios/580_storefront_google_tag.sql`. Its suite stores the
 * tenant's Google tag settings in every serving mode, which every page of the
 * site reads, so it needs a site of its own.
 */
export const WEB_STOREFRONT_GOOGLE_TAG_BASE_URL = siteBaseUrl("measure");

/**
 * Admin console of the payment settings tenant from
 * `db/seeds/scenarios/330_payment_settings.sql`. Its suite stores and changes
 * the tenant's payment provider credentials, so it needs a console of its own.
 */
export const WEB_ADMIN_PAYMENT_SETTINGS_BASE_URL = adminBaseUrl("payment");

/**
 * Admin console of the purchases tenant from
 * `db/seeds/scenarios/520_purchases.sql`. Its suite takes the tenant's payments
 * through Stripe, which decides which of its purchases can be refunded, so it
 * needs a console of its own.
 */
export const WEB_ADMIN_PURCHASES_BASE_URL = adminBaseUrl("purchases");

/**
 * Admin console of the promotion codes tenant from
 * `db/seeds/scenarios/790_promotion_codes.sql`. A code changes what the
 * tenant's app has to sell and whether its site takes codes, so its suite
 * needs a console of its own.
 */
export const WEB_ADMIN_PROMOTION_CODES_BASE_URL = adminBaseUrl("promo");

/**
 * Admin console of the analytics tenant from
 * `db/seeds/scenarios/690_admin_analytics.sql`. Its suite counts one week of
 * the tenant's sales, follows, and reads exactly, so none of them may come from
 * a suite selling or following on another tenant.
 */
export const WEB_ADMIN_ANALYTICS_BASE_URL = adminBaseUrl("analytics");

/**
 * Admin console of the subscription plans tenant from
 * `db/seeds/scenarios/650_subscription_plans.sql`. Its suite takes the
 * tenant's payments through Stripe, which a plan's Price is read through, and
 * creates and deletes the tenant's plans, so it needs a console of its own.
 */
export const WEB_ADMIN_SUBSCRIPTION_PLANS_BASE_URL = adminBaseUrl("plans");

/**
 * Admin console of the rentals tenant from
 * `db/seeds/scenarios/550_episode_rentals.sql`. Its suite takes the tenant's
 * payments through Stripe, which is what lets the storefront sell the
 * episode, so it needs a console of its own.
 */
export const WEB_ADMIN_RENTALS_BASE_URL = adminBaseUrl("rentals");

/** Public site of the same rentals tenant, whose gate sells the episode two ways. */
export const WEB_STOREFRONT_RENTALS_BASE_URL = siteBaseUrl("rentals");

/**
 * Admin console of the Paidy tenant from
 * `db/seeds/scenarios/950_paidy_checkout.sql`. Its suite takes the tenant's
 * payments through Paidy, which is what lets the storefront sell the episode,
 * so it needs a console of its own.
 */
export const WEB_ADMIN_PAIDY_BASE_URL = adminBaseUrl("paidy");

/** Public site of the same Paidy tenant, whose payment page runs Paidy Checkout. */
export const WEB_STOREFRONT_PAIDY_BASE_URL = siteBaseUrl("paidy");

/**
 * Admin console of the PAY.JP tenant from
 * `db/seeds/scenarios/880_payjp_checkout.sql`. Its suite takes the tenant's
 * payments through PAY.JP, which is what lets the storefront sell the episode,
 * so it needs a console of its own.
 */
export const WEB_ADMIN_PAYJP_BASE_URL = adminBaseUrl("payjp");

/** Public site of the same PAY.JP tenant, which the stand-in's webhook reaches. */
export const WEB_STOREFRONT_PAYJP_BASE_URL = siteBaseUrl("payjp");

/**
 * Admin console of the PayPay tenant from
 * `db/seeds/scenarios/890_paypay_checkout.sql`. Its suite takes the tenant's
 * payments through PayPay, which is what lets the storefront sell the episode,
 * so it needs a console of its own.
 */
export const WEB_ADMIN_PAYPAY_BASE_URL = adminBaseUrl("paypay");

/** Public site of the same PayPay tenant, which the stand-in notifies. */
export const WEB_STOREFRONT_PAYPAY_BASE_URL = siteBaseUrl("paypay");

/**
 * Admin console of the tenant from `db/seeds/scenarios/900_store_purchases.sql`,
 * whose app sells through the stores. Its suite stores the tenant's store keys
 * and changes the route the app sells through, so it needs a console of its
 * own.
 */
export const WEB_ADMIN_STORES_BASE_URL = adminBaseUrl("stores");

/**
 * Admin console of the subscriptions tenant from
 * `db/seeds/scenarios/670_storefront_subscriptions.sql`. Its suite takes the
 * tenant's payments through Stripe, which is what lets the public site sell
 * the tenant's plan, so it needs a console of its own.
 */
export const WEB_ADMIN_SUBSCRIPTIONS_BASE_URL = adminBaseUrl("subs");

/** Public site of the same subscriptions tenant, whose reader subscribes. */
export const WEB_STOREFRONT_SUBSCRIPTIONS_BASE_URL = siteBaseUrl("subs");

/**
 * Admin console of the subscription lifecycle tenant from
 * `db/seeds/scenarios/870_subscription_lifecycle.sql`. Its suite takes the
 * tenant's payments through Stripe, which is what lets the public site sell
 * the tenant's plan, so it needs a console of its own.
 */
export const WEB_ADMIN_SUBSCRIPTION_LIFECYCLE_BASE_URL =
  adminBaseUrl("lifecycle");

/** Public site of the same tenant, whose readers' subscriptions renew and end. */
export const WEB_STOREFRONT_SUBSCRIPTION_LIFECYCLE_BASE_URL =
  siteBaseUrl("lifecycle");

/**
 * Admin console of the coins tenant from
 * `db/seeds/scenarios/700_storefront_coins.sql`. Its suite takes the tenant's
 * payments through Stripe, which is what lets the public site sell the
 * tenant's packs, so it needs a console of its own.
 */
export const WEB_ADMIN_COINS_BASE_URL = adminBaseUrl("coins");

/**
 * Admin console of the tenant from
 * `db/seeds/scenarios/710_admin_coin_settings.sql`, whose administrator sets
 * its coins up from nothing.
 */
export const WEB_ADMIN_COIN_SETTINGS_BASE_URL = adminBaseUrl("coin-settings");

/** Public site of the same tenant, which shows its coins once they are on. */
export const WEB_STOREFRONT_COIN_SETTINGS_BASE_URL =
  siteBaseUrl("coin-settings");

/** Public site of the same coins tenant, whose readers pay with coins. */
export const WEB_STOREFRONT_COINS_BASE_URL = siteBaseUrl("coins");

/**
 * Public site of the tenant in the same scenario whose coin settings are saved
 * and off, whose reader sees the site as it is without coins.
 */
export const WEB_STOREFRONT_COINS_OFF_BASE_URL = siteBaseUrl("coins-off");

/**
 * Admin console of the app links tenant from
 * `db/seeds/scenarios/280_app_links.sql`. Its suite saves and clears the apps
 * the tenant's links open in, so it needs a console of its own.
 */
export const WEB_ADMIN_APP_LINKS_BASE_URL = adminBaseUrl("app-links");

/** Public site of the same app links tenant, which serves its association documents. */
export const WEB_STOREFRONT_APP_LINKS_BASE_URL = siteBaseUrl("app-links");

/**
 * Admin console of the sign-in providers tenant from
 * `db/seeds/scenarios/340_sign_in_providers.sql`. Its suite switches the
 * tenant's sign-in providers on and off, so it needs a console of its
 * own.
 */
export const WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL = adminBaseUrl("sign-in");

/** Public site of the same tenant, whose tenant read names the providers offered. */
export const WEB_STOREFRONT_SIGN_IN_PROVIDERS_BASE_URL = siteBaseUrl("sign-in");

/**
 * Admin console of the tenant from `db/seeds/scenarios/940_console_sign_in.sql`.
 * Its suite changes the clients the console's own sign-in screen offers, so it
 * needs a console of its own.
 */
export const WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL =
  adminBaseUrl("console-sign-in");

/**
 * Admin console of the royalties tenant from
 * `db/seeds/scenarios/260_royalties.sql`. Its suite closes a month, which is
 * tenant-wide and never undone, so it needs a console of its own.
 */
export const WEB_ADMIN_ROYALTIES_BASE_URL = adminBaseUrl("royalty");

/**
 * Admin console of the tax tenant from
 * `db/seeds/scenarios/780_tax_settings.sql`. Its suite saves the tenant's tax
 * settings and closes a month, both tenant-wide, so it needs a console of its
 * own.
 */
export const WEB_ADMIN_TAX_BASE_URL = adminBaseUrl("tax");

/**
 * Public site of the tenant whose refused email addresses the console suite
 * changes, from `db/seeds/scenarios/380_email_rejection.sql`. The setting is
 * tenant-wide, so the sign-ups it refuses are not ones another suite drives.
 */
export const WEB_STOREFRONT_EMAIL_REJECTION_BASE_URL = siteBaseUrl("reject");

/** Admin console of the same email rejection tenant. */
export const WEB_ADMIN_EMAIL_REJECTION_BASE_URL = adminBaseUrl("reject");

/**
 * Admin console of the crawler settings tenant from
 * `db/seeds/scenarios/590_crawler_settings.sql`. Its suite saves the tenant's
 * crawler exclusions, which the documentation's screenshots of the seed
 * tenant's card must not show.
 */
export const WEB_ADMIN_CRAWLER_SETTINGS_BASE_URL = adminBaseUrl("crawlers");

/**
 * Console of the tenant whose reader sign-up the E2E closes, from
 * `db/seeds/scenarios/610_sign_up_settings.sql`. A closed sign-up refuses every
 * new reader of its tenant, so it is not one another suite signs readers up on.
 */
export const WEB_ADMIN_SIGN_UP_SETTINGS_BASE_URL = adminBaseUrl("closed");

/** Public site of the same tenant, where the closed sign-up is seen. */
export const WEB_STOREFRONT_SIGN_UP_SETTINGS_BASE_URL = siteBaseUrl("closed");

/**
 * Console of the tenant whose search engine verification codes the E2E saves,
 * from `db/seeds/scenarios/620_site_verification.sql`. Every page of a tenant's
 * site carries the codes, so they are not saved on a tenant another suite
 * reads pages of.
 */
export const WEB_ADMIN_SITE_VERIFICATION_BASE_URL = adminBaseUrl("verify");

/** Public site of the same tenant, whose pages carry the codes. */
export const WEB_STOREFRONT_SITE_VERIFICATION_BASE_URL = siteBaseUrl("verify");

/**
 * Public site of the tenant that names its terms and privacy pages, from
 * `db/seeds/scenarios/300_signup_consent.sql`. The nomination is tenant-wide,
 * so the sign-up that asks for consent is not the one another suite drives.
 */
export const WEB_STOREFRONT_SIGNUP_CONSENT_BASE_URL = siteBaseUrl("consent");

/**
 * Public site of the tenant from the same scenario that names one page as both
 * its terms of service and its privacy policy.
 */
export const WEB_STOREFRONT_SIGNUP_SHARED_CONSENT_BASE_URL =
  siteBaseUrl("shared-consent");

/**
 * Public sites of the tenants from `db/seeds/scenarios/350_social_sign_in.sql`.
 * Which providers a tenant offers changes its sign-in screen, so neither is a
 * tenant another suite signs in on.
 */
export const WEB_STOREFRONT_SOCIAL_SIGN_IN_BASE_URL = siteBaseUrl("social");

export const WEB_STOREFRONT_SOCIAL_SIGN_IN_CONSENT_BASE_URL =
  siteBaseUrl("social-consent");

/**
 * The stand-in for Apple's signing keys (`emulators/apple-sign-in`), which
 * signs the ID tokens a spec hands the site as if Apple had issued them.
 */
export const APPLE_SIGN_IN_BASE_URL = envUrl(
  "PUBLIRA_E2E_APPLE_SIGN_IN_BASE_URL",
  "http://127.0.0.1:8410"
);

/**
 * The stand-in for Google's signing keys (`emulators/google-sign-in`), which
 * signs the ID tokens a spec hands the site as if Google had issued them.
 */
export const GOOGLE_SIGN_IN_BASE_URL = envUrl(
  "PUBLIRA_E2E_GOOGLE_SIGN_IN_BASE_URL",
  "http://127.0.0.1:8420"
);

/**
 * The stand-in for Microsoft's signing keys (`emulators/microsoft-sign-in`),
 * which signs the ID tokens a spec hands the site as if Microsoft had issued
 * them.
 */
export const MICROSOFT_SIGN_IN_BASE_URL = envUrl(
  "PUBLIRA_E2E_MICROSOFT_SIGN_IN_BASE_URL",
  "http://127.0.0.1:8430"
);

/**
 * The stand-in for a maintained list of disposable email domains
 * (`emulators/disposable-email-domains`), which the platform policy names.
 */
export const DISPOSABLE_EMAIL_DOMAINS_BASE_URL = envUrl(
  "PUBLIRA_E2E_DISPOSABLE_EMAIL_DOMAINS_BASE_URL",
  "http://127.0.0.1:8400"
);

/**
 * The stand-in for Stripe (`emulators/stripe`), whose API publira server
 * calls and on whose page a spec pays for a checkout.
 */
export const STRIPE_BASE_URL = envUrl(
  "PUBLIRA_E2E_STRIPE_BASE_URL",
  "http://127.0.0.1:8500"
);

/**
 * The stand-in for Paidy (`emulators/paidy`), whose API publira server calls
 * and which serves the fake of Paidy Checkout a spec routes the storefront's
 * request for the script to.
 */
export const PAIDY_BASE_URL = envUrl(
  "PUBLIRA_E2E_PAIDY_BASE_URL",
  "http://127.0.0.1:8800"
);

/**
 * The stand-in for PAY.JP (`emulators/payjp`), whose API publira server calls
 * and on whose checkout page a spec pays.
 */
export const PAYJP_BASE_URL = envUrl(
  "PUBLIRA_E2E_PAYJP_BASE_URL",
  "http://127.0.0.1:8900"
);

/**
 * The stand-in for PayPay (`emulators/paypay`), whose API publira server calls
 * and on whose payment page a spec pays.
 */
export const PAYPAY_BASE_URL = envUrl(
  "PUBLIRA_E2E_PAYPAY_BASE_URL",
  "http://127.0.0.1:8910"
);

/**
 * The stand-in for the App Store (`emulators/app-store`), which issues the keys a
 * tenant stores, makes what the store hands the app once a reader has paid,
 * and sends the store's notifications.
 */
export const APP_STORE_BASE_URL = envUrl(
  "PUBLIRA_E2E_APP_STORE_BASE_URL",
  "http://127.0.0.1:8920"
);

/**
 * The stand-in for Google Play (`emulators/google-play`), which issues the keys a
 * tenant stores, makes what the store hands the app once a reader has paid,
 * and sends the store's notifications.
 */
export const GOOGLE_PLAY_BASE_URL = envUrl(
  "PUBLIRA_E2E_GOOGLE_PLAY_BASE_URL",
  "http://127.0.0.1:8930"
);

/**
 * The stand-in for Google's tag gateway (`emulators/google-tag-gateway`),
 * which web-storefront forwards a tenant's gateway path to and a spec reads
 * what was forwarded from.
 */
export const GOOGLE_TAG_GATEWAY_BASE_URL = envUrl(
  "PUBLIRA_E2E_GOOGLE_TAG_GATEWAY_BASE_URL",
  "http://127.0.0.1:8600"
);

/**
 * The image processing service (`scripts/image-processor.sh`), which a spec
 * calls directly.
 */
export const IMAGE_PROCESSOR_BASE_URL = envUrl(
  "PUBLIRA_E2E_IMAGE_PROCESSOR_BASE_URL",
  "http://127.0.0.1:8090"
);

/**
 * The stand-in for a tenant's webhook receiver
 * (`scripts/webhook-receiver.ts`), by the plain HTTP port a spec hands it a
 * signing secret and reads back what it received on.
 */
export const WEBHOOK_RECEIVER_BASE_URL = envUrl(
  "PUBLIRA_E2E_WEBHOOK_RECEIVER_BASE_URL",
  "http://127.0.0.1:8700"
);

/** The https port of the same process, which the worker delivers to. */
export const WEBHOOK_RECEIVER_HTTPS_BASE_URL = envUrl(
  "PUBLIRA_E2E_WEBHOOK_RECEIVER_HTTPS_BASE_URL",
  "https://127.0.0.1:8701"
);

/**
 * Admin console of the members tenant from
 * `db/seeds/scenarios/290_tenant_members.sql`. Its suite changes who
 * administers the tenant, so it needs a console of its own.
 */
export const WEB_ADMIN_TENANT_MEMBERS_BASE_URL = adminBaseUrl("team");

/**
 * Public site of the tenant whose staff share a contact inbox, from
 * `db/seeds/scenarios/390_contact_workflow.sql`. A message can be assigned to
 * any tenant admin of its tenant, so the suite that hands messages between two
 * of them needs a tenant of its own.
 */
export const WEB_STOREFRONT_CONTACT_WORKFLOW_BASE_URL = siteBaseUrl("desk");

/** Admin console of the same contact-workflow tenant. */
export const WEB_ADMIN_CONTACT_WORKFLOW_BASE_URL = adminBaseUrl("desk");

/**
 * Public site of the commenting tenant from the scenario seed
 * `db/seeds/scenarios/140_episode_comments.sql`.
 *
 * `tenant_config.comment_mode` is tenant-wide, so the one tenant that takes
 * comments is not a tenant any other suite reads episode pages on.
 */
export const WEB_STOREFRONT_EPISODE_COMMENTS_BASE_URL = siteBaseUrl("comment");

/**
 * Public site of the tenant whose comments wait for approval, from the
 * scenario seed `db/seeds/scenarios/150_comment_moderation.sql`.
 *
 * `tenant_config.comment_mode` is tenant-wide, so the tenant that holds
 * comments for approval cannot be the one whose comments publish immediately.
 */
export const WEB_STOREFRONT_COMMENT_MODERATION_BASE_URL =
  siteBaseUrl("moderate");

/** Admin console of the same moderation tenant. */
export const WEB_ADMIN_COMMENT_MODERATION_BASE_URL = adminBaseUrl("moderate");

/**
 * Public site of the tenant that makes readers prove an age, from the scenario
 * seed `db/seeds/scenarios/190_age_verification.sql`.
 *
 * `tenant_config.age_verification` is tenant-wide, so the tenant that checks
 * ages is not one whose rated series another suite opens by confirming.
 */
export const WEB_STOREFRONT_AGE_VERIFICATION_BASE_URL = siteBaseUrl("age");

/** Admin console of the same age-verification tenant. */
export const WEB_ADMIN_AGE_VERIFICATION_BASE_URL = adminBaseUrl("age");

/**
 * Public site of the Japanese-default tenant from the scenario seed
 * `db/seeds/scenarios/080_locale_switching.sql`.
 *
 * Every other seeded tenant saves `en`, so this is the only host where the
 * unprefixed URL is Japanese and `/en/...` is the one that keeps its prefix.
 */
export const WEB_STOREFRONT_JAPANESE_DEFAULT_BASE_URL = siteBaseUrl("locale");

/** Admin console of the same Japanese-default tenant. */
export const WEB_ADMIN_JAPANESE_DEFAULT_BASE_URL = adminBaseUrl("locale");

/**
 * Public site of the tenant that offers Japanese and English alone, from the
 * same scenario seed.
 */
export const WEB_STOREFRONT_BILINGUAL_BASE_URL = siteBaseUrl("bilingual");

/** Host that maps to no tenant at all. */
export const WEB_STOREFRONT_UNKNOWN_TENANT_BASE_URL = withHostname(
  WEB_STOREFRONT_BASE_URL,
  UNKNOWN_TENANT_HOSTNAME
);

/**
 * A Host that has never been resolved before, so tenant resolution has to reach
 * the public API instead of answering from web-storefront's in-process LRU.
 *
 * A name made up per call is on no list of the edge's, so the browser reaches
 * web-storefront on its own port.
 */
export const uncachedTenantBaseUrl = (): string =>
  withHostname(WEB_STOREFRONT_INTERNAL_URL, `outage-${randomUUID()}.localhost`);

/**
 * Public site of the wait-for-free tenant from the scenario seed
 * `db/seeds/scenarios/410_wait_free.sql`.
 *
 * The member spends the ticket the series offers, which is state no suite
 * reading the development seed's episodes should find, so the series is on a
 * tenant of its own.
 */
export const WEB_STOREFRONT_WAIT_FREE_BASE_URL = siteBaseUrl("waitfree");

/**
 * Admin console of the tenant that requires review before publishing, from
 * the scenario seed `db/seeds/scenarios/750_episode_review.sql`.
 *
 * Review is tenant-wide and holds back every scheduled episode, so the suite
 * that turns it on cannot share a tenant with the suites that schedule one.
 */
export const WEB_ADMIN_EPISODE_REVIEW_BASE_URL = adminBaseUrl("review");

/**
 * Public site of the brand settings tenant from the scenario seed
 * `db/seeds/scenarios/960_brand_settings.sql`.
 *
 * A logo, a theme color, or a font shows on every page of the site, so the
 * suite that saves them cannot share a tenant with the suites that read one.
 */
export const WEB_STOREFRONT_BRAND_SETTINGS_BASE_URL = siteBaseUrl("brand");

/** Admin console of the same brand settings tenant. */
export const WEB_ADMIN_BRAND_SETTINGS_BASE_URL = adminBaseUrl("brand");

/**
 * Public site of the tenant whose episode pages are delivered as shuffled
 * tiles, from the scenario seed `db/seeds/scenarios/970_shuffled_pages.sql`.
 */
export const WEB_STOREFRONT_SHUFFLED_PAGES_BASE_URL = siteBaseUrl("shuffled");

/** Admin console of the same tenant. */
export const WEB_ADMIN_SHUFFLED_PAGES_BASE_URL = adminBaseUrl("shuffled");

/**
 * Public site of the tenant whose staff choose how episode pages are
 * delivered, from the scenario seed `db/seeds/scenarios/980_page_delivery.sql`.
 */
export const WEB_STOREFRONT_PAGE_DELIVERY_BASE_URL =
  siteBaseUrl("page-delivery");

/** Admin console of the same tenant. */
export const WEB_ADMIN_PAGE_DELIVERY_BASE_URL = adminBaseUrl("page-delivery");

/**
 * A public ID no record has and no run has requested, so no `"use cache"` entry
 * can answer it and the render has to reach the API. It is twelve Base58
 * characters because the storefront answers any other shape with 404 without
 * asking the API; hexadecimal with `0` replaced stays inside that alphabet.
 */
export const uncachedPublicId = (): string =>
  randomBytes(6).toString("hex").replaceAll("0", "z");
