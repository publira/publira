import type { PlaywrightTestProject } from "@playwright/test";
import { defineConfig, devices } from "@playwright/test";

import { DOCS_ROOT } from "./src/docs-screenshots";
import {
  BROWSER_WS_ENDPOINT,
  WEB_ADMIN_AGE_VERIFICATION_BASE_URL,
  WEB_ADMIN_BASE_URL,
  WEB_STOREFRONT_BASE_URL,
  WEB_ADMIN_COIN_SETTINGS_BASE_URL,
  WEB_STOREFRONT_COINS_BASE_URL,
  WEB_PLATFORM_BASE_URL,
} from "./src/urls";

const isCi = Boolean(process.env.CI);

const desktopChrome = devices["Desktop Chrome"];

/**
 * A tablet held upright, with the touch screen and the coarse pointer that
 * come with one: Chromium reports `pointer: coarse` and `hover: none` for a
 * context with `hasTouch` and `isMobile`, which is what the layouts' touch
 * rules key on. The descriptor names WebKit as its browser, and only Chromium
 * is installed here, so the engine is put back.
 */
const tabletChrome = {
  ...devices["iPad (gen 7)"],
  browserName: "chromium",
} as const;

/**
 * Specs that stop the backend (`stopServer`) or the image processing service
 * (`stopImageProcessor`). One process serves all three Connect namespaces and
 * the images, so they cannot overlap with each other or with the three main
 * projects (those still need the API up). Filename is the contract: a new
 * process-killing spec must match this pattern so it is kept out of the
 * parallel projects. See the isolated projects below.
 */
const processIsolatedSpecs = /\.(?:outage|error-boundary)\./u;

/**
 * The spec that changes the saved platform default locale. `platform_config`
 * is one row for the whole deployment and every console screen without a
 * `publira_locale` cookie renders in the language it names, so this one cannot
 * overlap with the rest of the web-platform project. It is chained after
 * `platform-error-boundary` below, which stops the API it needs.
 */
const platformLocaleSwitchingSpecs = /platform\.locale-switching\./u;

/**
 * The spec that rewrites the role and the status of operators seeded by
 * `030_platform_operators.sql`. `platform.tenant-ops.spec.ts` re-applies that
 * file from inside its own tests, which would reactivate a deactivated operator
 * half-way through an assertion, so this one runs after the web-platform project
 * rather than beside it.
 */
const platformOperatorManagementSpecs = /platform\.operator-management\./u;

/**
 * The spec that rewrites `platform_storage_config`, the one object store every
 * upload and every image read in the stack resolves. It empties the row once
 * and re-saves it, so it runs after the parallel projects rather than beside
 * the suites that upload an eye-catch or read an episode body.
 */
const platformStorageSettingsSpecs = /platform\.storage-settings\./u;

/**
 * The spec that rewrites `platform_webpush_config`, whose key pair and subject
 * the storefront's browser notification switch depends on. It clears the
 * subject once and saves another, so it runs after the parallel projects
 * rather than beside the member settings suite that subscribes a browser.
 */
const platformWebPushSettingsSpecs = /platform\.webpush-settings\./u;

/**
 * The spec that registers the platform's Google and Microsoft clients in
 * `platform_sign_in_config` and removes them again, which changes the sign-in
 * screen every other console suite starts from, so it runs after the parallel
 * projects rather than beside them.
 */
const platformSignInSpecs = /platform\.sign-in\.spec/u;

/**
 * The spec that empties `platform_storage_config` and the Web Push subject to
 * show the configuration overview an unfinished installation, then saves the
 * store again. It runs after the parallel projects for the same reasons the
 * two settings suites above do.
 */
const platformConfigurationStatusSpecs = /platform\.configuration-status\./u;

/**
 * The spec that deletes a tenant and waits for the worker to erase it. The
 * erasure files a notification for every operator, which
 * `platform.notifications.spec.ts` asserts the seeded Super admin does not
 * have, so this one runs after the web-platform project rather than beside it.
 */
const platformTenantDeletionSpecs = /platform\.tenant-deletion\./u;

