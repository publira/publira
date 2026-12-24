import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { openAdminUserMenu, signInAsAdmin } from "../src/admin";
import { applyScenarioSql, querySql, runSql } from "../src/db";
import { fillField, statusMessage } from "../src/forms";
import { clearMessagesTo, linkFrom, waitForMessageTo } from "../src/mail";
import {
  ADMIN_OPERATOR_SETTINGS_ADMIN,
  ADMIN_OPERATOR_SETTINGS_EXPIRED_EMAIL,
  ADMIN_OPERATOR_SETTINGS_FROM_NAME,
  ADMIN_OPERATOR_SETTINGS_NEW_EMAIL,
  ADMIN_OPERATOR_SETTINGS_NEW_PASSWORD,
  ADMIN_OPERATOR_SETTINGS_SCENARIO,
  ADMIN_OPERATOR_SETTINGS_TENANT,
} from "../src/scenarios/operator-settings";
import {
  expectLoginPage,
  fillLoginForm,
  LOGIN_FAILED_MESSAGE,
} from "../src/session";
import { WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL } from "../src/urls";

const adminUrl = (pathname: string): string =>
  `${WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL}${pathname}`;

const CONFIRM_EMAIL_PATH = "/confirm-email";

const SETTINGS_PATHS = ["/settings/account", "/integrations/email"] as const;

const REQUESTED_MESSAGE =
  "A confirmation email was sent to both the current and the new address. Open both links to complete the change.";

const CHANGED_MESSAGE = "Your email address has been changed.";
const PENDING_MESSAGE = "Confirmation is complete.";

const PENDING_CURRENT_EMAIL_MESSAGE =
  "This confirmation is complete. The change applies once the current email address is confirmed as well.";

const CONFIRM_BUTTON_LABEL = "Confirm the change";

const FAILED_MESSAGE =
  "Could not change your email address. The link may have expired or be invalid. Request a new confirmation email.";

const WRONG_PASSWORD_MESSAGE = "That password is not correct.";

const PASSWORD_CHANGED_MESSAGE =
  "Your password has been changed. Your other devices have been signed out.";

const SMTP_SAVED_MESSAGE = "The email settings were saved.";
const SEED_FROM_NAME = "Operator Settings Tenant Mail";
const INBOUND_SAVED_MESSAGE = "The inbound email settings were saved.";

const INBOUND_UNSET_MESSAGE =
  "Readers' replies go to the address of the staff member who answered. Choose a provider and turn inbound email on to receive them in the console instead.";

const INBOUND_READY_MESSAGE =
  "Readers' replies come back to the console under the message they answer.";

const INBOUND_DISABLED_MESSAGE =
  "The settings are stored, but inbound email is off. Readers' replies go to the address of the staff member who answered.";

const INBOUND_DOMAIN = "reply.aset.example";
const INBOUND_WEBHOOK_TOKEN = "e2e-inbound-webhook-token-0123456789";

const signIn = (page: Page, nextPath: string): Promise<void> =>
  signInAsAdmin(
    page,
    ADMIN_OPERATOR_SETTINGS_ADMIN,
    nextPath,
    WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
  );

const adminEmail = (): string =>
  querySql(`
    SELECT email
    FROM users
    WHERE public_id = '${ADMIN_OPERATOR_SETTINGS_ADMIN.publicId}';
  `);

const smtpFromName = (): string =>
  querySql(`
    SELECT from_name
    FROM tenant_smtp_config
    WHERE tenant_id = (
      SELECT id FROM tenants
      WHERE public_id = '${ADMIN_OPERATOR_SETTINGS_TENANT.publicId}'
    );
  `);

const smtpOverrideEnabled = (): boolean =>
  querySql(`
    SELECT smtp_override_enabled
    FROM tenant_smtp_config
    WHERE tenant_id = (
      SELECT id FROM tenants
      WHERE public_id = '${ADMIN_OPERATOR_SETTINGS_TENANT.publicId}'
    );
  `) === "t";

