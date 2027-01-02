import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  applyScenarioSql,
  deletePlatformOperatorsByEmails,
  querySql,
  quoteSqlLiteral,
} from "../src/db";
import { fillField, statusMessage } from "../src/forms";
import { tokenFromLink, waitForMessageTo } from "../src/mail";
import {
  confirmDangerAction,
  createOperatorViaUi,
  formMessage,
  signInAsPlatformOperator,
  signInAsSeedPlatformSuperAdmin,
  signOutPlatform,
  submitOperatorForm,
} from "../src/platform";
import {
  platformEndUsersTag,
  platformOperatorsTag,
  revalidatePlatformTags,
} from "../src/revalidate";
import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import {
  NOTIFICATION_INBOX_MEMBER,
  NOTIFICATION_INBOX_SCENARIO,
  NOTIFICATION_INBOX_TENANT,
} from "../src/scenarios/notification-inbox";
import {
  PLATFORM_OPERATORS_SCENARIO,
  SCENARIO_DEACTIVATED_OPERATOR,
  SCENARIO_ROLE_CHANGE_OPERATOR,
} from "../src/scenarios/platform-tenants";
import { SEED_ADMIN, SEED_MEMBER } from "../src/scenarios/seed-users";
import {
  expectSessionRevokedFlash,
  fillLoginForm,
  LOGIN_FAILED_MESSAGE,
  PLATFORM_SESSION_COOKIE_NAME,
  sessionCookieValue,
} from "../src/session";
import { uniqueSuffix } from "../src/unique-suffix";
import { platformUrl } from "../src/urls";

/**
 * The role form on an operator detail screen, found by its own save button: it
 * is the only form there, and the select inside is a Base UI trigger rather than
 * a native `<select>`, so the role currently saved is read off that trigger.
 */
const roleForm = (page: Page): Locator =>
  page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Save" }) });

const listRow = (page: Page, text: string): Locator =>
  page.locator("tr", { hasText: text });

/**
 * Open the user list at `path` and follow its Next links until a row naming
 * `name` is on screen, reporting whether one turned up. The list is newest
 * first across every tenant and other suites create readers of their own, so
 * how far down a seeded reader sits depends on how many ran before this one.
 * Each page is a fresh load rather than a click, so the page left behind is
 * not still mounted beside the one searched.
 *
 * The page title and the list are separate Suspense boundaries. The title can
 * be on screen while the table is still the skeleton, and that skeleton has
 * no pager, so the pager is what says the list has resolved.
 */
const showUserRow = async (
  page: Page,
  path: string,
  name: string
): Promise<boolean> => {
  await page.goto(platformUrl(path));

  const pager = page.getByRole("navigation", { name: "User list pagination" });

  try {
    await pager.waitFor({ state: "visible", timeout: 5000 });
  } catch {
    return false;
  }

  if ((await listRow(page, name).count()) > 0) {
    return true;
  }

  await expect(pager.getByText("Next", { exact: true })).toBeVisible();
  const next = pager.getByRole("link", { name: "Next" });

  const nextPath =
    (await next.count()) > 0 ? await next.getAttribute("href") : null;

  return nextPath ? showUserRow(page, nextPath, name) : false;
};

/**
 * Put the operators back and drop what web-platform holds of them: the list
 * and the detail are shared `"use cache"` reads, and the scenario writes their
 * rows straight to Postgres.
 */
const resetOperators = async (): Promise<void> => {
  applyScenarioSql(PLATFORM_OPERATORS_SCENARIO);
  await revalidatePlatformTags([platformOperatorsTag]);
};

/**
 * Open `path` until `ready` reports the state the test expects. Revalidation
 * serves the stale entry once while the refresh runs behind it, so a screen
 * read right after a reset may still show the state before it.
 */
const openWhen = async (
  page: Page,
  path: string,
  ready: () => Promise<boolean>
): Promise<void> => {
  await expect
    .poll(
      async () => {
        await page.goto(platformUrl(path));

        return await ready();
      },
      { message: `${path} never caught up with the reset`, timeout: 30_000 }
    )
    .toBe(true);
};

/**
 * The same locator with the screen the console navigated away from left out.
 *
 * A click on a list's detail link is a client navigation, and the router keeps
 * the list mounted in its bfcache, so both screens' markup is in the document at
 * once. Every value asserted on a detail screen reached that way needs this.
 */
const onlyVisible = (locator: Locator): Locator =>
  locator.filter({ visible: true });

/** The three role labels, which are the only values `Current role` can hold. */
const ROLE_LABELS = /^(?:Auditor|Operator|Super admin)$/u;

