import type { Browser, Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { selectOption, signInAsAdmin } from "../src/admin";
import { applyScenarioSql } from "../src/db";
import { fillField } from "../src/forms";
import {
  clearMessagesTo,
  countArrivedMessagesTo,
  linkFrom,
  waitForMessageTo,
} from "../src/mail";
import { outboxCheckpoint, waitForWorker } from "../src/outbox";
import {
  TENANT_MEMBERS_ADMIN,
  TENANT_MEMBERS_EDITOR,
  TENANT_MEMBERS_INVITEE,
  TENANT_MEMBERS_SCENARIO,
  TENANT_MEMBERS_TENANT,
} from "../src/scenarios/tenant-members";
import { adminUrl, WEB_ADMIN_TENANT_MEMBERS_BASE_URL } from "../src/urls";

/**
 * A tenant admin managing who else can use the console: inviting an
 * administrator and an editor who accept on the acceptance screen, granting a
 * role to an existing account, changing and removing members, and being
 * stopped before the tenant is left without an admin. None of it touches the
 * Platform Console.
 */

const MEMBERS_PATH = "/members";
const ACCEPT_INVITE_PATH = "/accept-invite";
const SECOND_INVITEE = "team-second-invitee@example.com";

const EDITOR_INVITEE = {
  email: "team-editor-invitee@example.com",
  name: "Team E2E Editor Invitee",
  password: "editor-invitee-pass-3795",
} as const;

const LAST_ADMIN_DEMOTE =
  "This member is the tenant's last tenant admin. Make someone else a tenant admin before changing this role.";

const LAST_ADMIN_REMOVE =
  "This member is the tenant's last tenant admin. Make someone else a tenant admin before removing them.";

const openMembers = async (page: Page): Promise<void> => {
  await page.goto(adminUrl(MEMBERS_PATH, WEB_ADMIN_TENANT_MEMBERS_BASE_URL));
  await expect(
    page.getByRole("heading", { level: 1, name: "Members" })
  ).toBeVisible();
};

// The page is a <section> as well, and holds both headings; only the sections
// inside it hold one list each.
const membersSection = (page: Page): Locator =>
  page.locator("section section").filter({
    has: page.getByRole("heading", { exact: true, level: 2, name: "Members" }),
  });

const invitationsSection = (page: Page): Locator =>
  page.locator("section section").filter({
    has: page.getByRole("heading", {
      exact: true,
      level: 2,
      name: "Invitations",
    }),
  });

const memberRow = (page: Page, email: string): Locator =>
  membersSection(page).getByRole("row").filter({ hasText: email });

const invitationRow = (page: Page, email: string): Locator =>
  invitationsSection(page).getByRole("row").filter({ hasText: email });

const changeRole = async (
  page: Page,
  row: Locator,
  roleLabel: string
): Promise<void> => {
  await selectOption(page, row.getByRole("combobox"), roleLabel);
  await row.getByRole("button", { name: "Change role" }).click();
};

const confirmIn = async (
  page: Page,
  row: Locator,
  trigger: string,
  confirm: string
): Promise<void> => {
  await row.getByRole("button", { name: trigger }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: confirm })
    .click();
};

const invite = async (
  page: Page,
  email: string,
  roleLabel: string
): Promise<void> => {
  await fillField(page.getByLabel("Email address to invite"), email);
  await selectOption(
    page,
    // The required mark is part of the label, and every member row has a
    // combobox named "Role of …".
    page.getByRole("combobox", { name: /^Role\W*$/u }),
    roleLabel
  );
  await page.getByRole("button", { name: "Send invitation" }).click();
};

/**
 * Follows the mailed link in a browser with no admin session, as the invitee
 * would, and signs them in once the account exists.
 */
const acceptInvitation = async (
  browser: Browser,
  invitee: { email: string; name: string; password: string },
  nextPath: string,
  signedIn: (page: Page) => Promise<void>
): Promise<void> => {
  const message = await waitForMessageTo(invitee.email);
  const invitation = linkFrom(message, ACCEPT_INVITE_PATH);

  const inviteeContext = await browser.newContext();

  try {
    const page = await inviteeContext.newPage();
    // The mailed link itself, which names the tenant's console on this
    // stack's edge rather than an https origin nothing here serves.
    await page.goto(invitation);
    await fillField(page.getByLabel("Full name"), invitee.name);
    await fillField(
      // The required mark is part of the label, so "Password" alone matches both.
      page.getByLabel(/^Password\W*$/u),
      invitee.password
    );
    await fillField(page.getByLabel("Password (confirm)"), invitee.password);
    await page.getByRole("button", { name: "Accept invitation" }).click();
    await page.waitForURL((url) => url.pathname.endsWith("/login"));

    await signInAsAdmin(
      page,
      invitee,
      nextPath,
      WEB_ADMIN_TENANT_MEMBERS_BASE_URL
    );
    await signedIn(page);
  } finally {
    await inviteeContext.close();
  }
};

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  applyScenarioSql(TENANT_MEMBERS_SCENARIO);
  await clearMessagesTo(TENANT_MEMBERS_INVITEE.email);
  await clearMessagesTo(TENANT_MEMBERS_EDITOR.email);
  await clearMessagesTo(SECOND_INVITEE);
  await clearMessagesTo(EDITOR_INVITEE.email);
});

