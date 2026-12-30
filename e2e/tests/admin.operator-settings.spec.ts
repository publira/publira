import { createHmac, randomBytes } from "node:crypto";

import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { openAdminUserMenu, signInAsAdmin } from "../src/admin";
import { applyScenarioSql, querySql, quoteSqlLiteral, runSql } from "../src/db";
import { requestOnEdge } from "../src/edge-request";
import { fillField, statusMessage } from "../src/forms";
import {
  clearMessagesTo,
  countArrivedMessagesTo,
  linkFrom,
  waitForMessageTo,
} from "../src/mail";
import { outboxCheckpoint, waitForWorker } from "../src/outbox";
import {
  ADMIN_OPERATOR_SETTINGS_ADMIN,
  ADMIN_OPERATOR_SETTINGS_EXPIRED_EMAIL,
  ADMIN_OPERATOR_SETTINGS_FROM_NAME,
  ADMIN_OPERATOR_SETTINGS_MAILGUN_SIGNING_KEY,
  ADMIN_OPERATOR_SETTINGS_MEMBER,
  ADMIN_OPERATOR_SETTINGS_NEW_EMAIL,
  ADMIN_OPERATOR_SETTINGS_NEW_PASSWORD,
  ADMIN_OPERATOR_SETTINGS_SCENARIO,
  ADMIN_OPERATOR_SETTINGS_SES_WEBHOOK_TOKEN,
  ADMIN_OPERATOR_SETTINGS_TENANT,
} from "../src/scenarios/operator-settings";
import {
  expectLoginPage,
  fillLoginForm,
  LOGIN_FAILED_MESSAGE,
} from "../src/session";
import { uniqueSuffix } from "../src/unique-suffix";
import { adminUrl, WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL } from "../src/urls";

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

const MAIL_EVENT_SAVED_MESSAGE =
  "The bounce and complaint settings were saved.";

const MAIL_EVENT_OWN_SMTP_ONLY =
  /^These settings apply only to mail sent through this tenant's own SMTP server\./u;

const MAIL_EVENT_ENABLED_LABEL = "Accept bounce and complaint reports";

interface MailEventProviderCase {
  readonly fields: readonly [
    { label: RegExp; value: string },
    { label: RegExp; value: string }?,
  ];
  readonly id: string;
  readonly name: string;
  /** What no answer may carry; SendGrid's verification key is a public one. */
  readonly secret: string;
  readonly url: RegExp;
}

const MAIL_EVENT_PROVIDERS: readonly MailEventProviderCase[] = [
  {
    fields: [
      {
        label: /^HTTP webhook signing key/u,
        value: ADMIN_OPERATOR_SETTINGS_MAILGUN_SIGNING_KEY,
      },
    ],
    id: "mailgun",
    name: "Mailgun",
    secret: ADMIN_OPERATOR_SETTINGS_MAILGUN_SIGNING_KEY,
    url: /^http:\/\/aset\.localhost(?::\d+)?\/api\/v1\/webhook\/mail-events\/mailgun$/u,
  },
  {
    fields: [
      {
        label: /^Verification key/u,
        value:
          "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE83T4O/n84iotIvIW4mdBgQ/7dAfSmpqIM8kF9mN1flpVKS3GRqe62gw+2fNNRaINXvVpiglSI8eNEc6wEA3F+g==",
      },
    ],
    id: "sendgrid",
    name: "SendGrid",
    // Saved for Mailgun by the test before, and deleted with the provider.
    secret: ADMIN_OPERATOR_SETTINGS_MAILGUN_SIGNING_KEY,
    url: /^http:\/\/aset\.localhost(?::\d+)?\/api\/v1\/webhook\/mail-events\/sendgrid$/u,
  },
  {
    fields: [
      {
        label: /^Webhook token/u,
        value: ADMIN_OPERATOR_SETTINGS_SES_WEBHOOK_TOKEN,
      },
      {
        label: /^SNS topic ARN/u,
        value: "arn:aws:sns:us-east-1:123456789012:publira-mail-events",
      },
    ],
    id: "ses",
    name: "Amazon SES",
    secret: ADMIN_OPERATOR_SETTINGS_SES_WEBHOOK_TOKEN,
    url: /^http:\/\/events:<token>@aset\.localhost(?::\d+)?\/api\/v1\/webhook\/mail-events\/ses$/u,
  },
];

const adminEmail = (): string =>
  querySql(`
    SELECT email
    FROM users
    WHERE public_id = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_ADMIN.publicId)};
  `);

