import type { Browser, Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  applyScenarioSql,
  deleteTenantsByPublicIds,
  querySql,
  quoteSqlLiteral,
  runSql,
} from "../src/db";
import { FORBIDDEN_MESSAGE, fillField } from "../src/forms";
import { carriesLink, linkFrom, waitForMessageTo } from "../src/mail";
import {
  createTenantViaUi,
  signInAsPlatformOperator,
  signInAsSeedPlatformSuperAdmin,
} from "../src/platform";
import { SEED_MEMBER } from "../src/scenarios/member-announcements";
import {
  PLATFORM_TENANT_MEMBERS_AUDITOR,
  PLATFORM_TENANT_MEMBERS_SCENARIO,
} from "../src/scenarios/platform-tenant-members";
import { uniqueSuffix } from "../src/scenarios/platform-tenants";
import { serverActionAnswered } from "../src/server-action";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

/** The tenant console screen an invitation is accepted on. */
const ACCEPT_INVITE_PATH = "/accept-invite";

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

/** Gives a user of the tenant a console role, as adding them on the screen does. */
const grantRole = (
  tenantPublicId: string,
  email: string,
  role: string
): void => {
  runSql(`
    INSERT INTO tenant_user_roles (id, tenant_id, user_id, role)
    SELECT uuidv7(), t.id, u.id, ${quoteSqlLiteral(role)}
    FROM tenants t
    JOIN users u ON u.tenant_id = t.id
    WHERE t.public_id = ${quoteSqlLiteral(tenantPublicId)}
      AND u.email = ${quoteSqlLiteral(email)};
  `);
};

/** Who holds which console role in the tenant, one `email|role` a line. */
const storedMembers = (tenantPublicId: string): string =>
  querySql(`
    SELECT u.email, tur.role
    FROM tenant_user_roles tur
    JOIN tenants t ON t.id = tur.tenant_id
    JOIN users u ON u.id = tur.user_id
    WHERE t.public_id = ${quoteSqlLiteral(tenantPublicId)}
    ORDER BY u.email, tur.role;
  `);

/** Every address the tenant has invited, one a line. */
const storedInvitations = (tenantPublicId: string): string =>
  querySql(`
    SELECT i.email
    FROM tenant_admin_invitations i
    JOIN tenants t ON t.id = i.tenant_id
    WHERE t.public_id = ${quoteSqlLiteral(tenantPublicId)}
    ORDER BY i.email;
  `);

/** The link of the newest invitation mailed to `email`, other than `previous`. */
const mailedInvitation = async (
  email: string,
  previous?: string
): Promise<string> => {
  const message = await waitForMessageTo(
    email,
    (candidate) =>
      carriesLink(candidate, ACCEPT_INVITE_PATH) &&
      linkFrom(candidate, ACCEPT_INVITE_PATH) !== previous
  );

  return linkFrom(message, ACCEPT_INVITE_PATH);
};

const statusMessage = (page: Page, text: string): Locator =>
  page.getByRole("status").filter({ hasText: text });

const rowFor = (page: Page, email: string): Locator =>
  page.locator("tr", { hasText: email });

const addMember = async (
  page: Page,
  email: string,
  roleLabel: string
): Promise<void> => {
  await fillField(
    page.getByRole("textbox", { name: /^Email address to add/u }),
    email
  );
  await page.getByRole("combobox", { name: /^Role/u }).click();
  await page.getByRole("option", { name: roleLabel }).click();
  await page.getByRole("button", { exact: true, name: "Add member" }).click();
};

/**
 * Opens the member's role dialog, the one dialog with the roles, since Confirm
 * it's you can open beside it once the role is submitted.
 */
const openRoleDialog = async (page: Page, email: string): Promise<Locator> => {
  await rowFor(page, email)
    .getByRole("button", { exact: true, name: "Change role" })
    .click();

  return page
    .getByRole("dialog")
    .filter({ has: page.getByRole("radio", { name: "Auditor" }) });
};

const removeMember = async (page: Page, email: string): Promise<void> => {
  await rowFor(page, email)
    .getByRole("button", { exact: true, name: "Remove" })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { exact: true, name: "Remove" })
    .click();
};