test.afterAll(() => {
  applyScenarioSql(TENANT_MEMBERS_SCENARIO);
});

test.describe("tenant members", () => {
  test("an editor sees neither the Members entry nor its route", async ({
    page,
  }) => {
    await signInAsAdmin(
      page,
      TENANT_MEMBERS_EDITOR,
      "/",
      WEB_ADMIN_TENANT_MEMBERS_BASE_URL
    );

    await expect(
      page.getByRole("link", { exact: true, name: "Settings" })
    ).toBeVisible();
    // The entry and the account menu wait on the same read of the operator, so
    // once the menu carries the editor's name the entry has had its answer.
    await expect(
      page.getByRole("button", { name: /Team E2E Editor/u })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { exact: true, name: "Members" })
    ).toHaveCount(0);

    await page.goto(adminUrl(MEMBERS_PATH, WEB_ADMIN_TENANT_MEMBERS_BASE_URL));
    await expect(
      page.getByRole("heading", { name: "Page not found" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 1, name: "Members" })
    ).toHaveCount(0);
  });

  test("refuses to demote or remove the tenant's last admin", async ({
    page,
  }) => {
    await signInAsAdmin(
      page,
      TENANT_MEMBERS_ADMIN,
      "/",
      WEB_ADMIN_TENANT_MEMBERS_BASE_URL
    );
    await page.getByRole("link", { exact: true, name: "Members" }).click();
    await expect(page).toHaveURL(
      adminUrl(MEMBERS_PATH, WEB_ADMIN_TENANT_MEMBERS_BASE_URL)
    );

    const ownRow = memberRow(page, TENANT_MEMBERS_ADMIN.email);
    await changeRole(page, ownRow, "Editor");
    await expect(ownRow.getByText(LAST_ADMIN_DEMOTE)).toBeVisible();

    await confirmIn(page, ownRow, "Remove", "Remove");
    await expect(ownRow.getByText(LAST_ADMIN_REMOVE)).toBeVisible();
  });

  test("invites an administrator who accepts on the acceptance screen", async ({
    browser,
    page,
  }) => {
    await page.clock.install();
    await signInAsAdmin(
      page,
      TENANT_MEMBERS_ADMIN,
      MEMBERS_PATH,
      WEB_ADMIN_TENANT_MEMBERS_BASE_URL
    );
    await invite(page, TENANT_MEMBERS_INVITEE.email, "Tenant admin");
    await expect(
      page.getByText(
        `An invitation to become a tenant admin was sent to ${TENANT_MEMBERS_INVITEE.email}.`
      )
    ).toBeVisible();
    const row = invitationRow(page, TENANT_MEMBERS_INVITEE.email);
    await expect(row.getByText("Pending")).toBeVisible();
    await expect(row.getByText("Tenant admin", { exact: true })).toBeVisible();

    await page.getByRole("link", { exact: true, name: "Dashboard" }).click();
    await expect(
      page.getByRole("heading", { level: 2, name: "Publishing queue" })
    ).toBeVisible();

    await acceptInvitation(
      browser,
      TENANT_MEMBERS_INVITEE,
      MEMBERS_PATH,
      async (invitee) => {
        await expect(
          invitee.getByRole("heading", { level: 1, name: "Members" })
        ).toBeVisible();
      }
    );

    // Nothing tells this browser that the invitee accepted, so its router may
    // show the lists it already holds until they are a minute old.
    await page.clock.fastForward("01:01");
    await page.getByRole("link", { exact: true, name: "Members" }).click();
    await expect(page).toHaveURL(
      adminUrl(MEMBERS_PATH, WEB_ADMIN_TENANT_MEMBERS_BASE_URL)
    );
    await expect(
      invitationRow(page, TENANT_MEMBERS_INVITEE.email).getByText("Accepted")
    ).toBeVisible();
    await expect(
      memberRow(page, TENANT_MEMBERS_INVITEE.email).getByRole("combobox")
    ).toHaveText("Tenant admin");
  });

  // The editor never holds the administrator's role, not even for the moment
  // between accepting and being demoted.
  test("invites an editor who accepts without passing through tenant admin", async ({
    browser,
    page,
  }) => {
    await signInAsAdmin(
      page,
      TENANT_MEMBERS_ADMIN,
      MEMBERS_PATH,
      WEB_ADMIN_TENANT_MEMBERS_BASE_URL
    );
    await invite(page, EDITOR_INVITEE.email, "Editor");
    await expect(
      page.getByText(
        `An invitation to become an editor was sent to ${EDITOR_INVITEE.email}.`
      )
    ).toBeVisible();
    await expect(
      invitationRow(page, EDITOR_INVITEE.email).getByText("Editor", {
        exact: true,
      })
    ).toBeVisible();

    await acceptInvitation(browser, EDITOR_INVITEE, "/", async (invitee) => {
      await expect(
        invitee.getByRole("button", { name: /Team E2E Editor Invitee/u })
      ).toBeVisible();
      await expect(
        invitee.getByRole("link", { exact: true, name: "Members" })
      ).toHaveCount(0);
    });

    await openMembers(page);
    await expect(
      memberRow(page, EDITOR_INVITEE.email).getByRole("combobox")
    ).toHaveText("Editor");
  });

  test("changes and removes a member once another admin exists", async ({
    page,
  }) => {
    await signInAsAdmin(
      page,
      TENANT_MEMBERS_ADMIN,
      MEMBERS_PATH,
      WEB_ADMIN_TENANT_MEMBERS_BASE_URL
    );

    const inviteeRow = memberRow(page, TENANT_MEMBERS_INVITEE.email);
    await changeRole(page, inviteeRow, "Auditor");
    await expect(inviteeRow.getByText("Role updated.")).toBeVisible();
    await expect(inviteeRow.getByRole("combobox")).toHaveText("Auditor");

    await confirmIn(page, inviteeRow, "Remove", "Remove");
    await expect(page.getByText("Member removed.")).toBeVisible();
    await expect(inviteeRow).toHaveCount(0);
  });

  test("grants the role on the spot to an address that already has an account", async ({
    page,
  }) => {
    await signInAsAdmin(
      page,
      TENANT_MEMBERS_ADMIN,
      MEMBERS_PATH,
      WEB_ADMIN_TENANT_MEMBERS_BASE_URL
    );

    // Only Tenant admin replaces a role the account already holds; any other
    // change is the member list's.
    await invite(page, TENANT_MEMBERS_EDITOR.email, "Auditor");
    await expect(
      page.getByText(
        `${TENANT_MEMBERS_EDITOR.email} already holds a role in this console. Change it in the member list instead.`
      )
    ).toBeVisible();
    await expect(
      memberRow(page, TENANT_MEMBERS_EDITOR.email).getByRole("combobox")
    ).toHaveText("Editor");

    const checkpoint = outboxCheckpoint(TENANT_MEMBERS_TENANT.publicId);
    await invite(page, TENANT_MEMBERS_EDITOR.email, "Tenant admin");

    await expect(
      page.getByText(
        `${TENANT_MEMBERS_EDITOR.email} already has an account in this tenant and is now a tenant admin. No invitation email was sent.`
      )
    ).toBeVisible();
    await expect(
      memberRow(page, TENANT_MEMBERS_EDITOR.email).getByRole("combobox")
    ).toHaveText("Tenant admin");
    await waitForWorker(checkpoint);
    expect(await countArrivedMessagesTo(TENANT_MEMBERS_EDITOR.email)).toBe(0);
  });

  test("resends and cancels a pending invitation", async ({ page }) => {
    await signInAsAdmin(
      page,
      TENANT_MEMBERS_ADMIN,
      MEMBERS_PATH,
      WEB_ADMIN_TENANT_MEMBERS_BASE_URL
    );
    await invite(page, SECOND_INVITEE, "Auditor");
    await expect(
      page.getByText(
        `An invitation to become an auditor was sent to ${SECOND_INVITEE}.`
      )
    ).toBeVisible();

    const row = invitationRow(page, SECOND_INVITEE);
    await expect(row.getByText("Auditor", { exact: true })).toBeVisible();
    await row.getByRole("button", { name: "Resend" }).click();
    await expect(row.getByText("The invitation was sent again.")).toBeVisible();

    await confirmIn(page, row, "Cancel invitation", "Cancel invitation");
    await expect(page.getByText("Invitation canceled.")).toBeVisible();
    await expect(row.getByText("Canceled")).toBeVisible();
    await expect(row.getByRole("button", { name: "Resend" })).toHaveCount(0);
  });

  test("labels every change in the audit log", async ({ page }) => {
    await signInAsAdmin(
      page,
      TENANT_MEMBERS_ADMIN,
      "/audit-logs",
      WEB_ADMIN_TENANT_MEMBERS_BASE_URL
    );

    const actions = page.getByRole("table");
    await Promise.all(
      [
        "Member invited",
        "Invitation resent",
        "Invitation canceled",
        "Member role changed",
        "Member removed",
      ].map((label) =>
        expect(actions.getByText(label, { exact: true }).first()).toBeVisible()
      )
    );
  });
});