const smtpFromName = (): string =>
  querySql(`
    SELECT from_name
    FROM tenant_smtp_config
    WHERE tenant_id = (
      SELECT id FROM tenants
      WHERE public_id = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_TENANT.publicId)}
    );
  `);

const smtpOverrideEnabled = (): boolean =>
  querySql(`
    SELECT smtp_override_enabled
    FROM tenant_smtp_config
    WHERE tenant_id = (
      SELECT id FROM tenants
      WHERE public_id = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_TENANT.publicId)}
    );
  `) === "t";

/** The username and the stored password, `|`-joined; empty where none is saved. */
const smtpCredentials = (): string =>
  querySql(`
    SELECT COALESCE(username, '') || '|' || COALESCE(password_encrypted, '')
    FROM tenant_smtp_config
    WHERE tenant_id = (
      SELECT id FROM tenants
      WHERE public_id = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_TENANT.publicId)}
    );
  `);

const inboundEmailSettings = (): string =>
  querySql(`
    SELECT COALESCE((
      SELECT provider || '|' || enabled::text || '|' || COALESCE(domain, '')
      FROM tenant_inbound_email_config
      WHERE tenant_id = (
        SELECT id FROM tenants
        WHERE public_id = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_TENANT.publicId)}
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
      WHERE public_id = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_TENANT.publicId)}
    );
  `);
};

const mailEventSettings = (): string =>
  querySql(`
    SELECT COALESCE((
      SELECT provider || '|' || enabled::text
      FROM tenant_mail_event_config
      WHERE tenant_id = (
        SELECT id FROM tenants
        WHERE public_id = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_TENANT.publicId)}
      )
    ), 'none');
  `);

/** Drop this tenant's bounce and complaint settings, as for inbound email. */
const clearMailEventSettings = (): void => {
  runSql(`
    DELETE FROM tenant_mail_event_config
    WHERE tenant_id = (
      SELECT id FROM tenants
      WHERE public_id = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_TENANT.publicId)}
    );
  `);
};

/** The bounce and complaint section, opened by the renamed administrator. */
const openMailEventSettings = async (page: Page) => {
  await signInAsAdmin(
    page,
    {
      email: ADMIN_OPERATOR_SETTINGS_NEW_EMAIL,
      password: ADMIN_OPERATOR_SETTINGS_ADMIN.password,
    },
    "/integrations/email",
    WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
  );

  return settingsSection(page, "Bounces and complaints");
};

const chooseMailEventProvider = async (
  page: Page,
  name: string
): Promise<void> => {
  await page
    .getByRole("combobox", { exact: true, name: "Mail provider" })
    .click();
  await page.getByRole("option", { name }).click();
};

/** The `Message-ID` of the newest notification mail sent to the reader. */
const lastNotificationMessageId = (): string =>
  querySql(`
    SELECT d.message_id
    FROM notification_email_deliveries d
    JOIN users u ON u.id = d.user_id
    WHERE u.public_id = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_MEMBER.publicId)}
    ORDER BY d.sent_at DESC
    LIMIT 1;
  `);

/** Mailgun's report of a permanent bounce, signed with `signingKey`. */
const mailgunBounce = (
  messageId: string,
  recipient: string,
  signingKey: string
) => {
  const timestamp = querySql(
    "SELECT extract(epoch FROM clock_timestamp())::bigint;"
  );

  const token = randomBytes(25).toString("hex");

  return {
    "event-data": {
      recipient,
      event: "failed",
      message: { headers: { "message-id": messageId, to: recipient } },
      reason: "bounce",
      severity: "permanent",
      "user-variables": { publira_message_id: messageId },
    },
    signature: {
      timestamp,
      token,
      signature: createHmac("sha256", signingKey)
        .update(`${timestamp}${token}`)
        .digest("hex"),
    },
  };
};