/**
 * This spec changes its tenant's saved comment mode twice and waits for the
 * public cache to observe each value. It runs after the parallel projects so
 * their requests cannot keep the old mode live while that round trip runs.
 */
const commentModerationSpecs = /admin\.comment-moderation\./u;

/**
 * The spec that changes its tenant's saved age verification rule and waits for
 * the public gate to observe each value. `storefront.age-verification.spec.ts`
 * reads the same tenant through the rule the scenario seeds, so this one runs
 * after the parallel projects rather than beside it.
 */
const ageVerificationSpecs = /admin\.age-verification\./u;

/**
 * The spec that lets tenants issue coins, which `platform_policy_config` holds
 * once for the whole deployment, and has readers spend them on its own
 * tenant's site. `platform.security-policy.spec.ts` turns the same
 * allowance on and off and expects it off when it starts, so this one runs
 * after the parallel projects rather than beside it.
 */
const storefrontCoinsSpecs = /storefront\.coins\./u;

/**
 * The spec that has a tenant administrator set coins up from the console, and
 * the documentation's screenshots of that screen. The screen is offered only
 * while the platform lets tenants issue coins, so both allow it for as long
 * as they run, and follow the storefront's coin suite in the exclusive chain
 * rather than running beside it or the parallel projects.
 */
const adminCoinSettingsSpecs = /admin\.coin-settings\./u;
const docsCoinsSpecs = /admin\.coins\.docs-screenshots\./u;

/**
 * The spec that makes the platform require MFA of tenant administrators, which
 * every console sign-in reads. It runs after the parallel projects so no other
 * suite's administrator is held for an enrollment.
 */
const adminMfaSignInSpecs = /admin\.mfa-sign-in\./u;

/**
 * The spec that makes the platform require multi-factor authentication of every
 * operator, which every Platform Console sign-in reads. It runs after the
 * admin one, so no other suite's operator is held for an enrollment.
 */
const platformMfaSignInSpecs = /platform\.mfa-sign-in\./u;

/**
 * The spec that drives initial setup. `/setup` renders only while the platform
 * has no operator at all, so it empties `platform_users` — the table every
 * console sign-in in the suite reads — and runs last of everything but
 * `server-logs`.
 */
const platformSetupSpecs = /platform\.setup\./u;

/**
 * Timing suites. They report how long the browser took, so they must not share
 * a machine with the other projects; the viewer-performance project below runs
 * them in a group of their own, and after everything else when every group
 * shares one stack.
 */
const performanceSpecs = /\.viewer-performance\./u;

/**
 * The suite that reads what a server process logged rather than what a page
 * showed, so its project below runs last of everything.
 */
const serverLogSpecs = /\/logs\./u;

/**
 * The catalog search suite, which `pnpm e2e:search` runs on its own with the
 * OpenSearch backend selected. It has a project of its own so that run can
 * name it alone; in every other run it runs beside the ordinary projects, on
 * the SQL backend.
 */
const catalogSearchSpecs = /catalog\.search\./u;

/**
 * The spec that rewrites `platform_search_config`, the engine every storefront
 * search answers from, and under `pnpm e2e:search` moves the search off
 * OpenSearch and back. It runs after the catalog search suite rather than
 * beside it, and the `search` group below runs the two on their own.
 */
const platformSearchSettingsSpecs = /platform\.search-settings\./u;

/**
 * The suite that follows one storefront request into the trace it left. It
 * needs every process of the stack tracing, which no other suite's stack does,
 * so it is a group of its own that `pnpm e2e:tracing` runs, and is left out of
 * the run of the whole graph.
 */
const tracePropagationSpecs = /\.trace-propagation\./u;

/**
 * The checks the backup runbook makes of a restore, run by
 * `scripts/backup-and-restore.sh` on the services it restored. They assert on
 * the seed as the backup holds it, so they are a group of their own that only
 * that script runs, and are left out of the run of the whole graph.
 */
const restoreSpecs = /\.restore\./u;

/**
 * The checks `scripts/smoke-upgrade-compose.sh` makes at every step of a
 * rolling upgrade, on a Compose install of the previous release seeded with
 * that release's development seed. They run against that install alone, so
 * they are a group of their own that only that script runs, and are left out
 * of the run of the whole graph.
 */
