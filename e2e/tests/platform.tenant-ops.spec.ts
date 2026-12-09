import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  applyScenarioSql,
  deleteTenantsByPublicIds,
  querySql,
} from "../src/db";
import { fillField } from "../src/forms";
import {
  confirmDangerAction,
  createTenantViaUi,
  formMessage,
  signInAsScenarioPlatformOperator,
  signInAsSeedPlatformSuperAdmin,
  signOutPlatform,
  submitTenantForm,
} from "../src/platform";
import {
  PLATFORM_OPERATORS_SCENARIO,
  uniqueSuffix,
} from "../src/scenarios/platform-tenants";
import {
  WEB_ADMIN_INTERNAL_URL,
  WEB_STOREFRONT_INTERNAL_URL,
  WEB_PLATFORM_BASE_URL,
} from "../src/urls";

const platformUrl = (pathname: string): string =>
  `${WEB_PLATFORM_BASE_URL}${pathname}`;

const withHostname = (baseUrl: string, hostname: string): string => {
  const url = new URL(baseUrl);
  url.hostname = hostname;

  return url.toString().replace(/\/$/u, "");
};

/**
 * Visible detail-page fields. After the create form redirects here it stays
 * mounted in the router bfcache, so both pages' inputs are in the document at
 * once; the visibility filter keeps the hidden page out.
 */
const tenantNameInput = (page: Page): Locator =>
  page
    .getByRole("textbox", { name: /^Tenant name/u })
    .filter({ visible: true })
    .first();

const tenantDomainInput = (page: Page): Locator =>
  page
    .getByRole("textbox", { name: /^Domain/u })
    .filter({ visible: true })
    .first();

const tenantAdminDomainInput = (page: Page): Locator =>
  page
    .getByRole("textbox", { name: /^Admin domain/u })
    .filter({ visible: true })
    .first();

const tenantImageDomainInput = (page: Page): Locator =>
  page
    .getByRole("textbox", { name: /^Image host/u })
    .filter({ visible: true })
    .first();

const tenantNameForm = (page: Page): Locator =>
  page
    .locator("form")
    .filter({ has: page.getByRole("textbox", { name: /^Tenant name/u }) })
    .filter({ visible: true })
    .first();

const tenantDomainForm = (page: Page): Locator =>
  page
    .locator("form")
    .filter({ has: page.getByRole("textbox", { name: /^Domain/u }) })
    .filter({ visible: true })
    .first();

/**
 * Platform Console → platform API → public/admin tenant resolution.
 *
 * Login is a prerequisite helper (full auth coverage is
 * `platform.auth.spec.ts`). Each test uses a unique name/domain so runs do not
 * depend on leftover rows. Tenants created during the suite are deleted in
 * `afterEach` so `task e2e:test` against a long-lived stack does not
 * accumulate rows.
 */