/** Fills and submits the invitation form, without waiting for its answer. */
const submitInvitation = async (page: Page, email: string): Promise<void> => {
  await fillField(
    page.getByRole("textbox", { name: /^Email address to invite/u }),
    email
  );
  await page.getByRole("button", { exact: true, name: "Invite admin" }).click();
};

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

  test.beforeAll(() => {
    applyScenarioSql(PLATFORM_TENANT_MEMBERS_SCENARIO);
  });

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
    await addMember(page, email, "Editor");

    await expect(statusMessage(page, "Member added.")).toBeVisible();
    await expect(
      rowFor(page, email).getByText("Editor", { exact: true })
    ).toBeVisible();

    const dialog = await openRoleDialog(page, email);
    await dialog.getByRole("radio", { name: "Auditor" }).check();
    await dialog
      .getByRole("button", { exact: true, name: "Change role" })
      .click();

    // The dialog closes once the role is saved, taking its status line with it.
    await expect(dialog).toBeHidden();
    await expect(
      rowFor(page, email).getByText("Auditor", { exact: true })
    ).toBeVisible();

    await removeMember(page, email);

    await expect(statusMessage(page, "Member removed.")).toBeVisible();
    await expect(rowFor(page, email)).toHaveCount(0);
  });

  test("invites an admin by email, mails a new link on resend, and cancels the invitation", async ({
    page,
  }) => {
    const email = `invitee-${uniqueSuffix()}@example.com`;

    await page.goto(platformUrl(`/tenants/${tenantPublicId}/members`));
    await submitInvitation(page, email);

    await expect(statusMessage(page, "Invitation email sent.")).toBeVisible();
    await expect(
      rowFor(page, email).getByText("Tenant admin", { exact: true })
    ).toBeVisible();
    await expect(
      rowFor(page, email).getByText("Pending", { exact: true })
    ).toBeVisible();
    const invitation = await mailedInvitation(email);

    await rowFor(page, email)
      .getByRole("button", { exact: true, name: "Resend" })
      .click();
    await expect(statusMessage(page, "Invitation email resent.")).toBeVisible();
    await mailedInvitation(email, invitation);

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
    await submitInvitation(page, email);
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

  test("refuses to add a user of another tenant", async ({ page }) => {
    await page.goto(platformUrl(`/tenants/${tenantPublicId}/members`));
    await addMember(page, SEED_MEMBER.email, "Tenant admin");

    await expect(
      statusMessage(page, "No user was found with that email address.")
    ).toBeVisible();
    await expect(rowFor(page, SEED_MEMBER.email)).toHaveCount(0);
    expect(storedMembers(tenantPublicId)).toBe("");
  });

  test.describe("as an Auditor", () => {
    let memberEmail = "";
    let readerEmail = "";

    test.beforeEach(() => {
      memberEmail = `member-${uniqueSuffix()}@example.com`;
      seedTenantUser(tenantPublicId, uniqueSuffix(), memberEmail);
      grantRole(tenantPublicId, memberEmail, "tenant_editor");
      readerEmail = `reader-${uniqueSuffix()}@example.com`;
      seedTenantUser(tenantPublicId, uniqueSuffix(), readerEmail);
    });

    test("lists the members and invitations without a way to change them", async ({
      page,
    }) => {
      const inviteeEmail = `invitee-${uniqueSuffix()}@example.com`;
      await inviteAdmin(page, inviteeEmail);

      await page.context().clearCookies();
      await signInAsPlatformOperator(
        page,
        PLATFORM_TENANT_MEMBERS_AUDITOR,
        `/tenants/${tenantPublicId}/members`
      );

      await expect(
        rowFor(page, memberEmail).getByText("Editor", { exact: true })
      ).toBeVisible();
      await expect(
        rowFor(page, inviteeEmail).getByText("Pending", { exact: true })
      ).toBeVisible();

      const main = page.getByRole("main");
      await expect(main.getByRole("textbox")).toHaveCount(0);
      await expect(
        main.getByRole("button", {
          name: /^(?:Add member|Invite admin|Change role|Remove|Resend|Cancel)$/u,
        })
      ).toHaveCount(0);
    });

    /**
     * Sends `send`'s change on an Auditor's session and expects it refused with
     * nothing written. The screen holds no form for an Auditor to send, so the
     * one a Super admin opened is sent.
     */
    const expectRefused = async (
      page: Page,
      browser: Browser,
      send: () => Promise<void>
    ): Promise<void> => {
      const membersPath = `/tenants/${tenantPublicId}/members`;
      await page.goto(platformUrl(membersPath));
      await expect(rowFor(page, memberEmail)).toBeVisible();

      const auditorContext = await browser.newContext();
      await signInAsPlatformOperator(
        await auditorContext.newPage(),
        PLATFORM_TENANT_MEMBERS_AUDITOR,
        membersPath
      );
      await page.context().clearCookies();
      await page.context().addCookies(await auditorContext.cookies());
      await auditorContext.close();

      // Read from the answer rather than the screen: the page is rendered again
      // for the Auditor, which takes the form away.
      const answered = serverActionAnswered(page);
      await send();
      const answer = await answered;

      expect(await answer.text()).toContain(FORBIDDEN_MESSAGE);
      expect(storedMembers(tenantPublicId)).toBe(
        `${memberEmail}|tenant_editor`
      );
      expect(storedInvitations(tenantPublicId)).toBe("");
    };

    test("is refused adding a member when it is sent anyway", async ({
      browser,
      page,
    }) => {
      await expectRefused(page, browser, () =>
        addMember(page, readerEmail, "Tenant admin")
      );
    });

    test("is refused changing a member's role when it is sent anyway", async ({
      browser,
      page,
    }) => {
      await expectRefused(page, browser, async () => {
        const dialog = await openRoleDialog(page, memberEmail);
        await dialog.getByRole("radio", { name: "Tenant admin" }).check();
        await dialog
          .getByRole("button", { exact: true, name: "Change role" })
          .click();
      });
    });

    test("is refused removing a member when it is sent anyway", async ({
      browser,
      page,
    }) => {
      await expectRefused(page, browser, () => removeMember(page, memberEmail));
    });

    test("is refused inviting an admin when it is sent anyway", async ({
      browser,
      page,
    }) => {
      await expectRefused(page, browser, () =>
        submitInvitation(page, readerEmail)
      );
    });
  });
});