const upgradeSpecs = /\.upgrade\./u;

/**
 * The suites that record what a screen looks like. In a run of the whole
 * graph they run before every other project, as its dependency, because the
 * state they photograph is the one `pnpm setup:e2e:db` seeded: the admin console
 * lists the series the publishing suites create, and the public catalogue
 * lists the episodes they publish.
 *
 * They also render in a different browser from the rest — the pinned image of
 * `browser/Dockerfile`, reached over `connectOptions` — so a baseline taken on
 * a workstation and the comparison CI runs are rasterized by the same fonts.
 */
const screenshotSpecs = /\.screenshots\./u;

/**
 * The suites that take the user documentation's screenshots. They run before
 * the publishing suites for the reason the suites above do, in the same pinned
 * browser, and write beside the pages under `docs/` rather than under
 * `tests/__screenshots__/`: an image there is part of the page that shows it.
 */
const docsScreenshotSpecs = /\.docs-screenshots\./u;

/**
 * The documentation's screenshot of the Platform Console's initial setup,
 * which only renders while the platform has no operator at all. It empties
 * the operators every other console screen signs in as, so it runs at the end
 * of the exclusive chain, beside `platform-setup`, rather than with the other
 * documentation screenshots.
 */
const docsFirstOperatorSpecs = /platform\.first-operator\.docs-screenshots\./u;

/**
 * Writes the scenario tenants those suites photograph, once, before any of
 * them runs.
 */
const docsScreenshotSetup = /\.docs-screenshots\.setup\./u;

/**
 * The suites that drive the three apps the way a tablet does: across the
 * widths a tablet is held at, and by tapping rather than hovering. They run in
 * projects of their own, under {@link tabletChrome}, so every other project
 * keeps its desktop pointer.
 */
const tabletSpecs = /\.tablet\./u;

const screenshotProjectUse = {
  ...desktopChrome,
  connectOptions: { wsEndpoint: BROWSER_WS_ENDPOINT },
} as const;

/**
 * What the documentation's screenshot projects share: the pinned browser, at
 * the width and the density `docs/README.md` gives for every image.
 */
const docsScreenshotProjectUse = {
  ...screenshotProjectUse,
  deviceScaleFactor: 2,
  viewport: { height: 900, width: 1280 },
} as const;

/** Every project the screenshot suites have to precede. */
const screenshotDependencies = [
  "screenshots-storefront",
  "screenshots-admin",
  "screenshots-platform",
  "docs-screenshots",
];

/**
 * CI runs the suite on `ubuntu-26.04`, which a public repository gets with 4
 * vCPU. Three workers leave headroom for the Next servers, the Go server, and
 * Chromium. The same count is used locally so isolation assumptions match CI.
 */
const workers = 3;