/** Post an announcement every reader of this tenant is mailed. */
const announceToEveryone = async (page: Page, title: string): Promise<void> => {
  await page.goto(
    adminUrl("/announcements/new", WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL)
  );
  await fillField(page.getByRole("textbox", { name: /Title/u }), title);
  await fillField(
    page.getByRole("textbox", { name: /Body/u }),
    `${title} body`
  );
  await page.getByRole("checkbox", { name: "Send to everyone" }).check();
  await page.getByRole("button", { name: "Deliver the announcement" }).click();
  await expect(page).toHaveURL(/\/announcements\/?$/u);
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
    WHERE u.public_id = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_ADMIN.publicId)};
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
      WHERE public_id = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_TENANT.publicId)}
    );
  `);
};

const requestEmailChange = async (
  page: Page,
  currentEmail: string,
  newEmail: string,
  currentPassword: string = ADMIN_OPERATOR_SETTINGS_ADMIN.password
): Promise<void> => {
  await signInAsAdmin(
    page,
    ADMIN_OPERATOR_SETTINGS_ADMIN,
    "/settings/account",
    WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
  );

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
 * `/integrations/email` is the tenant SMTP override, the bounce and complaint
 * settings, and the inbound email settings. Tokens are stored as hashes, so every confirmation below opens a
 * link this suite read out of Mailpit.
 *
 * The suite owns the account and the tenant it rewrites —
 * `130_admin_operator_settings.sql` — and re-applies that scenario afterwards
 * to put the original address, password, and SMTP row back, and deletes the
 * bounce and complaint row and the inbound email row it saves. `mode: "serial"` keeps the
 * confirmation of a request in the same order as the request, and keeps the
 * SMTP save after the mail-sending tests so an enabled override cannot reroute
 * them.
 */
test.describe("web-admin operator settings", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    applyScenarioSql(ADMIN_OPERATOR_SETTINGS_SCENARIO);
    clearInboundEmailSettings();
    clearMailEventSettings();
    pointTenantSmtpAtMailpit();
    await Promise.all([
      clearMessagesTo(ADMIN_OPERATOR_SETTINGS_ADMIN.email),
      clearMessagesTo(ADMIN_OPERATOR_SETTINGS_NEW_EMAIL),
      clearMessagesTo(ADMIN_OPERATOR_SETTINGS_EXPIRED_EMAIL),
      clearMessagesTo(ADMIN_OPERATOR_SETTINGS_MEMBER.email),
    ]);
  });

  test.afterAll(() => {
    applyScenarioSql(ADMIN_OPERATOR_SETTINGS_SCENARIO);
    clearInboundEmailSettings();
    clearMailEventSettings();
  });

  for (const settingsPath of SETTINGS_PATHS) {
    test(`${settingsPath} redirects to login while signed out`, async ({
      page,
    }) => {
      await page.goto(
        adminUrl(settingsPath, WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL)
      );

      await expect(page).toHaveURL(/\/login\?next=/u);
      await expect(page).toHaveURL(
        new RegExp(`next=${encodeURIComponent(settingsPath)}`, "u")
      );
    });
  }

  test("the account screen names the signed-in administrator in the header", async ({
    page,
  }) => {
    await signInAsAdmin(
      page,
      ADMIN_OPERATOR_SETTINGS_ADMIN,
      "/settings/account",
      WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
    );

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
      WHERE new_email = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_EXPIRED_EMAIL)};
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
    await page.goto(
      adminUrl(
        "/login?next=%2Fsettings%2Faccount",
        WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
      )
    );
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

  test("the bounce and complaint settings say they need the tenant's own relay while the platform's sends the mail", async ({
    page,
  }) => {
    const events = await openMailEventSettings(page);
    await expect(events.getByText("Not set")).toBeVisible();
    await expect(events.getByText(MAIL_EVENT_OWN_SMTP_ONLY)).toBeVisible();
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

    await page.goto(
      adminUrl("/integrations/email", WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL)
    );
    await expect(page.getByLabel("Sender name (optional)")).toHaveValue(
      ADMIN_OPERATOR_SETTINGS_FROM_NAME
    );
    await expect(
      page.getByRole("checkbox", {
        name: "Use this tenant's own SMTP server",
      })
    ).toBeChecked();
  });

  for (const { fields, id, name, secret, url } of MAIL_EVENT_PROVIDERS) {
    test(`${name}'s bounce and complaint settings are saved, turned off, and never show a stored secret`, async ({
      page,
    }) => {
      const events = await openMailEventSettings(page);

      const enabled = events.getByRole("checkbox", {
        name: MAIL_EVENT_ENABLED_LABEL,
      });

      // The tenant's own relay is on from the test above.
      await expect(events.getByText(MAIL_EVENT_OWN_SMTP_ONLY)).toHaveCount(0);

      await chooseMailEventProvider(page, name);
      await expect(events.getByText(url)).toBeVisible();
      await fillField(events.getByLabel(fields[0].label), fields[0].value);

      if (fields[1]) {
        await fillField(events.getByLabel(fields[1].label), fields[1].value);
      }

      await enabled.check();

      const answered = page.waitForResponse(
        (response) => response.request().method() === "POST"
      );

      await events.getByRole("button", { exact: true, name: "Save" }).click();
      const response = await answered;
      const saved = await response.text();
      await expect(events.getByText(MAIL_EVENT_SAVED_MESSAGE)).toBeVisible();
      await expect(events.getByText("Ready", { exact: true })).toBeVisible();
      expect(mailEventSettings()).toBe(`${id}|true`);

      const reloaded = await page.goto(
        adminUrl("/integrations/email", WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL)
      );

      const html = (await reloaded?.text()) ?? "";
      await expect(events.getByText("Ready", { exact: true })).toBeVisible();

      for (const shown of [saved, html, await page.content()]) {
        expect(shown).not.toContain(secret);
      }

      await enabled.uncheck();
      await events.getByRole("button", { exact: true, name: "Save" }).click();
      await expect(events.getByText("Disabled", { exact: true })).toBeVisible();
      expect(mailEventSettings()).toBe(`${id}|false`);
    });
  }

  test("a save over settings another operator changed is refused until a reload", async ({
    page,
  }) => {
    const events = await openMailEventSettings(page);
    await expect(events.getByText("Disabled", { exact: true })).toBeVisible();

    runSql(`
      UPDATE tenant_mail_event_config
      SET revision = revision + 1
      WHERE tenant_id = (
        SELECT id FROM tenants
        WHERE public_id = ${quoteSqlLiteral(ADMIN_OPERATOR_SETTINGS_TENANT.publicId)}
      );
    `);

    await events
      .getByRole("checkbox", { name: MAIL_EVENT_ENABLED_LABEL })
      .check();
    await events.getByRole("button", { exact: true, name: "Save" }).click();

    await expect(
      events.getByText(
        "Another operator changed the bounce and complaint settings while this page was open, so nothing was saved. Reload the page and enter the change again."
      )
    ).toBeVisible();
    expect(mailEventSettings()).toBe("ses|false");
  });

  test("a bounce reported to the storefront stops the reader's notification mail, and one signed with another key is refused", async ({
    page,
    request,
  }) => {
    const events = await openMailEventSettings(page);
    await chooseMailEventProvider(page, "Mailgun");
    await fillField(
      events.getByLabel(/^HTTP webhook signing key/u),
      ADMIN_OPERATOR_SETTINGS_MAILGUN_SIGNING_KEY
    );
    await events
      .getByRole("checkbox", { name: MAIL_EVENT_ENABLED_LABEL })
      .check();
    await events.getByRole("button", { exact: true, name: "Save" }).click();
    await expect(events.getByText("Ready", { exact: true })).toBeVisible();

    const webhookUrl =
      (await events
        .getByText(/\/api\/v1\/webhook\/mail-events\/mailgun$/u)
        .textContent()) ?? "";

    const reader = ADMIN_OPERATOR_SETTINGS_MEMBER.email;
    const first = `E2E before the bounce ${uniqueSuffix()}`;
    await announceToEveryone(page, first);
    await waitForMessageTo(reader, (message) => message.text.includes(first));

    const messageId = lastNotificationMessageId();

    const forged = await requestOnEdge(request, webhookUrl, {
      method: "POST",
      data: mailgunBounce(messageId, reader, "e2e-another-signing-key"),
    });

    expect(forged.status()).toBe(401);
    expect(forged.headers()["www-authenticate"]).toMatch(/^Basic /u);

    const reported = await requestOnEdge(request, webhookUrl, {
      method: "POST",
      data: mailgunBounce(
        messageId,
        reader,
        ADMIN_OPERATOR_SETTINGS_MAILGUN_SIGNING_KEY
      ),
    });

    expect(reported.status()).toBe(200);

    await clearMessagesTo(reader);

    const checkpoint = outboxCheckpoint(
      ADMIN_OPERATOR_SETTINGS_TENANT.publicId
    );

    const second = `E2E after the bounce ${uniqueSuffix()}`;
    await announceToEveryone(page, second);
    // The administrator is mailed the same announcement, so the worker did
    // send it.
    await waitForMessageTo(ADMIN_OPERATOR_SETTINGS_NEW_EMAIL, (message) =>
      message.text.includes(second)
    );
    await waitForWorker(checkpoint);

    expect(await countArrivedMessagesTo(reader)).toBe(0);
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
    await page.goto(
      adminUrl(
        "/.well-known/change-password",
        WEB_ADMIN_OPERATOR_SETTINGS_BASE_URL
      )
    );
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