/** The username and the stored password, `|`-joined; empty where none is saved. */
const smtpCredentials = (): string =>
  querySql(`
    SELECT COALESCE(username, '') || '|' || COALESCE(password_encrypted, '')
    FROM tenant_smtp_config
    WHERE tenant_id = (
      SELECT id FROM tenants
      WHERE public_id = '${ADMIN_OPERATOR_SETTINGS_TENANT.publicId}'
    );
  `);

const inboundEmailSettings = (): string =>
  querySql(`
    SELECT COALESCE((
      SELECT provider || '|' || enabled::text || '|' || COALESCE(domain, '')
      FROM tenant_inbound_email_config
      WHERE tenant_id = (
        SELECT id FROM tenants
        WHERE public_id = '${ADMIN_OPERATOR_SETTINGS_TENANT.publicId}'
      )
    ), 'none');
  `);

/**
 * Drop this tenant's inbound email settings, so every run starts from the
 * section's default: off, with nothing stored.
 */
const clearInboundEmailSettings = (): void => {
  runSql(`
    DELETE FROM tenant_inbound_email_config
    WHERE tenant_id = (
      SELECT id FROM tenants
      WHERE public_id = '${ADMIN_OPERATOR_SETTINGS_TENANT.publicId}'
    );
  `);
};

/**
 * The section of a settings screen whose heading is `name`: the nearest
 * `<section>` around it, since the page's own content sits in one too.
 */
const settingsSection = (page: Page, name: string) =>
  page
    .getByRole("heading", { exact: true, level: 2, name })
    .locator("xpath=ancestor::section[1]");

const emailChangeTokenCount = (): string =>
  querySql(`
    SELECT COUNT(*)
    FROM user_email_change_tokens t
    JOIN users u ON u.id = t.user_id
    WHERE u.public_id = '${ADMIN_OPERATOR_SETTINGS_ADMIN.publicId}';
  `);

/**
 * Point this tenant's SMTP row at the stack's Mailpit.
 *
 * The scenario names the Dev Container `mailpit` host, which does not resolve
 * from the E2E host processes. `pnpm setup:e2e:db` rewrites every row that existed
 * then; this tenant's row is applied later, so the suite has to do the same
 * rewrite itself. Host and port are the only columns it may touch: a leftover
 * override or from-name is what the scenario puts back.
 */
const pointTenantSmtpAtMailpit = (): void => {
  const port = process.env.PUBLIRA_E2E_MAILPIT_SMTP_PORT?.trim() || "1026";

  if (!/^\d+$/u.test(port)) {
    throw new Error(`invalid PUBLIRA_E2E_MAILPIT_SMTP_PORT: ${port}`);
  }

  runSql(`
    UPDATE tenant_smtp_config
    SET host = '127.0.0.1',
        port = ${port},
        updated_at = NOW()
    WHERE tenant_id = (
      SELECT id FROM tenants
      WHERE public_id = '${ADMIN_OPERATOR_SETTINGS_TENANT.publicId}'
    );
  `);
};

const requestEmailChange = async (
  page: Page,
  currentEmail: string,
  newEmail: string,
  currentPassword: string = ADMIN_OPERATOR_SETTINGS_ADMIN.password
): Promise<void> => {
  await signIn(page, "/settings/account");

  const section = settingsSection(page, "Change the email address");
  await fillField(section.getByLabel("Current email address"), currentEmail);
  await fillField(section.getByLabel("New email address"), newEmail);
  await fillField(section.getByLabel("Current password"), currentPassword);
  await section
    .getByRole("button", { name: "Send the confirmation email" })
    .click();
};

/**
 * The confirmation link mailed to `recipient`, as mailed: it names this
 * tenant's console on the stack's edge, the origin this suite reaches it on.
 */
const confirmationLinkFor = async (recipient: string): Promise<string> => {
  const message = await waitForMessageTo(recipient);

  return linkFrom(message, CONFIRM_EMAIL_PATH);
};

/**
 * Open a confirmation link and confirm what it offers, which is what spends
 * its token: opening it alone changes nothing.
 */