// First, and in the pinned browser: what they record is the state
// `pnpm setup:e2e:db` left, before a publishing suite has put another series in
// the console's list or another episode on the public catalogue.
const screenshotProjects: PlaywrightTestProject[] = [
  {
    name: "screenshots-storefront",
    testMatch: [/storefront\.screenshots\./u],
    use: {
      ...screenshotProjectUse,
      baseURL: WEB_STOREFRONT_BASE_URL,
    },
  },
  {
    name: "screenshots-admin",
    testMatch: [/admin\.screenshots\./u],
    timeout: 120_000,
    use: {
      ...screenshotProjectUse,
      baseURL: WEB_ADMIN_BASE_URL,
    },
  },
  {
    name: "screenshots-platform",
    testMatch: [/platform\.screenshots\./u],
    timeout: 120_000,
    use: {
      ...screenshotProjectUse,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
];

const docsScreenshotProjects: PlaywrightTestProject[] = [
  // Both consoles, in every locale `docs/` has a tree for: each spec names its
  // console's `baseURL` and loops over the locales itself. The image path is
  // `docs/<locale>/<page directory>/<page slug>-<subject>.png`, which
  // `expectDocsScreenshot` passes as the snapshot name. Twice the density, as
  // the website scales the image down to its content column.
  //
  // After the three projects above: a screen the documentation explains has
  // to show what the seed does not hold, such as a comment waiting for
  // approval, so the setup writes the scenario tenants that hold it, and a
  // tenant added while the platform baseline runs is in its tenant list.
  {
    dependencies: [
      "screenshots-storefront",
      "screenshots-admin",
      "screenshots-platform",
    ],
    name: "docs-screenshots-setup",
    testMatch: [docsScreenshotSetup],
  },
  // Test by test rather than file by file: the files are very unequal, and
  // the longest of them would bound the project, and the shard that holds it.
  // A test that saves a state another shot could photograph is in a group
  // that runs every locale's copy of it in order, on one worker.
  {
    dependencies: ["docs-screenshots-setup"],
    fullyParallel: true,
    name: "docs-screenshots",
    snapshotPathTemplate: `${DOCS_ROOT}/{arg}{ext}`,
    testIgnore: [docsScreenshotSetup, docsFirstOperatorSpecs, docsCoinsSpecs],
    testMatch: [docsScreenshotSpecs],
    timeout: 120_000,
    use: docsScreenshotProjectUse,
  },
];

const mainProjects: PlaywrightTestProject[] = [
  {
    dependencies: screenshotDependencies,
    name: "web-storefront",
    testIgnore: [
      /admin\./u,
      /platform\./u,
      processIsolatedSpecs,
      storefrontCoinsSpecs,
      performanceSpecs,
      screenshotSpecs,
      docsScreenshotSpecs,
      serverLogSpecs,
      catalogSearchSpecs,
      tabletSpecs,
      tracePropagationSpecs,
      restoreSpecs,
      upgradeSpecs,
    ],
    use: {
      ...desktopChrome,
      baseURL: WEB_STOREFRONT_BASE_URL,
    },
  },
  // After the screenshots for the reason the three projects around it are:
  // it publishes series of its own on the seed tenant, whose catalogue the
  // screenshot projects photograph.
  {
    dependencies: screenshotDependencies,
    name: "catalog-search",
    testMatch: [catalogSearchSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_STOREFRONT_BASE_URL,
    },
  },
  // Moves the storefront search from one engine to another, so it follows
  // the catalog search suite rather than running beside it.
  {
    dependencies: ["catalog-search"],
    fullyParallel: false,
    name: "platform-search-settings",
    testMatch: [platformSearchSettingsSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
  {
    dependencies: screenshotDependencies,
    name: "web-platform",
    testIgnore: [
      processIsolatedSpecs,
      platformSearchSettingsSpecs,
      platformLocaleSwitchingSpecs,
      platformOperatorManagementSpecs,
      platformStorageSettingsSpecs,
      platformWebPushSettingsSpecs,
      platformSignInSpecs,
      platformConfigurationStatusSpecs,
      platformTenantDeletionSpecs,
      platformSetupSpecs,
      platformMfaSignInSpecs,
      performanceSpecs,
      screenshotSpecs,
      docsScreenshotSpecs,
      serverLogSpecs,
      tabletSpecs,
    ],
    testMatch: [/platform\./u],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
  // After the screenshots for the reason the projects above are: the
  // episodes these open count as views, which the catalogue ranks by.
  {
    dependencies: screenshotDependencies,
    name: "tablet-storefront",
    testMatch: [/storefront\.tablet\./u],
    use: {
      ...tabletChrome,
      baseURL: WEB_STOREFRONT_BASE_URL,
    },
  },
  {
    dependencies: screenshotDependencies,
    name: "tablet-platform",
    testMatch: [/platform\.tablet\./u],
    timeout: 120_000,
    use: {
      ...tabletChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
];

// The slowest of the ordinary projects, by more than the other three
// together, so a group of its own: Playwright shards by test count, which
// only splits a run evenly when its tests take about as long as each other.
const adminProjects: PlaywrightTestProject[] = [
  {
    dependencies: screenshotDependencies,
    name: "web-admin",
    testIgnore: [
      processIsolatedSpecs,
      commentModerationSpecs,
      ageVerificationSpecs,
      adminMfaSignInSpecs,
      adminCoinSettingsSpecs,
      performanceSpecs,
      screenshotSpecs,
      docsScreenshotSpecs,
      serverLogSpecs,
      tabletSpecs,
    ],
    testMatch: [/admin\./u],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_ADMIN_BASE_URL,
    },
  },
  {
    dependencies: screenshotDependencies,
    name: "tablet-admin",
    testMatch: [/admin\.tablet\./u],
    timeout: 120_000,
    use: {
      ...tabletChrome,
      baseURL: WEB_ADMIN_BASE_URL,
    },
  },
];

/**
 * The suites that stop a process or rewrite state the other suites read. Each
 * puts back on teardown what it stopped or rewrote, because the projects after
 * it in the chain expect the state `pnpm setup:e2e:db` left.
 */
const exclusiveProjects: PlaywrightTestProject[] = [
  // Backend outage. `catalog-outage` and the three error-boundary projects call
  // stopServer, which takes all three namespaces down with the one process, so
  // they form a single chain through `dependencies` — one project per filename,
  // because Playwright has no per-project workers and a shared project would
  // still fan its files across the global worker pool. The chain waits for
  // every parallel project, not only the three ordinary ones: one still running
  // when the server stops fails on a refused connection.
  {
    dependencies: [...mainProjects, ...adminProjects].flatMap(({ name }) =>
      name ? [name] : []
    ),
    fullyParallel: false,
    name: "catalog-outage",
    testMatch: [/catalog\.outage\./u],
    use: {
      ...desktopChrome,
      baseURL: WEB_STOREFRONT_BASE_URL,
    },
  },
  {
    dependencies: ["catalog-outage"],
    fullyParallel: false,
    name: "catalog-error-boundary",
    testMatch: [/catalog\.error-boundary\./u],
    use: {
      ...desktopChrome,
      baseURL: WEB_STOREFRONT_BASE_URL,
    },
  },
  // Stops the image processing service instead, which the server converts
  // every image of the stack through.
  {
    dependencies: ["catalog-error-boundary"],
    fullyParallel: false,
    name: "image-delivery-outage",
    testMatch: [/image-delivery\.outage\./u],
    use: {
      ...desktopChrome,
      baseURL: WEB_STOREFRONT_BASE_URL,
    },
  },
  // Restarts the server without the URL of the image processing service.
  {
    dependencies: ["image-delivery-outage"],
    fullyParallel: false,
    name: "admin-page-delivery-outage",
    testMatch: [/admin\.page-delivery\.outage\./u],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_ADMIN_BASE_URL,
    },
  },
  {
    dependencies: ["admin-page-delivery-outage"],
    fullyParallel: false,
    name: "admin-error-boundary",
    testMatch: [/admin\.error-boundary\./u],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_ADMIN_BASE_URL,
    },
  },
  {
    dependencies: ["admin-error-boundary"],
    fullyParallel: false,
    name: "platform-error-boundary",
    testMatch: [/platform\.error-boundary\./u],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
  // Changes the saved platform default locale, which every web-platform
  // screen without a `publira_locale` cookie renders in. Chained after
  // `platform-error-boundary` rather than run beside it: that one stops the
  // platform API, and the rest of the web-platform project reads the console
  // in the language this spec briefly replaces.
  {
    dependencies: ["platform-error-boundary"],
    fullyParallel: false,
    name: "platform-locale-switching",
    testMatch: [platformLocaleSwitchingSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
  // Rewrites the role and the status of the scenario operators the parallel
  // web-platform project re-seeds, so it takes the same treatment as the
  // locale spec above and follows it in the platform chain.
  {
    dependencies: ["platform-locale-switching"],
    fullyParallel: false,
    name: "platform-operator-management",
    testMatch: [platformOperatorManagementSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
  // Rewrites the installation's object store, which every upload and image
  // read resolves, so it follows the operator spec in the platform chain and
  // precedes every project that reads an image.
  {
    dependencies: ["platform-operator-management"],
    fullyParallel: false,
    name: "platform-storage-settings",
    testMatch: [platformStorageSettingsSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
  // Rewrites the installation's Web Push subject, which the storefront reads
  // to offer browser notifications, so it follows the storage spec in the
  // platform chain.
  {
    dependencies: ["platform-storage-settings"],
    fullyParallel: false,
    name: "platform-webpush-settings",
    testMatch: [platformWebPushSettingsSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
  // Registers the platform's Google and Microsoft clients and removes them
  // again, so it follows the Web Push spec in the platform chain.
  {
    dependencies: ["platform-webpush-settings"],
    fullyParallel: false,
    name: "platform-sign-in",
    testMatch: [platformSignInSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
  // Empties the object store and the Web Push subject once more to show the
  // configuration overview an unfinished installation, so it follows the
  // sign-in spec in the platform chain.
  {
    dependencies: ["platform-sign-in"],
    fullyParallel: false,
    name: "platform-configuration-status",
    testMatch: [platformConfigurationStatusSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
  // Deletes a tenant and waits up to minutes for the worker to erase it. It
  // follows the platform chain, past the web-platform project whose inbox
  // spec its notifications would break, and runs beside the rest of the
  // exclusive chain, which `platform-mfa-sign-in` joins it back into before
  // the platform starts requiring multi-factor authentication of its operators.
  {
    dependencies: ["platform-configuration-status"],
    fullyParallel: false,
    name: "platform-tenant-deletion",
    testMatch: [platformTenantDeletionSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
  // This round trip changes a tenant-wide setting and asks web-storefront to
  // read both values through its cache. It follows every parallel project so
  // concurrent requests cannot race either cache revalidation.
  {
    dependencies: [
      "catalog-error-boundary",
      "admin-error-boundary",
      "platform-configuration-status",
    ],
    fullyParallel: false,
    name: "admin-comment-moderation",
    testMatch: [commentModerationSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_ADMIN_BASE_URL,
    },
  },
  // The same shape, on the tenant that makes readers prove an age: the
  // console writes the rule and the storefront is asked to read it back. It
  // follows the moderation round trip rather than running beside it, so the
  // two cache revalidations are never in flight at once.
  {
    dependencies: ["admin-comment-moderation"],
    fullyParallel: false,
    name: "admin-age-verification",
    testMatch: [ageVerificationSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_ADMIN_AGE_VERIFICATION_BASE_URL,
    },
  },
  // Lets tenants issue coins for as long as it runs, which the platform's
  // coin allowance suite expects off, so it follows the last console round
  // trip rather than running beside the parallel projects.
  {
    dependencies: ["admin-age-verification"],
    fullyParallel: false,
    name: "storefront-coins",
    testMatch: [storefrontCoinsSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_STOREFRONT_COINS_BASE_URL,
    },
  },
  // Lets tenants issue coins for as long as it runs too, for the reason the
  // storefront's coin suite does, so it follows that one.
  {
    dependencies: ["storefront-coins"],
    fullyParallel: false,
    name: "admin-coin-settings",
    testMatch: [adminCoinSettingsSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_ADMIN_COIN_SETTINGS_BASE_URL,
    },
  },
  // The documentation's screenshots of the same screen, which needs coins
  // allowed as well, so it follows the suite above rather than running with
  // the other documentation screenshots.
  {
    dependencies: ["admin-coin-settings"],
    fullyParallel: false,
    name: "docs-screenshots-coins",
    snapshotPathTemplate: `${DOCS_ROOT}/{arg}{ext}`,
    testMatch: [docsCoinsSpecs],
    timeout: 120_000,
    use: docsScreenshotProjectUse,
  },
  // Requires MFA of every tenant administrator for as long as it runs, so it
  // follows the last console round trip rather than running beside one.
  {
    dependencies: ["docs-screenshots-coins"],
    fullyParallel: false,
    name: "admin-mfa-sign-in",
    testMatch: [adminMfaSignInSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_ADMIN_BASE_URL,
    },
  },
  // Requires multi-factor authentication of every platform operator for as long as
  // it runs, so it follows the admin one rather than running beside a suite
  // that signs in to the Platform Console.
  {
    dependencies: ["admin-mfa-sign-in", "platform-tenant-deletion"],
    fullyParallel: false,
    name: "platform-mfa-sign-in",
    testMatch: [platformMfaSignInSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
  // Right before `platform-setup`, for the reason given below: the setup
  // screen it photographs needs the platform's operators gone, and it puts
  // them back before its test ends.
  {
    dependencies: ["platform-mfa-sign-in", "viewer-performance"],
    fullyParallel: false,
    name: "docs-screenshots-first-operator",
    snapshotPathTemplate: `${DOCS_ROOT}/{arg}{ext}`,
    testMatch: [docsFirstOperatorSpecs],
    timeout: 120_000,
    use: docsScreenshotProjectUse,
  },
  // After everything, including the timing suite when that shares the
  // stack: it leaves the platform with no operator for as long as it takes
  // to create one through `/setup`, and every console screen in the suite
  // needs one to sign in as. It restores the development seed's platform
  // rows on teardown.
  {
    dependencies: ["docs-screenshots-first-operator"],
    fullyParallel: false,
    name: "platform-setup",
    testMatch: [platformSetupSpecs],
    timeout: 120_000,
    use: {
      ...desktopChrome,
      baseURL: WEB_PLATFORM_BASE_URL,
    },
  },
];

const performanceProjects: PlaywrightTestProject[] = [
  // On its own: it measures elapsed time, so nothing else may be competing
  // for the CPU. On a stack it shares, depending on the tail of every chain
  // above is what empties the worker pool for it.
  {
    dependencies: [
      "catalog-error-boundary",
      "admin-error-boundary",
      "platform-configuration-status",
      "platform-mfa-sign-in",
    ],
    fullyParallel: false,
    name: "viewer-performance",
    testMatch: [performanceSpecs],
    use: {
      ...desktopChrome,
      baseURL: WEB_STOREFRONT_BASE_URL,
    },
  },
];

const restoreProjects: PlaywrightTestProject[] = [
  {
    name: "restore",
    testMatch: [restoreSpecs],
    use: {
      ...desktopChrome,
      baseURL: WEB_STOREFRONT_BASE_URL,
    },
  },
];

const upgradeProjects: PlaywrightTestProject[] = [
  {
    name: "upgrade",
    testMatch: [upgradeSpecs],
    use: {
      ...desktopChrome,
      baseURL: WEB_STOREFRONT_BASE_URL,
    },
  },
];

const tracingProjects: PlaywrightTestProject[] = [
  {
    name: "trace-propagation",
    testMatch: [tracePropagationSpecs],
    use: {
      ...desktopChrome,
      baseURL: WEB_STOREFRONT_BASE_URL,
    },
  },
];

/**
 * The projects CI runs as separate jobs, each on a runner of its own with a
 * stack of its own. `PUBLIRA_E2E_GROUP` names one of them, and the run is then
 * that group's projects alone.
 *
 * The `dependencies` between groups only order work on one shared stack: the
 * screenshot baseline before the documentation's scenario tenants, the
 * screenshot projects before the publishing suites, the outage and
 * deployment-wide suites after the parallel ones, the timing suite after
 * everything. A group run drops them, since another group's projects are not
 * on its stack, and keeps the ones inside the group. A project therefore may
 * not need what another group's project leaves behind.
 *
 * Without `PUBLIRA_E2E_GROUP` the run is every group but `tracing`,
 * `restore`, and `upgrade` on one stack, ordered by the whole graph, which is what
 * `pnpm e2e` does.
 */
const groups = {
  admin: adminProjects,
  // Apart from `screenshots`, so that CI shards it without running the
  // baseline again in every shard.
  "docs-screenshots": docsScreenshotProjects,
  exclusive: exclusiveProjects,
  main: mainProjects,
  performance: performanceProjects,
  // `scripts/backup-and-restore.sh`, on a stack restored from a backup of
  // the seed. No CI matrix entry names it; Test / Restore runs the script.
  restore: restoreProjects,
  screenshots: screenshotProjects,
  // `pnpm e2e:search`, on the OpenSearch backend: the catalog search suite
  // and then the suite that moves the search off the engine and back. No CI
  // matrix entry names it; Test / E2E Search runs it as a job of its own.
  search: mainProjects.filter(({ name }) =>
    ["catalog-search", "platform-search-settings"].includes(name ?? "")
  ),
  // `pnpm e2e:tracing`, on a stack whose every process traces. No other
  // group's stack does, so the run of the whole graph leaves it out.
  tracing: tracingProjects,
  // `scripts/smoke-upgrade-compose.sh`, on a Compose install whose processes
  // the E2E lifecycle did not start. No CI matrix entry names it; Test /
  // Upgrade runs the script.
  upgrade: upgradeProjects,
} satisfies Record<string, PlaywrightTestProject[]>;

type GroupName = keyof typeof groups;

const isGroupName = (name: string): name is GroupName =>
  Object.hasOwn(groups, name);

const groupName = process.env.PUBLIRA_E2E_GROUP?.trim() || undefined;

if (groupName !== undefined && !isGroupName(groupName)) {
  throw new Error(
    `PUBLIRA_E2E_GROUP=${groupName} names no group; use one of ${Object.keys(groups).join(", ")}`
  );
}

const withinGroup = (
  projects: PlaywrightTestProject[]
): PlaywrightTestProject[] => {
  const names = new Set(projects.map(({ name }) => name));

  return projects.map((project) => ({
    ...project,
    dependencies: project.dependencies?.filter((name) => names.has(name)),
  }));
};

const selectedProjects =
  groupName === undefined
    ? [
        ...screenshotProjects,
        ...docsScreenshotProjects,
        ...mainProjects,
        ...adminProjects,
        ...exclusiveProjects,
        ...performanceProjects,
      ]
    : withinGroup(groups[groupName]);

/**
 * Reads what the server processes logged, so every request the run makes has
 * to have been answered first. It is the teardown of every other project —
 * Playwright starts a teardown once the projects naming it and everything
 * depending on them have finished — rather than a project depending on them:
 * a dependency of a sharded project would run in full in every shard, while a
 * teardown runs once per shard, after that shard's own tests, against that
 * shard's own stack.
 */
const serverLogs: PlaywrightTestProject = {
  fullyParallel: false,
  name: "server-logs",
  testMatch: [serverLogSpecs],
};

/**
 * The `upgrade` group runs against a Compose install, whose processes log to
 * Docker rather than under `e2e/.run/logs/`, so there is nothing for
 * `server-logs` to read.
 */
const readsServerLogs = groupName !== "upgrade";

export default defineConfig({
  expect: {
    timeout: 15_000,
  },
  forbidOnly: isCi,
  // File-level parallelism only, but for `docs-screenshots`. Tests in one
  // file stay in order so shared seed accounts and in-file afterEach cleanup
  // do not race. Specs that stop a process are kept off this pool by the
  // isolated projects below.
  fullyParallel: false,
  projects: readsServerLogs
    ? [
        ...selectedProjects.map((project) => ({
          ...project,
          teardown: serverLogs.name,
        })),
        serverLogs,
      ]
    : selectedProjects,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
    // One per CI job, which the E2E report job merges into one HTML report
    // when a job fails. The job names the file through
    // PLAYWRIGHT_BLOB_OUTPUT_NAME, since every job would otherwise write the
    // same `report.zip`.
    ...(isCi ? [["blob"] as const] : []),
  ],
  retries: isCi ? 1 : 0,
  // One directory per screenshot project, named after the screen. The default
  // template ends the file name in the operating system Playwright is running
  // on, which would claim these are per-platform baselines; they are not, since
  // every one of them is rendered by the Linux browser image.
  snapshotPathTemplate: "{testDir}/__screenshots__/{projectName}/{arg}{ext}",
  // Which job a test ran in, once the reports of every job are merged.
  tag: groupName === undefined ? undefined : `@${groupName}`,
  testDir: "./tests",
  timeout: 60_000,
  use: {
    baseURL: WEB_STOREFRONT_BASE_URL,
    screenshot: "only-on-failure",
    trace: "on-first-retry",
    video: "retain-on-failure",
  },
  workers,
});