/**
 * The role shown in the operator profile card. Each value in that card is a
 * paragraph of its own, and the role badge holds nothing but the label.
 */
const currentRoleValue = (page: Page): Locator =>
  onlyVisible(page.getByRole("paragraph").filter({ hasText: ROLE_LABELS }));

/** The internal UUID an operator's audit rows carry as `target_id`. */
const operatorRowId = (email: string): string =>
  querySql(
    `SELECT id::text FROM platform_users WHERE email = ${quoteSqlLiteral(email)} LIMIT 1`
  );

/**
 * Successful platform audit rows for one operator and one action.
 *
 * Pinned to that operator's UUID, because an action label alone also matches
 * leftover rows from earlier runs: nothing in the suite deletes
 * `platform_audit_logs` until `platform.setup.spec.ts` empties the platform at
 * the very end.
 */
const auditActionCount = (operatorId: string, action: string): string =>
  querySql(`
    SELECT COUNT(*)::text
    FROM platform_audit_logs
    WHERE target_type = 'operator'
      AND target_id = ${quoteSqlLiteral(operatorId)}
      AND action = ${quoteSqlLiteral(action)}
      AND outcome = 'success'
  `);

const changeRoleTo = async (page: Page, roleLabel: string): Promise<void> => {
  const form = roleForm(page);
  await form.getByRole("combobox").click();
  await page.getByRole("option", { exact: true, name: roleLabel }).click();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(statusMessage(form)).toContainText("Role updated.");
};

/**
 * Platform Console → platform API: operator management, the cross-tenant user
 * screens, and one tenant's member list.
 *
 * Operators invited during the suite are deleted in `afterEach`, and the
 * scenario accounts it mutates are restored by re-applying the file that seeds
 * them, so `pnpm test:e2e` against a long-lived stack starts from the same state
 * every time.
 */
