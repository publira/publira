import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { signInAsAdmin, signInAsSeedAdmin } from "../src/admin";
import { applyScenarioSql, querySql, quoteSqlLiteral } from "../src/db";
import { browserCookies, requestOnEdge } from "../src/edge-request";
import {
  FORBIDDEN_MESSAGE,
  fillField,
  openClosedForm,
  statusMessage,
} from "../src/forms";
import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import { SEED_ADMIN, SEED_MEMBER } from "../src/scenarios/seed-users";
import {
  TENANT_ROLES_AUDITOR,
  TENANT_ROLES_EDITOR,
  TENANT_ROLES_SCENARIO,
} from "../src/scenarios/tenant-roles";
import { adminUrl } from "../src/urls";

/** Sidebar entries whose screens only a tenant admin may use. */
const ADMIN_ONLY_ENTRIES = [
  "Readers",
  "Contact messages",
  "Access tickets",
  "Revenue",
  "Royalties",
  "Purchases",
  "Reconciliation",
  "Promotion codes",
  "Subscription plans",
  "Payment methods",
  "Email",
  "Mobile push",
  "Sign-in",
  "Google tag",
  "API keys and webhooks",
  "Members",
  "Audit logs",
] as const;

/** Sidebar entries every member of staff may open. */
const SHARED_ENTRIES = [
  "Series",
  "Comments",
  "Audience",
  "Episodes",
  "Cohorts",
  "App links",
  "Branding",
  "Settings",
] as const;

const EDITOR_ONLY_NOTICE =
  "Only an editor or a tenant admin can change this. You have read-only access.";

const ADMIN_ONLY_NOTICE =
  "Only a tenant administrator can change this setting. You have read-only access.";

const navigationEntry = (page: Page, name: string) =>
  page.getByRole("navigation").getByRole("link", { exact: true, name });

/**
 * The gated entries and the account menu wait on the same read of the
 * operator, so once the menu names them every entry has had its answer.
 */
const waitForOperator = async (page: Page, name: string): Promise<void> => {
  await expect(
    page.getByRole("button", { name: new RegExp(name, "u") })
  ).toBeVisible();
};

/** The sidebar offers every entry of `shown` and none of `hidden`. */
const expectNavigation = async (
  page: Page,
  shown: readonly string[],
  hidden: readonly string[]
): Promise<void> => {
  await Promise.all([
    ...shown.map((name) => expect(navigationEntry(page, name)).toBeVisible()),
    ...hidden.map((name) => expect(navigationEntry(page, name)).toHaveCount(0)),
  ]);
};

const expectNotFound = async (page: Page, pathname: string): Promise<void> => {
  await page.goto(adminUrl(pathname));
  await expect(
    page.getByRole("heading", { name: "Page not found" })
  ).toBeVisible();
};

/**
 * The downloads behind the audit log's and the purchases' buttons are refused
 * as well, so a link copied from an administrator's screen saves nothing.
 */
const expectCsvDownloadsRefused = async (page: Page): Promise<void> => {
  const downloads = await Promise.all(
    ["audit-logs", "purchases"].map(async (name) => {
      const url = adminUrl(`/api/v1/${name}/csv?from=2026-01-01&to=2026-01-31`);

      return await requestOnEdge(page.request, url, {
        headers: await browserCookies(page, url),
      });
    })
  );

  expect(downloads.map((download) => download.status())).toEqual([404, 404]);
};

/** The titles the seeded series is stored under, one per language. */
const storedSeriesTitles = (): string =>
  querySql(`
    SELECT string_agg(st.locale || '=' || st.title, '|' ORDER BY st.locale)
    FROM series_translations st
    JOIN series s ON s.id = st.series_id
    WHERE s.public_id = ${quoteSqlLiteral(SEED_TENANT.series.publicId)};
  `);

/** The taglines the seed tenant's site is stored under, one per language. */
const storedSiteTaglines = (): string =>
  querySql(`
    SELECT string_agg(tct.locale || '=' || tct.site_tagline, '|' ORDER BY tct.locale)
    FROM tenant_config_translations tct
    JOIN tenants t ON t.id = tct.tenant_id
    WHERE t.public_id = ${quoteSqlLiteral(SEED_TENANT.publicId)};
  `);

/**
 * The seeded series, opened by its path: the series the list shows first may be
 * one another spec created and deletes while this one is opening it.
 */
const SERIES_PATH = `/series/${SEED_TENANT.series.publicId}`;

const EPISODE_PATH = `${SERIES_PATH}/episodes/${SEED_TENANT.series.freeEpisodeId}`;