test.describe("platform tenant operations", () => {
  /** Tenant public_ids created in the current test; drained by afterEach. */
  let createdTenantIds: string[] = [];

  test.beforeEach(async ({ page }) => {
    createdTenantIds = [];
    await signInAsSeedPlatformSuperAdmin(page);
  });

  test.afterEach(() => {
    deleteTenantsByPublicIds(createdTenantIds);
    createdTenantIds = [];
  });

  const trackTenant = (publicId: string): string => {
    createdTenantIds.push(publicId);

    return publicId;
  };

  test("creates a tenant and reads it back in the list and the detail", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const name = `E2E Platform Tenant ${suffix}`;
    const domain = `e2e-${suffix}.localhost`;
    const adminDomain = `admin.e2e-${suffix}.localhost`;

    const tenantId = trackTenant(
      await createTenantViaUi(page, { adminDomain, domain, name })
    );

    await expect(page).toHaveURL(new RegExp(`/tenants/${tenantId}`, "u"));
    await expect(
      page.getByRole("heading", { name: `Tenant: ${name}` })
    ).toBeVisible();
    await expect(page.getByText("Active").first()).toBeVisible();
    await expect(tenantNameInput(page)).toHaveValue(name);
    await expect(tenantDomainInput(page)).toHaveValue(domain);
    await expect(tenantAdminDomainInput(page)).toHaveValue(adminDomain);

    // The list names the tenant rather than showing its public id: an
    // identifier belongs on the detail screen, which is where the row's own
    // link leads and where this test read it above.
    await page.goto(platformUrl("/tenants"));
    await expect(page.getByText(name)).toBeVisible();
    await expect(
      page
        .locator("tr", { hasText: name })
        .getByRole("link", { name: "Details" })
    ).toHaveAttribute("href", `/tenants/${tenantId}`);
    await expect(
      page.locator("tr", { hasText: name }).getByText("Active")
    ).toBeVisible();
  });

  test("a tenant created from the list is in the list the console links back to", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const name = `E2E Linked Tenant ${suffix}`;
    const main = page.getByRole("main");

    // Loaded once before the tenant exists; the rest are client navigations.
    // Not the list sign-in lands on: setting the cookie empties the router cache.
    await page.goto(platformUrl("/tenants"));
    await expect(
      main.getByRole("heading", { level: 1, name: "Tenants" })
    ).toBeVisible();
    await expect(main.getByText(name)).toHaveCount(0);

    await main.getByRole("link", { name: "Create tenant" }).click();
    trackTenant(
      await submitTenantForm(page, { domain: `e2e-${suffix}.localhost`, name })
    );

    await main
      .getByRole("link", { name: "Back to list" })
      .filter({ visible: true })
      .click();
    await expect(page).toHaveURL(platformUrl("/tenants"));
    await expect(
      main.locator("tr", { hasText: name }).filter({ visible: true })
    ).toBeVisible();
  });

  test("updates name and domain, and the tenant detail shows the new values", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const name = `E2E Edit Tenant ${suffix}`;
    const domain = `e2e-edit-${suffix}.localhost`;
    const adminDomain = `admin.e2e-edit-${suffix}.localhost`;

    const tenantId = trackTenant(
      await createTenantViaUi(page, { adminDomain, domain, name })
    );

    const editedName = `${name} (edited)`;
    await fillField(tenantNameInput(page), editedName);
    await tenantNameForm(page).getByRole("button", { name: "Save" }).click();
    await expect(formMessage(page)).toContainText("Saved.");
    // Re-fetch so the server-rendered heading and input defaults match the save.
    await page.goto(platformUrl(`/tenants/${tenantId}`));
    await expect(tenantNameInput(page)).toHaveValue(editedName);
    await expect(
      page.getByRole("heading", { name: `Tenant: ${editedName}` })
    ).toBeVisible();

    const newDomain = `e2e-edit2-${suffix}.localhost`;
    const newAdminDomain = `admin.e2e-edit2-${suffix}.localhost`;
    await fillField(tenantDomainInput(page), newDomain);
    await fillField(tenantAdminDomainInput(page), newAdminDomain);
    await tenantDomainForm(page).getByRole("button", { name: "Save" }).click();
    await expect(formMessage(page)).toContainText("Saved.");

    // Reload pins the server-side re-fetch, not just client form state.
    await page.goto(platformUrl(`/tenants/${tenantId}`));
    await expect(tenantNameInput(page)).toHaveValue(editedName);
    await expect(tenantDomainInput(page)).toHaveValue(newDomain);
    await expect(tenantAdminDomainInput(page)).toHaveValue(newAdminDomain);
  });

  test("sets an image host, refuses one another tenant holds, and clears it", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const name = `E2E Image Host Tenant ${suffix}`;
    const domain = `e2e-img-${suffix}.localhost`;
    const imageDomain = `images.e2e-img-${suffix}.localhost`;
    const otherDomain = `e2e-img-other-${suffix}.localhost`;

    trackTenant(
      await createTenantViaUi(page, {
        domain: otherDomain,
        name: `E2E Image Host Neighbour ${suffix}`,
      })
    );

    const tenantId = trackTenant(
      await createTenantViaUi(page, { domain, imageDomain, name })
    );

    await expect(tenantImageDomainInput(page)).toHaveValue(imageDomain);
    await expect(
      page.getByText(`Storefront images will be served on ${imageDomain}.`)
    ).toBeVisible();

    await fillField(tenantImageDomainInput(page), otherDomain);
    await tenantDomainForm(page).getByRole("button", { name: "Save" }).click();
    await expect(formMessage(page)).toContainText(
      "This image host is already in use."
    );

    await page.goto(platformUrl(`/tenants/${tenantId}`));
    await expect(tenantImageDomainInput(page)).toHaveValue(imageDomain);

    await fillField(tenantImageDomainInput(page), "");
    await tenantDomainForm(page).getByRole("button", { name: "Save" }).click();
    await expect(formMessage(page)).toContainText("Saved.");

    await page.goto(platformUrl(`/tenants/${tenantId}`));
    await expect(tenantImageDomainInput(page)).toHaveValue("");
    await expect(
      page.getByText(
        `If no image host is set, storefront images are served on ${domain}.`
      )
    ).toBeVisible();
    expect(
      querySql(`
        SELECT COALESCE(image_domain, '')
        FROM tenants
        WHERE public_id = '${tenantId}'
        LIMIT 1
      `)
    ).toBe("");
  });

  /**
   * The hosts are made up per run, because web-storefront and web-admin each
   * keep a host's tenant for minutes and a host reused across runs would answer
   * from that cache. A made-up host is on no list of the edge's, so the browser
   * reaches each app on its own port, and the tenant is stored on that port.
   */
  test("domain / admin_domain reach tenant resolution in web-storefront and web-admin", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const name = `E2E Domain Tenant ${suffix}`;
    const hostname = `e2e-dom-${suffix}.localhost`;
    const adminHostname = `admin.${hostname}`;
    const storefrontPort = new URL(WEB_STOREFRONT_INTERNAL_URL).port;
    const adminPort = new URL(WEB_ADMIN_INTERNAL_URL).port;
    const domain = `${hostname}:${storefrontPort}`;
    const adminDomain = `${adminHostname}:${adminPort}`;

    const tenantId = trackTenant(
      await createTenantViaUi(page, { adminDomain, domain, name })
    );

    const storefrontBase = withHostname(WEB_STOREFRONT_INTERNAL_URL, hostname);
    const storefrontResponse = await page.goto(`${storefrontBase}/`);
    expect(storefrontResponse?.status(), await page.content()).toBe(200);
    // A brand new tenant has no work for the top page to open with, so the
    // first section heading is what says the page rendered.
    await expect(
      page.getByRole("heading", { level: 2, name: "New episodes" })
    ).toBeVisible();
    // New tenants have no site description; the tenant name is the site label,
    // shown on the header brand.
    await expect(page.getByRole("link", { exact: true, name })).toBeVisible();

    const adminBase = withHostname(WEB_ADMIN_INTERNAL_URL, adminHostname);
    const adminResponse = await page.goto(`${adminBase}/login`);
    expect(adminResponse?.status(), await page.content()).toBe(200);
    await expect(page.getByLabel(/Email address/u)).toBeVisible();
    // Must not be the unknown-host 404 from proxy.ts.
    await expect(page.getByText("Not Found")).toHaveCount(0);

    // Change domains and confirm resolution follows the new Hosts.
    // Session cookie is host-scoped to platform.localhost and survives the
    // detour through other Hosts.
    await page.goto(platformUrl(`/tenants/${tenantId}`));

    if (page.url().includes("/login")) {
      await signInAsSeedPlatformSuperAdmin(page, `/tenants/${tenantId}`);
    }

    const movedHostname = `e2e-dom2-${suffix}.localhost`;
    const movedAdminHostname = `admin.${movedHostname}`;
    const movedDomain = `${movedHostname}:${storefrontPort}`;
    const movedAdminDomain = `${movedAdminHostname}:${adminPort}`;
    await fillField(tenantDomainInput(page), movedDomain);
    await fillField(tenantAdminDomainInput(page), movedAdminDomain);
    await tenantDomainForm(page).getByRole("button", { name: "Save" }).click();
    await expect(formMessage(page)).toContainText("Saved.");

    // DB is the source of truth; web-storefront keeps a positive-hit LRU for ~5
    // min so the old Host can still answer until the cache entry expires.
    expect(
      querySql(`
        SELECT domain || '|' || COALESCE(admin_domain, '')
        FROM tenants
        WHERE public_id = '${tenantId}'
        LIMIT 1
      `)
    ).toBe(`${movedDomain}|${movedAdminDomain}`);

    const movedHost = withHostname(WEB_STOREFRONT_INTERNAL_URL, movedHostname);
    const movedHostResponse = await page.goto(`${movedHost}/`);
    expect(movedHostResponse?.status(), await page.content()).toBe(200);
    await expect(page.getByRole("link", { exact: true, name })).toBeVisible();

    const movedAdmin = withHostname(WEB_ADMIN_INTERNAL_URL, movedAdminHostname);
    const movedAdminResponse = await page.goto(`${movedAdmin}/login`);
    expect(movedAdminResponse?.status(), await page.content()).toBe(200);
    await expect(page.getByLabel(/Email address/u)).toBeVisible();
  });

  test("suspends and resumes a tenant, and the list reflects the new state", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const name = `E2E Status Tenant ${suffix}`;
    const domain = `e2e-status-${suffix}.localhost`;

    const tenantId = trackTenant(
      await createTenantViaUi(page, { domain, name })
    );

    await confirmDangerAction(page, "Suspend", "Suspend");
    await expect(page.getByRole("button", { name: "Resume" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText("Suspended").first()).toBeVisible();

    await page.goto(platformUrl("/tenants"));
    await expect(
      page.locator("tr", { hasText: name }).getByText("Suspended")
    ).toBeVisible();

    await page.goto(platformUrl(`/tenants/${tenantId}`));
    await page.getByRole("button", { name: "Resume" }).click();
    await expect(page.getByRole("button", { name: "Suspend" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByText("Active").first()).toBeVisible();

    await page.goto(platformUrl("/tenants"));
    await expect(
      page.locator("tr", { hasText: name }).getByText("Active")
    ).toBeVisible();
  });

  test("key operations are recorded in the audit log", async ({ page }) => {
    const suffix = uniqueSuffix();
    const name = `E2E Audit Tenant ${suffix}`;
    const domain = `e2e-audit-${suffix}.localhost`;

    const tenantId = trackTenant(
      await createTenantViaUi(page, { domain, name })
    );

    await fillField(tenantNameInput(page), `${name} (audited)`);
    await tenantNameForm(page).getByRole("button", { name: "Save" }).click();
    await expect(formMessage(page)).toContainText("Saved.");

    await confirmDangerAction(page, "Suspend", "Suspend");
    await expect(page.getByRole("button", { name: "Resume" })).toBeVisible({
      timeout: 30_000,
    });
    await page.getByRole("button", { name: "Resume" }).click();
    await expect(page.getByRole("button", { name: "Suspend" })).toBeVisible({
      timeout: 30_000,
    });

    // Pin each action to this tenant's UUID (target_id). Action labels alone
    // can match leftover rows from earlier runs because cleanup does not
    // delete platform_audit_logs.
    // public_id is Base58 from the server — safe for a single-quoted literal.
    const auditActionCount = (action: string): string =>
      querySql(`
        SELECT COUNT(*)::text
        FROM platform_audit_logs pal
        JOIN tenants t ON pal.target_id = t.id::text
        WHERE t.public_id = '${tenantId}'
          AND pal.target_type = 'tenant'
          AND pal.action = '${action}'
          AND pal.outcome = 'success'
      `);

    expect(auditActionCount("tenant_created"), "tenant_created").toBe("1");
    expect(auditActionCount("tenant_info_updated"), "tenant_info_updated").toBe(
      "1"
    );
    expect(auditActionCount("tenant_suspended"), "tenant_suspended").toBe("1");
    expect(auditActionCount("tenant_resumed"), "tenant_resumed").toBe("1");

    // The audit list surfaces the same event types under their own labels.
    await page.goto(platformUrl("/audit-logs?action=tenant_created"));
    await expect(
      page.getByRole("heading", { name: "Audit logs" })
    ).toBeVisible();
    await expect(
      page.getByText("Created a tenant", { exact: true }).first()
    ).toBeVisible();
    await expect(page.locator("table tbody tr").first()).toBeVisible();

    // Detail deep-link still reaches the tenant we just mutated.
    await page.goto(platformUrl(`/tenants/${tenantId}`));
    await expect(
      page.getByRole("heading", { name: `Tenant: ${name} (audited)` })
    ).toBeVisible();
  });

  test("View audit logs lists only the entries about that tenant", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const otherName = `E2E Audit Other ${suffix}`;
    const name = `E2E Audit Filter ${suffix}`;

    trackTenant(
      await createTenantViaUi(page, {
        domain: `e2e-audit-other-${suffix}.localhost`,
        name: otherName,
      })
    );

    const tenantId = trackTenant(
      await createTenantViaUi(page, {
        domain: `e2e-audit-filter-${suffix}.localhost`,
        name,
      })
    );

    await page.getByRole("link", { name: "View audit logs" }).click();
    await page.waitForURL(
      (url) =>
        url.pathname === "/audit-logs" &&
        url.searchParams.get("tenant_id") === tenantId
    );

    // The tenant page stays mounted in the router bfcache, and its heading
    // reads the same, so only the visible copy is the filter.
    const tenantFilter = page
      .getByText(`Tenant: ${name}`, { exact: true })
      .filter({ visible: true });

    await expect(tenantFilter).toBeVisible();
    const rows = page.locator("table tbody tr");
    await expect(
      rows.filter({ hasText: "Created a tenant" }).filter({ hasText: name })
    ).toHaveCount(1);
    await expect(rows.filter({ hasNotText: name })).toHaveCount(0);

    await page.getByRole("link", { name: "Remove the tenant filter" }).click();
    await page.waitForURL(
      (url) =>
        url.pathname === "/audit-logs" && !url.searchParams.has("tenant_id")
    );
    await expect(tenantFilter).toHaveCount(0);
    await expect(rows.filter({ hasText: otherName }).first()).toBeVisible();
  });

  test("an operator without the required permission cannot create an operator", async ({
    page,
  }) => {
    applyScenarioSql(PLATFORM_OPERATORS_SCENARIO);

    // Drop super-admin session and sign in as platform_operator.
    await signOutPlatform(page);
    await signInAsScenarioPlatformOperator(page, "/operators/new");

    await expect(
      page.getByRole("heading", { name: /Add operator/u }).first()
    ).toBeVisible();

    const suffix = uniqueSuffix();
    await fillField(
      page.getByRole("textbox", { name: /^Name/u }),
      `Denied Operator ${suffix}`
    );
    await fillField(
      page.getByRole("textbox", { name: /^Email address/u }),
      `denied-${suffix}@example.com`
    );
    // Base UI Select trigger is the only combobox on this form.
    await page.getByRole("combobox").click();
    await page.getByRole("option", { name: "Operator" }).click();
    await page.getByRole("button", { name: "Add" }).click();

    await expect(formMessage(page)).toContainText(
      "You do not have permission to perform this action. Go back or use an account that does."
    );
    // Still on the create form — no redirect to the list.
    await expect(page).toHaveURL(/\/operators\/new/u);
  });

  test("an operator without the required permission can still read the tenant list", async ({
    page,
  }) => {
    applyScenarioSql(PLATFORM_OPERATORS_SCENARIO);

    const suffix = uniqueSuffix();
    const name = `E2E Visible Tenant ${suffix}`;
    const domain = `e2e-visible-${suffix}.localhost`;
    trackTenant(await createTenantViaUi(page, { domain, name }));

    await signOutPlatform(page);
    await signInAsScenarioPlatformOperator(page, "/tenants");

    await expect(page.getByText(name)).toBeVisible();
    await page
      .locator("tr", { hasText: name })
      .getByRole("link", { name: "Details" })
      .click();
    await expect(
      page.getByRole("heading", { name: `Tenant: ${name}` })
    ).toBeVisible();
  });

  test("the default language select keeps its label and description once hydrated", async ({
    page,
  }) => {
    await page.goto(platformUrl("/tenants/new"));
    const select = page.getByRole("combobox", { name: /^Default language/u });

    // An async Server Component renders this Select, and Base UI publishes
    // the label and description ids from effects. Choosing an option proves
    // the trigger hydrated before the references are read.
    await select.click();
    await page.getByRole("option", { name: "English" }).click();
    await expect(select).toHaveText("English");

    await expect(select).toHaveAccessibleName(/^Default language/u);
    await expect(select).toHaveAccessibleDescription(
      "The language this tenant's consoles and site start in. Its administrators can change it later in the tenant admin console."
    );
  });

  test("a missing required field shows an error", async ({ page }) => {
    await page.goto(platformUrl("/tenants/new"));
    await fillField(
      page.getByRole("textbox", { name: /^Tenant name/u }),
      `E2E Invalid ${uniqueSuffix()}`
    );
    // Leave domain empty — HTML required may block submit; clear via fill and
    // also try submit. If native validation blocks, the test still documents
    // the server-side path when domain is whitespace-only after bypass.
    await fillField(tenantDomainInput(page), "   ");
    await page.getByRole("button", { name: "Create" }).click();

    // Either browser constraint validation keeps us on the form, or the server
    // action answers with an error. Never a successful redirect.
    await expect(page).toHaveURL(/\/tenants\/new/u);
    const domainInput = tenantDomainInput(page);

    const validationMessage = await domainInput.evaluate(
      (el: HTMLInputElement) => el.validationMessage
    );

    if (validationMessage) {
      expect(validationMessage.length).toBeGreaterThan(0);
    } else {
      await expect(formMessage(page)).toContainText(
        /Tenant name and domain are required|required/u
      );
    }
  });
});