test.describe("platform operator management", () => {
  /** Addresses of the operators invited in the current test. */
  let invitedEmails: string[] = [];

  test.beforeEach(async ({ page }) => {
    invitedEmails = [];
    await resetOperators();
    await signInAsSeedPlatformSuperAdmin(page);
  });

  test.afterEach(async () => {
    deletePlatformOperatorsByEmails(invitedEmails);
    invitedEmails = [];
    await resetOperators();
  });

  const trackOperator = (email: string): string => {
    invitedEmails.push(email);

    return email;
  };

  test("invites an operator with a role, and the list shows it", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const name = `E2E Invited Operator ${suffix}`;
    const email = trackOperator(`invited-${suffix}@example.com`);

    await createOperatorViaUi(page, { email, name, roleLabel: "Operator" });

    const row = listRow(page, email);
    await expect(row.getByText(name)).toBeVisible();
    await expect(row.getByText("Operator", { exact: true })).toBeVisible();
    await expect(row.getByText("Active", { exact: true })).toBeVisible();

    // The row's own detail link, so the list is what carries the public_id.
    await row.getByRole("link", { name: "Details" }).click();
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: `Operator: ${name}`,
      })
    ).toBeVisible();
    await expect(onlyVisible(page.getByText(email))).toBeVisible();
    await expect(currentRoleValue(page)).toHaveText("Operator");
  });

  test("mails a new operator the link that sets their first password", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const email = trackOperator(`first-password-${suffix}@example.com`);
    const password = `e2e-first-password-${suffix}`;

    await createOperatorViaUi(page, {
      email,
      name: `E2E First Password Operator ${suffix}`,
      roleLabel: "Auditor",
    });

    // The account's password is one nobody is told, so the mailed link is the
    // only way in.
    const token = tokenFromLink(
      await waitForMessageTo(email),
      "/confirm-password"
    );

    await signOutPlatform(page);
    // The mailed URL names the platform's seeded domain rather than the origin
    // this stack serves web-platform on, so the token is carried over.
    await page.goto(
      platformUrl(`/confirm-password?token=${encodeURIComponent(token)}`)
    );
    await fillField(page.getByLabel(/^New password\s*\*?$/u), password);
    await fillField(
      page.getByLabel(/^New password \(confirm\)\s*\*?$/u),
      password
    );
    await page.getByRole("button", { name: "Set new password" }).click();
    await page.waitForURL((url) => url.pathname.endsWith("/login"));

    await signInAsPlatformOperator(page, { email, password });
    await expect(
      page.getByRole("heading", { level: 1, name: "Tenants" })
    ).toBeVisible();
  });

  test("an operator added from the list is in the list the console returns to", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const email = trackOperator(`linked-${suffix}@example.com`);

    // Loaded once before the operator exists; the rest are client navigations.
    await page.goto(platformUrl("/operators"));
    await expect(
      page.getByRole("heading", { level: 1, name: "Operators" })
    ).toBeVisible();
    await expect(listRow(page, email)).toHaveCount(0);

    await page
      .getByRole("main")
      .getByRole("link", { name: "Add operator" })
      .click();
    await submitOperatorForm(page, {
      email,
      name: `E2E Linked Operator ${suffix}`,
      roleLabel: "Auditor",
    });

    await expect(onlyVisible(listRow(page, email))).toBeVisible();
  });

  test("changes a role, and the new permissions take effect on the next sign-in", async ({
    page,
  }) => {
    const detailPath = `/operators/${SCENARIO_ROLE_CHANGE_OPERATOR.publicId}`;

    const role = roleForm(page).getByRole("combobox");
    await openWhen(page, detailPath, async () => {
      await expect(role).toBeVisible();

      return (await role.textContent()) === "Operator";
    });
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: `Operator: ${SCENARIO_ROLE_CHANGE_OPERATOR.name}`,
      })
    ).toBeVisible();
    await expect(role).toHaveText("Operator");

    await changeRoleTo(page, "Super admin");

    // Re-fetch so the saved role is what the screen reads, not the Action's
    // answer to the form that submitted it.
    await page.goto(platformUrl(detailPath));
    await expect(roleForm(page).getByRole("combobox")).toHaveText(
      "Super admin"
    );

    await page.goto(platformUrl("/operators"));
    await expect(
      listRow(page, SCENARIO_ROLE_CHANGE_OPERATOR.email).getByText(
        "Super admin",
        {
          exact: true,
        }
      )
    ).toBeVisible();

    // What the promotion is worth: inviting an operator is super-admin only, and
    // `platform.tenant-ops.spec.ts` asserts the denial a plain operator gets.
    await signOutPlatform(page);
    await signInAsPlatformOperator(page, SCENARIO_ROLE_CHANGE_OPERATOR);

    const suffix = uniqueSuffix();
    const email = trackOperator(`promoted-${suffix}@example.com`);
    await createOperatorViaUi(page, {
      email,
      name: `E2E Promoted Invite ${suffix}`,
      roleLabel: "Auditor",
    });

    await expect(listRow(page, email).getByText("Auditor")).toBeVisible();
  });

  test("deactivating an operator ends their session and keeps them out of the console", async ({
    browser,
    page,
  }) => {
    const detailPath = `/operators/${SCENARIO_DEACTIVATED_OPERATOR.publicId}`;

    // The operator's own browser, already signed in, as a leaver or a stolen
    // account would be: that session, not only the next sign-in, is what
    // deactivation has to end.
    const operatorContext = await browser.newContext();

    try {
      const operatorPage = await operatorContext.newPage();
      await signInAsPlatformOperator(
        operatorPage,
        SCENARIO_DEACTIVATED_OPERATOR
      );
      await expect(
        operatorPage.getByRole("heading", { level: 1, name: "Tenants" })
      ).toBeVisible();

      const deactivate = page.getByRole("button", {
        exact: true,
        name: "Deactivate",
      });

      await openWhen(page, detailPath, async () => {
        await page
          .getByRole("heading", { level: 1 })
          .waitFor({ state: "visible" });

        return (await deactivate.count()) > 0;
      });
      await confirmDangerAction(page, "Deactivate", "Deactivate");
      await expect(page).toHaveURL(/\/operators(?:[?#]|$)/u);

      await expect(
        listRow(page, SCENARIO_DEACTIVATED_OPERATOR.email).getByText(
          "Inactive",
          { exact: true }
        )
      ).toBeVisible();

      // Deactivation is a status change rather than a delete — the audit trail
      // has to keep naming an account — so the row stays and the detail screen
      // is what reports that there is nothing left to do with it.
      await page.goto(platformUrl(detailPath));
      await expect(page.getByText("Inactive", { exact: true })).toBeVisible();
      await expect(page.getByText("Change role", { exact: true })).toHaveCount(
        0
      );
      await expect(
        page.getByRole("button", { exact: true, name: "Deactivate" })
      ).toHaveCount(0);

      // The cookie still decrypts and is inside its own expiry, so only the API
      // refusing it sends this browser back to sign in, and the console has to
      // drop the cookie rather than keep offering it.
      await operatorPage.goto(platformUrl("/tenants"));
      await expectSessionRevokedFlash(operatorPage);
      expect(
        sessionCookieValue(
          await operatorContext.cookies(),
          PLATFORM_SESSION_COOKIE_NAME
        )
      ).toBeUndefined();

      // Nor does the password open a new one. The sign-in-again notice stays
      // on the form beside the refusal, so the refusal is found by its copy.
      await fillLoginForm(operatorPage, SCENARIO_DEACTIVATED_OPERATOR);
      await expect(
        formMessage(operatorPage).filter({ hasText: LOGIN_FAILED_MESSAGE })
      ).toBeVisible();
      await expect(operatorPage).toHaveURL(/\/login/u);
    } finally {
      await operatorContext.close();
    }
  });

  test("key operations are recorded in the audit log", async ({ page }) => {
    const suffix = uniqueSuffix();
    const name = `E2E Audited Operator ${suffix}`;
    const email = trackOperator(`audited-${suffix}@example.com`);

    await createOperatorViaUi(page, { email, name, roleLabel: "Operator" });
    const operatorId = operatorRowId(email);
    expect(operatorId, `no platform_users row for ${email}`).not.toBe("");

    await listRow(page, email).getByRole("link", { name: "Details" }).click();
    await changeRoleTo(page, "Auditor");

    await confirmDangerAction(page, "Deactivate", "Deactivate");
    await expect(page).toHaveURL(/\/operators(?:[?#]|$)/u);

    expect(
      auditActionCount(operatorId, "operator_created"),
      "operator_created"
    ).toBe("1");
    expect(
      auditActionCount(operatorId, "operator_updated"),
      "operator_updated"
    ).toBe("1");
    // Deactivating keeps the operator listed as Inactive, so the log names it
    // a deactivation rather than a deletion.
    expect(
      auditActionCount(operatorId, "operator_deactivated"),
      "operator_deactivated"
    ).toBe("1");
    expect(
      auditActionCount(operatorId, "operator_deleted"),
      "operator_deleted"
    ).toBe("0");

    // The log screen still surfaces the same event types under its own labels.
    await page.goto(platformUrl("/audit-logs?action=operator_created"));
    await expect(
      page.getByRole("heading", { name: "Audit logs" })
    ).toBeVisible();
    await expect(
      page.getByText("Created an operator", { exact: true }).first()
    ).toBeVisible();
    await expect(page.locator("table tbody tr").first()).toBeVisible();

    const deactivation = page
      .locator("table tbody tr")
      .filter({ hasText: name });

    await page.goto(platformUrl("/audit-logs?action=operator_deactivated"));
    await expect(deactivation).toHaveCount(1);
    await expect(
      deactivation.getByText("Deactivated an operator", { exact: true })
    ).toBeVisible();
    await expect(
      page.getByText("Deleted an operator", { exact: true })
    ).toHaveCount(0);
  });

  test("lists users across tenants and opens one of them", async ({ page }) => {
    applyScenarioSql(NOTIFICATION_INBOX_SCENARIO);
    // The end-user list is a shared `"use cache"` read, which the scenario's
    // write straight to Postgres does not clear.
    await revalidatePlatformTags([platformEndUsersTag]);

    const listPath = "/users?limit=50";
    await openWhen(page, listPath, () =>
      showUserRow(page, listPath, NOTIFICATION_INBOX_MEMBER.name)
    );

    // The list names each reader rather than showing their public id: an
    // identifier belongs on the detail screen, which is where this test picks
    // it up again below.
    await expect(
      listRow(page, NOTIFICATION_INBOX_MEMBER.name).getByRole("link", {
        name: NOTIFICATION_INBOX_TENANT.name,
      })
    ).toHaveAttribute("href", `/tenants/${NOTIFICATION_INBOX_TENANT.publicId}`);

    // Narrowing to one tenant is what proves the two rows come from different
    // ones, rather than from a list whose tenant column is decoration.
    await fillField(
      page.getByRole("searchbox", { name: "Search tenants" }),
      NOTIFICATION_INBOX_TENANT.name
    );
    await page.getByRole("button", { name: "Filter" }).click();
    await expect(listRow(page, NOTIFICATION_INBOX_MEMBER.name)).toBeVisible();
    await expect(listRow(page, SEED_MEMBER.name)).toHaveCount(0);

    await expect
      .poll(() => showUserRow(page, listPath, SEED_MEMBER.name), {
        message: `${SEED_MEMBER.name} is on no page of ${listPath}`,
      })
      .toBe(true);
    await expect(
      listRow(page, SEED_MEMBER.name).getByRole("link", {
        name: SEED_TENANT.name,
      })
    ).toHaveAttribute("href", `/tenants/${SEED_TENANT.publicId}`);
    await listRow(page, SEED_MEMBER.name)
      .getByRole("link", { name: "Details" })
      .click();

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: `User: ${SEED_MEMBER.name}`,
      })
    ).toBeVisible();
    await expect(onlyVisible(page.getByText(SEED_MEMBER.email))).toBeVisible();
    await expect(
      onlyVisible(page.getByText(SEED_MEMBER.publicId))
    ).toBeVisible();
    await expect(
      onlyVisible(
        page.getByRole("link", { exact: true, name: SEED_TENANT.name })
      )
    ).toHaveAttribute("href", `/tenants/${SEED_TENANT.publicId}`);
  });

  test("an end user that does not exist opens the console's not-found screen", async ({
    page,
  }) => {
    await page.goto(platformUrl("/users/does-not-exist"));

    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();
    await expect(page.getByText("Could not display this user")).toHaveCount(0);
  });

  test("finds a reader by email address however it is spelled, and combines it with the status filter", async ({
    page,
  }) => {
    applyScenarioSql(NOTIFICATION_INBOX_SCENARIO);
    await revalidatePlatformTags([platformEndUsersTag]);

    await page.goto(platformUrl("/users"));
    // A capital and a +tag the account was not signed up with: the server
    // compares addresses in their canonical form, so neither hides it.
    await fillField(
      page.getByRole("textbox", { exact: true, name: "Email address" }),
      "Notify-Member+books@Example.com"
    );
    await page.getByRole("button", { name: "Filter" }).click();

    await expect(page).toHaveURL(
      /[?&]email=Notify-Member%2Bbooks%40Example\.com/u
    );
    await expect(listRow(page, NOTIFICATION_INBOX_MEMBER.name)).toBeVisible();
    await expect(listRow(page, SEED_MEMBER.name)).toHaveCount(0);

    // The reader is active, so narrowing the same address to suspended
    // accounts leaves nothing, and the table says the filters did it.
    const email = encodeURIComponent(NOTIFICATION_INBOX_MEMBER.email);
    await page.goto(platformUrl(`/users?email=${email}&status=suspended`));
    await expect(
      page.getByText("No readers match these filters.", { exact: true })
    ).toBeVisible();
    await page.goto(platformUrl(`/users?email=${email}&status=active`));
    await expect(listRow(page, NOTIFICATION_INBOX_MEMBER.name)).toBeVisible();

    await page.goto(
      platformUrl(`/users?email=${encodeURIComponent("nobody@example.com")}`)
    );
    await expect(
      page.getByText("No reader on any tenant has this email address.")
    ).toBeVisible();
  });

  test("points to the tenant's Members when the address searched for is staff's", async ({
    page,
  }) => {
    await page.goto(
      platformUrl(`/users?email=${encodeURIComponent(SEED_ADMIN.email)}`)
    );

    await expect(
      page.getByText(
        "No reader on any tenant has this email address. An account with a role in a tenant's console is managed from that tenant's Members.",
        { exact: true }
      )
    ).toBeVisible();
    await expect(listRow(page, SEED_ADMIN.name)).toHaveCount(0);
  });

  test("lists a tenant's members from the tenant detail", async ({ page }) => {
    await page.goto(platformUrl(`/tenants/${SEED_TENANT.publicId}`));
    await page.getByRole("link", { name: "Members" }).click();

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: `Members: ${SEED_TENANT.name}`,
      })
    ).toBeVisible();

    // Rows are matched on the name cell rather than on the row's whole text:
    // the address would also select the scenario admin `auth-admin@example.com`,
    // which ends in the seeded admin's whole address, and `hasText` is a
    // case-insensitive substring match that the role cell `Tenant admin`
    // satisfies as readily as the display name `Tenant Admin` does. `exact`
    // matching on the cell is case-sensitive, so it tells those two apart.
    //
    // A tenant's members are its staff — the accounts `/users` leaves out,
    // because that screen lists exactly the users with no tenant role.
    const memberRow = (name: string): Locator =>
      page
        .getByRole("row")
        .filter({ has: page.getByRole("cell", { exact: true, name }) });

    const adminRow = memberRow(SEED_ADMIN.name);
    await expect(adminRow.getByText(SEED_ADMIN.email)).toBeVisible();
    await expect(
      adminRow.getByRole("cell", { exact: true, name: "Tenant admin" })
    ).toBeVisible();
    await expect(
      adminRow.getByRole("cell", { exact: true, name: "Active" })
    ).toBeVisible();
    await expect(memberRow(SEED_MEMBER.name)).toHaveCount(0);
  });
});