/** The episode opens headed and titled as one being edited, its form open. */
const expectEditableEpisode = async (page: Page): Promise<void> => {
  await page.goto(adminUrl(EPISODE_PATH));
  await expect(
    page.getByRole("heading", { level: 1, name: "Edit episode" })
  ).toBeVisible();
  await expect(page).toHaveTitle(/^Edit episode/u);
  await expect(page.getByRole("textbox", { name: "Title" })).toBeEnabled();
};

/** The app links are read by every role, and changed by an administrator alone. */
const expectAppLinksReadOnly = async (page: Page): Promise<void> => {
  await page.goto(adminUrl("/integrations/app-links"));
  await expect(page.getByText(ADMIN_ONLY_NOTICE)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save the app links" })
  ).toBeDisabled();
  await expect(
    page.getByRole("checkbox", { name: "Links open in the tenant's iOS app" })
  ).toBeDisabled();
};

/**
 * What the console shows each tenant role: an auditor reads what an editor
 * reads and is offered none of its writes, an editor is offered the catalogue
 * but nothing that administers the tenant, and an administrator everything.
 *
 * Not being offered a write is not being refused it, so a role also sends one
 * it is not offered, through the console's own form. One form per role stands
 * for the rest: every console write reaches the API the same way, and
 * `TestDBEveryAdminRPCRefusesTheRolesBelowItsLevel` sends every admin RPC as
 * each role. The spec of a feature closed to a role therefore checks only what
 * its screen offers that role.
 */