const confirmFromLink = async (page: Page, link: string): Promise<void> => {
  await page.goto(link);
  await page.getByRole("button", { name: CONFIRM_BUTTON_LABEL }).click();
};

/**
 * The administrator's own account and this tenant's SMTP settings.
 *
 * `/settings/account` is the email address change and the password change.
 * `/integrations/email` is the tenant SMTP override and the inbound email
 * settings. Tokens are stored as hashes, so every confirmation below opens a
 * link this suite read out of Mailpit.
 *
 * The suite owns the account and the tenant it rewrites —
 * `130_admin_operator_settings.sql` — and re-applies that scenario afterwards
 * to put the original address, password, and SMTP row back, and deletes the
 * inbound email row it saves. `mode: "serial"` keeps the
 * confirmation of a request in the same order as the request, and keeps the
 * SMTP save after the mail-sending tests so an enabled override cannot reroute
 * them.
 */
test.describe("web-admin operator settings", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    applyScenarioSql(ADMIN_OPERATOR_SETTINGS_SCENARIO);
    clearInboundEmailSettings();
    pointTenantSmtpAtMailpit();
    await Promise.all([
      clearMessagesTo(ADMIN_OPERATOR_SETTINGS_ADMIN.email),
      clearMessagesTo(ADMIN_OPERATOR_SETTINGS_NEW_EMAIL),
      clearMessagesTo(ADMIN_OPERATOR_SETTINGS_EXPIRED_EMAIL),
    ]);
  });

  test.afterAll(() => {
    applyScenarioSql(ADMIN_OPERATOR_SETTINGS_SCENARIO);
    clearInboundEmailSettings();
  });

  for (const settingsPath of SETTINGS_PATHS) {
    test(`${settingsPath} redirects to login while signed out`, async ({
      page,
    }) => {
      await page.goto(adminUrl(settingsPath));

      await expect(page).toHaveURL(/\/login\?next=/u);
      await expect(page).toHaveURL(
        new RegExp(`next=${encodeURIComponent(settingsPath)}`, "u")
      );
    });
  }

  test("the account screen names the signed-in administrator in the header", async ({
    page,
  }) => {
    await signIn(page, "/settings/account");

    await expect(
      page.getByRole("heading", { level: 1, name: "Account settings" })
    ).toBeVisible();
    await expect(page.getByText("Change the email address")).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "Change password" })
    ).toBeVisible();

    await openAdminUserMenu(page);
    await expect(
      page
        .getByRole("menu")
        .getByRole("group", { name: ADMIN_OPERATOR_SETTINGS_ADMIN.name })
    ).toBeVisible();
    await expect(
      page.getByText(ADMIN_OPERATOR_SETTINGS_ADMIN.publicId)
    ).toBeVisible();
  });

  test("the account screen refuses an email change whose current password is wrong", async ({
    page,
  }) => {
    await requestEmailChange(
      page,
      ADMIN_OPERATOR_SETTINGS_ADMIN.email,
      ADMIN_OPERATOR_SETTINGS_NEW_EMAIL,
      "wrong-password"
    );

    await expect(statusMessage(page)).toContainText(WRONG_PASSWORD_MESSAGE);
    expect(adminEmail()).toBe(ADMIN_OPERATOR_SETTINGS_ADMIN.email);
    expect(emailChangeTokenCount()).toBe("0");
  });

  test("an expired confirmation link reports the failure and leaves the address alone", async ({
    page,
  }) => {
    await requestEmailChange(
      page,
      ADMIN_OPERATOR_SETTINGS_ADMIN.email,
      ADMIN_OPERATOR_SETTINGS_EXPIRED_EMAIL
    );
    await expect(statusMessage(page)).toContainText(REQUESTED_MESSAGE);

    const link = await confirmationLinkFor(
      ADMIN_OPERATOR_SETTINGS_EXPIRED_EMAIL
    );

    // The API dates the request 24 hours out, so nothing but the clock in the
    // row can put a link past its expiry inside a test run.
    runSql(`
      UPDATE user_email_change_tokens
      SET expires_at = NOW() - INTERVAL '1 hour'
      WHERE new_email = '${ADMIN_OPERATOR_SETTINGS_EXPIRED_EMAIL}';
    `);

    await confirmFromLink(page, link);

    await expect(page.getByText(FAILED_MESSAGE)).toBeVisible();
    expect(adminEmail()).toBe(ADMIN_OPERATOR_SETTINGS_ADMIN.email);
  });

  test("confirming from both addresses moves the account to the new one", async ({
    page,
  }) => {
    await Promise.all([
      clearMessagesTo(ADMIN_OPERATOR_SETTINGS_ADMIN.email),
      clearMessagesTo(ADMIN_OPERATOR_SETTINGS_NEW_EMAIL),
    ]);

    await requestEmailChange(
      page,
      ADMIN_OPERATOR_SETTINGS_ADMIN.email,
      ADMIN_OPERATOR_SETTINGS_NEW_EMAIL
    );
    await expect(statusMessage(page)).toContainText(REQUESTED_MESSAGE);

    const currentEmailLink = await confirmationLinkFor(
      ADMIN_OPERATOR_SETTINGS_ADMIN.email
    );

    const newEmailLink = await confirmationLinkFor(
      ADMIN_OPERATOR_SETTINGS_NEW_EMAIL
    );

    // Opening a link only offers the confirmation, so the current address
    // stays unconfirmed until its button is pressed.
    await page.goto(currentEmailLink);
    await expect(
      page.getByRole("button", { name: CONFIRM_BUTTON_LABEL })
    ).toBeVisible();

    await confirmFromLink(page, newEmailLink);
    await expect(
      page.getByText(PENDING_MESSAGE, { exact: true })
    ).toBeVisible();
    await expect(page.getByText(PENDING_CURRENT_EMAIL_MESSAGE)).toBeVisible();
    expect(adminEmail()).toBe(ADMIN_OPERATOR_SETTINGS_ADMIN.email);

    await confirmFromLink(page, currentEmailLink);
    await expect(
      page.getByText(CHANGED_MESSAGE, { exact: true })
    ).toBeVisible();
    expect(adminEmail()).toBe(ADMIN_OPERATOR_SETTINGS_NEW_EMAIL);

    // A link an operator confirms twice reports the change it completed,
    // rather than reading as a failure the second time.
    await confirmFromLink(page, currentEmailLink);
    await expect(
      page.getByText(CHANGED_MESSAGE, { exact: true })
    ).toBeVisible();
  });

  test("the new address signs in afterwards and the previous one does not", async ({
    page,
  }) => {
    await page.goto(adminUrl("/login?next=%2Fsettings%2Faccount"));
    await fillLoginForm(page, ADMIN_OPERATOR_SETTINGS_ADMIN);

    await expectLoginPage(page);
    await expect(statusMessage(page)).toContainText(LOGIN_FAILED_MESSAGE);

    await signInAsAdmin(
      page,
      {
        email: ADMIN_OPERATOR_SETTINGS_NEW_EMAIL,
        password: ADMIN_OPERATOR_SETTINGS_ADMIN.password,
      },
      "/settings/account",
      WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
    );

    await expect(page).toHaveURL(/\/settings\/account\/?$/u);
    await openAdminUserMenu(page);
    await expect(
      page.getByText(ADMIN_OPERATOR_SETTINGS_ADMIN.publicId)
    ).toBeVisible();
  });

  // Mailpit takes no credentials, and the scenario names none, so the test
  // message reaches it only by being sent without signing in.
  test("the email settings screen tests the tenant's own relay without credentials", async ({
    page,
  }) => {
    await clearMessagesTo(ADMIN_OPERATOR_SETTINGS_NEW_EMAIL);
    await signInAsAdmin(
      page,
      {
        email: ADMIN_OPERATOR_SETTINGS_NEW_EMAIL,
        password: ADMIN_OPERATOR_SETTINGS_ADMIN.password,
      },
      "/integrations/email",
      WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
    );

    const smtp = settingsSection(page, "Outgoing email");
    await smtp
      .getByRole("checkbox", {
        name: "Use this tenant's own SMTP server",
      })
      .check();
    await expect(smtp.getByLabel("Username")).toHaveValue("");
    await smtp.getByRole("button", { name: "Test the connection" }).click();
    await page.getByRole("button", { name: "Run the test" }).click();

    await expect(
      page.getByText(
        `The test message was sent to ${ADMIN_OPERATOR_SETTINGS_NEW_EMAIL}.`
      )
    ).toBeVisible();
    await waitForMessageTo(ADMIN_OPERATOR_SETTINGS_NEW_EMAIL);
  });

  test("the email settings screen saves a sender name that survives a reload", async ({
    page,
  }) => {
    await signInAsAdmin(
      page,
      {
        email: ADMIN_OPERATOR_SETTINGS_NEW_EMAIL,
        password: ADMIN_OPERATOR_SETTINGS_ADMIN.password,
      },
      "/integrations/email",
      WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
    );

    await expect(
      page.getByRole("heading", { exact: true, level: 1, name: "Email" })
    ).toBeVisible();

    const smtp = settingsSection(page, "Outgoing email");
    const fromName = smtp.getByLabel("Sender name (optional)");
    await expect(fromName).toHaveValue(SEED_FROM_NAME);
    await expect(fromName).toBeDisabled();
    expect(smtpOverrideEnabled()).toBe(false);

    await smtp
      .getByRole("checkbox", {
        name: "Use this tenant's own SMTP server",
      })
      .check();
    await expect(fromName).toBeEnabled();
    await fillField(fromName, ADMIN_OPERATOR_SETTINGS_FROM_NAME);
    await smtp.getByRole("button", { exact: true, name: "Save" }).click();

    await expect(statusMessage(smtp)).toContainText(SMTP_SAVED_MESSAGE);
    expect(smtpFromName()).toBe(ADMIN_OPERATOR_SETTINGS_FROM_NAME);
    expect(smtpOverrideEnabled()).toBe(true);
    expect(smtpCredentials()).toBe("|");

    await page.goto(adminUrl("/integrations/email"));
    await expect(page.getByLabel("Sender name (optional)")).toHaveValue(
      ADMIN_OPERATOR_SETTINGS_FROM_NAME
    );
    await expect(
      page.getByRole("checkbox", {
        name: "Use this tenant's own SMTP server",
      })
    ).toBeChecked();
  });

  test("the email settings screen sets up SendGrid for readers' replies from its own copy, then turns it off", async ({
    page,
  }) => {
    await signInAsAdmin(
      page,
      {
        email: ADMIN_OPERATOR_SETTINGS_NEW_EMAIL,
        password: ADMIN_OPERATOR_SETTINGS_ADMIN.password,
      },
      "/integrations/email",
      WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
    );

    const inbound = settingsSection(page, "Inbound email");
    await expect(inbound.getByText("Not set")).toBeVisible();
    await expect(inbound.getByText(INBOUND_UNSET_MESSAGE)).toBeVisible();
    expect(inboundEmailSettings()).toBe("none");

    // Mailgun comes first in id order, with its signing key and the URL as
    // it is.
    const provider = inbound.getByRole("combobox", {
      name: "Inbound email provider",
    });

    await expect(provider).toContainText("Mailgun");
    await expect(
      inbound.getByLabel(/^HTTP webhook signing key/u)
    ).toBeVisible();
    await expect(
      inbound.getByText(
        /^https?:\/\/aset\.localhost(?::\d+)?\/api\/v1\/webhook\/email\/mailgun\/json$/u
      )
    ).toBeVisible();

    // Resend is offered beside it, with its own fields and URL.
    await provider.click();
    await page.getByRole("option", { name: "Resend" }).click();
    await expect(inbound.getByLabel(/^API key/u)).toBeVisible();
    await expect(inbound.getByLabel(/^Webhook signing secret/u)).toBeVisible();
    await expect(
      inbound.getByText(
        /^https?:\/\/aset\.localhost(?::\d+)?\/api\/v1\/webhook\/email\/resend$/u
      )
    ).toBeVisible();

    await provider.click();
    await page.getByRole("option", { name: "SendGrid" }).click();
    await expect(
      inbound.getByText(
        "In your DNS, point the domain's MX record at mx.sendgrid.net with priority 10."
      )
    ).toBeVisible();
    await expect(
      inbound.getByText(
        /^https?:\/\/inbound:<token>@aset\.localhost(?::\d+)?\/api\/v1\/webhook\/email\/sendgrid$/u
      )
    ).toBeVisible();

    await inbound
      .getByRole("checkbox", { name: "Receive replies in the console" })
      .click();
    await fillField(inbound.getByLabel(/^Inbound domain/u), INBOUND_DOMAIN);
    await fillField(
      inbound.getByLabel(/^Webhook token/u),
      INBOUND_WEBHOOK_TOKEN
    );
    await inbound.getByRole("button", { exact: true, name: "Save" }).click();

    await expect(inbound.getByText(INBOUND_SAVED_MESSAGE)).toBeVisible();
    await expect(inbound.getByText(INBOUND_READY_MESSAGE)).toBeVisible();
    await expect(
      inbound.getByText(`contact+*@${INBOUND_DOMAIN}`)
    ).toBeVisible();
    await expect(inbound.getByText(INBOUND_WEBHOOK_TOKEN)).toHaveCount(0);
    expect(inboundEmailSettings()).toBe(`sendgrid|true|${INBOUND_DOMAIN}`);

    await inbound
      .getByRole("checkbox", { name: "Receive replies in the console" })
      .click();
    await inbound.getByRole("button", { exact: true, name: "Save" }).click();

    await expect(inbound.getByText(INBOUND_DISABLED_MESSAGE)).toBeVisible();
    expect(inboundEmailSettings()).toBe(`sendgrid|false|${INBOUND_DOMAIN}`);
  });

  // Last, since every test above signs in with the seeded password.
  test("a changed password keeps this browser signed in, ends the others, and signs in from then on", async ({
    browser,
    page,
  }) => {
    const account = {
      email: ADMIN_OPERATOR_SETTINGS_NEW_EMAIL,
      password: ADMIN_OPERATOR_SETTINGS_ADMIN.password,
    };

    const otherContext = await browser.newContext();
    const otherPage = await otherContext.newPage();

    await signInAsAdmin(
      otherPage,
      account,
      "/settings/account",
      WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
    );
    await signInAsAdmin(
      page,
      account,
      "/",
      WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
    );

    // The way a password manager opens the form.
    await page.goto(adminUrl("/.well-known/change-password"));
    await expect(page).toHaveURL(/\/settings\/account#password$/u);

    const section = settingsSection(page, "Change password");
    // Below the fold until the page has scrolled to the card.
    await expect(
      section.getByRole("button", { name: "Change password" })
    ).toBeInViewport();

    const currentPassword = section.getByLabel(/^Current password/u);
    await fillField(currentPassword, "wrong-password");
    await fillField(
      section.getByLabel(/^New password/u),
      ADMIN_OPERATOR_SETTINGS_NEW_PASSWORD
    );
    await fillField(
      section.getByLabel(/^Confirm new password/u),
      ADMIN_OPERATOR_SETTINGS_NEW_PASSWORD
    );
    await section.getByRole("button", { name: "Change password" }).click();
    await expect(section.getByText(WRONG_PASSWORD_MESSAGE)).toBeVisible();

    await fillField(currentPassword, account.password);
    await section.getByRole("button", { name: "Change password" }).click();
    await expect(section.getByText(PASSWORD_CHANGED_MESSAGE)).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: "Account settings" })
    ).toBeVisible();

    await otherPage.reload();
    await expectLoginPage(otherPage);
    await fillLoginForm(otherPage, account);
    await expect(otherPage.getByText(LOGIN_FAILED_MESSAGE)).toBeVisible();

    await signInAsAdmin(
      otherPage,
      { ...account, password: ADMIN_OPERATOR_SETTINGS_NEW_PASSWORD },
      "/settings/account",
      WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
    );
    await otherContext.close();
  });
});
