import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { deleteTenantsByPublicIds, quoteSqlLiteral, runSql } from "../src/db";
import { fillField } from "../src/forms";
import {
  createTenantViaUi,
  signInAsSeedPlatformSuperAdmin,
} from "../src/platform";
import { uniqueSuffix } from "../src/scenarios/platform-tenants";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

const platformUrl = (pathname: string): string =>
  `${WEB_PLATFORM_BASE_URL}${pathname}`;

/**
 * A confirmed user of the tenant who holds no console role yet, with a password
 * its owner set, as a password reset leaves it, so the console gives it a role
 * on the spot.
 */
const seedTenantUser = (
  tenantPublicId: string,
  userPublicId: string,
  email: string
): void => {
  runSql(`
    INSERT INTO users (id, tenant_id, public_id, email, password_hash, name, status, email_verified_at, password_proven_at)
    SELECT uuidv7(), t.id, ${quoteSqlLiteral(userPublicId)}, ${quoteSqlLiteral(email)},
      'unused', 'Members E2E Reader', 'active', NOW(), NOW()
    FROM tenants t
    WHERE t.public_id = ${quoteSqlLiteral(tenantPublicId)};
  `);
};

/**
 * What accepting the tenant's invitations in its own console writes, which the
 * Platform Console is not told about.
 */
const acceptInvitations = (tenantPublicId: string): void => {
  runSql(`
    UPDATE tenant_admin_invitations
    SET accepted_at = NOW()
    WHERE tenant_id = (
      SELECT id FROM tenants WHERE public_id = ${quoteSqlLiteral(tenantPublicId)}
    );
  `);
};

const statusMessage = (page: Page, text: string): Locator =>
  page.getByRole("status").filter({ hasText: text });

const rowFor = (page: Page, email: string): Locator =>
  page.locator("tr", { hasText: email });

const expectAccepted = async (page: Page, email: string): Promise<void> => {
  await expect(
    rowFor(page, email).getByText("Accepted", { exact: true })
  ).toBeVisible();
  await expect(
    rowFor(page, email).getByRole("button", { exact: true, name: "Resend" })
  ).toBeDisabled();
};

/**
 * The Members screen resolves the tenant its URL names once, then addresses the
 * tenant, its members, and its invitations by internal ID. Each operation is
 * driven through the screen so a request that names the wrong field fails here.
 */
test.describe("platform tenant members", () => {
  let tenantPublicId = "";

  test.beforeEach(async ({ page }) => {
    await signInAsSeedPlatformSuperAdmin(page);
    const suffix = uniqueSuffix();
    tenantPublicId = await createTenantViaUi(page, {
      domain: `members-${suffix}.localhost`,
      name: `E2E Members Tenant ${suffix}`,
    });
  });

  test.afterEach(() => {
    deleteTenantsByPublicIds([tenantPublicId]);
    tenantPublicId = "";
  });

  test("adds a member, changes their role, and removes them", async ({
    page,
  }) => {
    const email = `reader-${uniqueSuffix()}@example.com`;
    seedTenantUser(tenantPublicId, uniqueSuffix(), email);

    await page.goto(platformUrl(`/tenants/${tenantPublicId}/members`));
    await fillField(
      page.getByRole("textbox", { name: /^Email address to add/u }),
      email
    );
    await page.getByRole("combobox", { name: /^Role/u }).click();
    await page.getByRole("option", { name: "Editor" }).click();
    await page.getByRole("button", { exact: true, name: "Add member" }).click();

    await expect(statusMessage(page, "Member added.")).toBeVisible();
    await expect(
      rowFor(page, email).getByText("Editor", { exact: true })
    ).toBeVisible();

    await rowFor(page, email)
      .getByRole("button", { exact: true, name: "Change role" })
      .click();

    // The one dialog with the roles, since Confirm it's you can open beside it
    // once the role is submitted.
    const dialog = page
      .getByRole("dialog")
      .filter({ has: page.getByRole("radio", { name: "Auditor" }) });

    await dialog.getByRole("radio", { name: "Auditor" }).check();
    await dialog
      .getByRole("button", { exact: true, name: "Change role" })
      .click();

    // The dialog closes once the role is saved, taking its status line with it.
    await expect(dialog).toBeHidden();
    await expect(
      rowFor(page, email).getByText("Auditor", { exact: true })
    ).toBeVisible();

    await rowFor(page, email)
      .getByRole("button", { exact: true, name: "Remove" })
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { exact: true, name: "Remove" })
      .click();

    await expect(statusMessage(page, "Member removed.")).toBeVisible();
    await expect(rowFor(page, email)).toHaveCount(0);
  });

  test("invites an admin, resends the invitation, and cancels it", async ({
    page,
  }) => {
    const email = `invitee-${uniqueSuffix()}@example.com`;

    await page.goto(platformUrl(`/tenants/${tenantPublicId}/members`));
    await fillField(
      page.getByRole("textbox", { name: /^Email address to invite/u }),
      email
    );
    await page
      .getByRole("button", { exact: true, name: "Invite admin" })
      .click();

    await expect(statusMessage(page, "Invitation email sent.")).toBeVisible();
    await expect(
      rowFor(page, email).getByText("Tenant admin", { exact: true })
    ).toBeVisible();
    await expect(
      rowFor(page, email).getByText("Pending", { exact: true })
    ).toBeVisible();

    await rowFor(page, email)
      .getByRole("button", { exact: true, name: "Resend" })
      .click();
    await expect(statusMessage(page, "Invitation email resent.")).toBeVisible();

    await rowFor(page, email)
      .getByRole("button", { exact: true, name: "Cancel" })
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { exact: true, name: "Cancel invitation" })
      .click();

    await expect(statusMessage(page, "Invitation canceled.")).toBeVisible();
    await expect(
      rowFor(page, email).getByText("Canceled", { exact: true })
    ).toBeVisible();
  });

  const inviteAdmin = async (page: Page, email: string): Promise<void> => {
    await page.goto(platformUrl(`/tenants/${tenantPublicId}/members`));
    await fillField(
      page.getByRole("textbox", { name: /^Email address to invite/u }),
      email
    );
    await page
      .getByRole("button", { exact: true, name: "Invite admin" })
      .click();
    await expect(
      rowFor(page, email).getByText("Pending", { exact: true })
    ).toBeVisible();
  };

  test("shows an invitation accepted a moment ago as accepted when Members is opened again", async ({
    page,
  }) => {
    const email = `invitee-${uniqueSuffix()}@example.com`;
    await inviteAdmin(page, email);

    acceptInvitations(tenantPublicId);

    // Through the console's own navigation, which a cached screen would answer.
    const sections = page.getByRole("main");
    await sections.getByRole("link", { exact: true, name: "Profile" }).click();
    await expect(page).toHaveURL(platformUrl(`/tenants/${tenantPublicId}`));
    await sections.getByRole("link", { exact: true, name: "Members" }).click();

    await expectAccepted(page, email);
  });

  test("refuses to resend an invitation accepted since the screen was opened", async ({
    page,
  }) => {
    const email = `invitee-${uniqueSuffix()}@example.com`;
    await inviteAdmin(page, email);

    acceptInvitations(tenantPublicId);

    await rowFor(page, email)
      .getByRole("button", { exact: true, name: "Resend" })
      .click();

    await expect(
      rowFor(page, email).getByText("This invitation cannot be resent.")
    ).toBeVisible();
    await expectAccepted(page, email);
  });
});