test.describe("tenant roles in the console", () => {
  test.beforeAll(() => {
    applyScenarioSql(TENANT_ROLES_SCENARIO);
  });

  test("an auditor is offered nothing that writes", async ({ page }) => {
    await signInAsAdmin(page, TENANT_ROLES_AUDITOR, "/series");
    await waitForOperator(page, TENANT_ROLES_AUDITOR.name);

    await expectNavigation(page, SHARED_ENTRIES, ADMIN_ONLY_ENTRIES);

    // The list offers to view each series, and nothing to create or edit.
    await expect(
      page.getByRole("link", { name: "View" }).first()
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Create series" })).toHaveCount(
      0
    );
    await expect(
      page.getByRole("link", { exact: true, name: "Edit" })
    ).toHaveCount(0);

    // A series opens as the form an editor sees, headed as one being read,
    // every control of it closed under a notice saying why.
    await page.goto(adminUrl(SERIES_PATH));
    await expect(
      page.getByRole("heading", { level: 1, name: "Series details" })
    ).toBeVisible();
    await expect(page.getByText(EDITOR_ONLY_NOTICE)).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Title" })).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Update series" })
    ).toBeDisabled();

    // An episode is headed as one being read, and shows its title, price, and
    // reading period closed with the rest of its fields, and its pages with
    // nothing to move, replace, or delete one by.
    await page.goto(adminUrl(EPISODE_PATH));
    await expect(
      page.getByRole("heading", { level: 1, name: "Episode details" })
    ).toBeVisible();
    await expect(page).toHaveTitle(/^Episode details/u);
    await expect(page.getByText(EDITOR_ONLY_NOTICE)).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Title" })).toBeDisabled();
    await expect(
      page.getByRole("spinbutton", { name: /^Price/u })
    ).toBeDisabled();
    await expect(
      page.getByRole("spinbutton", { name: /^Reading period/u })
    ).toBeDisabled();

    const episodePages = page.getByRole("list", {
      exact: true,
      name: "Registered page images",
    });

    await expect(
      episodePages.getByRole("img", { exact: true, name: "Page 1" })
    ).toBeVisible();
    await expect(
      episodePages.getByRole("button", {
        name: /^(?:Reorder|Replace|Delete) page /u,
      })
    ).toHaveCount(0);

    // The series' episodes are listed with nothing to pick or reorder them by,
    // and each one opens from its row.
    await page.goto(adminUrl(`${SERIES_PATH}/episodes`));

    const episodeRow = page
      .getByRole("list", { exact: true, name: "Episodes" })
      .getByRole("listitem")
      .filter({ hasText: SEED_TENANT.series.freeEpisodeTitle });

    await expect(episodeRow).not.toHaveAttribute("aria-disabled");
    await expect(page.getByRole("button", { name: /^Reorder /u })).toHaveCount(
      0
    );
    await episodeRow.getByRole("link", { exact: true, name: "View" }).click();
    await expect(page).toHaveURL(adminUrl(EPISODE_PATH));
    await expect(
      page.getByRole("heading", { level: 1, name: "Episode details" })
    ).toBeVisible();

    // A screen whose whole purpose is to write is not there at all.
    await expectNotFound(page, "/series/new");

    // The author roles are listed in their order with nothing to change them.
    await page.goto(adminUrl("/creator-roles"));
    await expect(
      page.getByRole("heading", { level: 1, name: "Author roles" })
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Create role" })).toHaveCount(
      0
    );
    await expect(page.getByRole("button", { name: /^Reorder /u })).toHaveCount(
      0
    );

    await expectAppLinksReadOnly(page);

    // Nor is anything only an administrator may read.
    await expectNotFound(page, "/readers");
    await expectNotFound(page, "/integrations/google-tag");
    await expectCsvDownloadsRefused(page);
  });

  test("an auditor who sends a series update anyway is refused", async ({
    page,
  }) => {
    const stored = storedSeriesTitles();

    await signInAsAdmin(page, TENANT_ROLES_AUDITOR, SERIES_PATH);

    const submit = page.getByRole("button", { name: "Update series" });
    await expect(submit).toBeDisabled();
    await openClosedForm(submit);
    await fillField(
      page.getByRole("textbox", { name: "Title" }),
      "Renamed by an auditor"
    );
    await submit.click();

    await expect(
      statusMessage(page).filter({ hasText: FORBIDDEN_MESSAGE })
    ).toBeVisible();
    expect(storedSeriesTitles()).toBe(stored);
  });

  test("an editor is offered the catalogue but nothing that administers the tenant", async ({
    page,
  }) => {
    await signInAsAdmin(page, TENANT_ROLES_EDITOR, "/series");
    await waitForOperator(page, TENANT_ROLES_EDITOR.name);

    await expectNavigation(page, SHARED_ENTRIES, ADMIN_ONLY_ENTRIES);

    await expect(
      page.getByRole("link", { name: "Create series" })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { exact: true, name: "Edit" }).first()
    ).toBeVisible();

    // A series is headed as one being edited, its form open.
    await page.goto(adminUrl(SERIES_PATH));
    await expect(
      page.getByRole("heading", { level: 1, name: "Edit series" })
    ).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Title" })).toBeEnabled();

    // The tenant's settings are read like any member of staff reads them, and
    // only an administrator may change them.
    await page.goto(adminUrl("/settings"));
    await expect(page.getByText(ADMIN_ONLY_NOTICE).first()).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Save the settings" })
    ).toBeDisabled();

    await expectAppLinksReadOnly(page);

    await expectNotFound(page, "/audit-logs");
    // Nor a reader's page, where an administrator suspends a reader or removes
    // their multi-factor authentication.
    await expectNotFound(page, `/readers/${SEED_MEMBER.publicId}`);
    await expectNotFound(page, "/integrations/sign-in");
    await expectNotFound(page, "/integrations/google-tag");
    await expectNotFound(page, "/integrations/api-keys-and-webhooks");
    await expectNotFound(page, "/purchases");
    await expectNotFound(page, "/reconciliation");
    await expectNotFound(page, "/subscription-plans");
    await expectNotFound(page, "/analytics/revenue");
    await expectCsvDownloadsRefused(page);

    // Cohorts is read by every member of staff, and its funnel, which counts
    // purchases, by a tenant admin alone.
    await page.goto(adminUrl("/analytics/cohorts"));
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Retention by sign-up week",
      })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { exact: true, level: 2, name: "Funnel" })
    ).toHaveCount(0);

    await expectEditableEpisode(page);
  });

  test("an editor who sends a tenant setting anyway is refused", async ({
    page,
  }) => {
    const stored = storedSiteTaglines();

    await signInAsAdmin(page, TENANT_ROLES_EDITOR, "/settings");

    const submit = page.getByRole("button", { name: "Save the settings" });
    await expect(submit).toBeDisabled();
    await openClosedForm(submit);
    await fillField(
      page.getByRole("textbox", { name: "Site tagline" }),
      "Set by an editor"
    );
    await submit.click();

    await expect(
      statusMessage(page).filter({ hasText: FORBIDDEN_MESSAGE })
    ).toBeVisible();
    expect(storedSiteTaglines()).toBe(stored);
  });

  test("an administrator is offered every entry", async ({ page }) => {
    await signInAsSeedAdmin(page, "/series");
    await waitForOperator(page, SEED_ADMIN.name);

    await expectNavigation(
      page,
      [...SHARED_ENTRIES, ...ADMIN_ONLY_ENTRIES],
      []
    );
    await expect(
      page.getByRole("link", { name: "Create series" })
    ).toBeVisible();

    await expectEditableEpisode(page);
  });
});
