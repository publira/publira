import type { Locator, Page, Response } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { applyScenarioSql, querySql, quoteSqlLiteral, runSql } from "../src/db";
import { docsSection } from "../src/docs-screenshots";
import { browserCookies, requestOnEdge } from "../src/edge-request";
import { fillField, statusMessage } from "../src/forms";
import { recordIssuedSessionCookies } from "../src/known-secrets";
import { clearMessagesTo, tokenFromLink, waitForMessageTo } from "../src/mail";
import {
  openPlatformUserMenu,
  signInAsPlatformOperator,
} from "../src/platform";
import {
  platformEmailSettingsTag,
  platformOperatorsTag,
  revalidatePlatformTags,
} from "../src/revalidate";
import {
  PLATFORM_OPERATOR_SETTINGS_EXPIRED_EMAIL,
  PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL,
  PLATFORM_OPERATOR_SETTINGS_NEW_PASSWORD,
  PLATFORM_OPERATOR_SETTINGS_OPERATOR,
  PLATFORM_OPERATOR_SETTINGS_REPLY_TO,
  PLATFORM_OPERATOR_SETTINGS_SCENARIO,
  PLATFORM_SMTP_SEED_REPLY_TO,
} from "../src/scenarios/operator-settings";
import {
  expectLoginPage,
  fillLoginForm,
  LOGIN_FAILED_MESSAGE,
} from "../src/session";
import { platformUrl } from "../src/urls";

const CONFIRM_EMAIL_PATH = "/confirm-email";

const SETTINGS_PATHS = ["/account", "/services/email"] as const;

const EMAIL_CHANGE_REQUESTED_MESSAGE =
  "Confirmation emails were sent to both the current and new addresses. Open both links to finish the change.";

const CHANGED_MESSAGE = "Your email address has been changed.";

const PENDING_CURRENT_EMAIL_MESSAGE =
  "This confirmation is done. The change applies once the current email address is confirmed as well.";

const CONFIRM_BUTTON_LABEL = "Confirm the change";

const FAILED_MESSAGE =
  "Could not change your email address. The link may have expired or be invalid. Request a new confirmation email.";

const WRONG_PASSWORD_MESSAGE =
  "The password is incorrect. Check it and try again.";

const PASSWORD_CHANGED_MESSAGE =
  "Your password has been changed. Your other devices have been signed out.";

const SMTP_SAVED_MESSAGE = "Email settings saved.";

const SMTP_SAVE_CONFLICT_MESSAGE =
  "Another session changed the platform settings, so nothing was saved. Reload the screen and try again.";

const CONFLICTING_REPLY_TO = "conflict@platform.local";

const signIn = (page: Page, nextPath: string): Promise<void> =>
  signInAsPlatformOperator(page, PLATFORM_OPERATOR_SETTINGS_OPERATOR, nextPath);

const operatorEmail = (): string =>
  querySql(`
    SELECT email
    FROM platform_users
    WHERE public_id = ${quoteSqlLiteral(PLATFORM_OPERATOR_SETTINGS_OPERATOR.publicId)};
  `);

const smtpReplyTo = (): string =>
  querySql(`
    SELECT reply_to
    FROM platform_smtp_config
    WHERE singleton;
  `);

const smtpRevision = (): string =>
  querySql(`
    SELECT revision
    FROM platform_smtp_config
    WHERE singleton;
  `);

/**
 * Put the suite's scenario back and drop what web-platform holds of it. The
 * SMTP settings and the operators are shared `"use cache"` reads, and the
 * scenario writes their rows straight to Postgres.
 */
const resetScenario = async (): Promise<void> => {
  applyScenarioSql(PLATFORM_OPERATOR_SETTINGS_SCENARIO);
  await revalidatePlatformTags([
    platformEmailSettingsTag,
    platformOperatorsTag,
  ]);
};

/** The SMTP settings, which share their screen with the mail event settings. */
const smtpSection = (page: Page): Locator =>
  docsSection(page, "Email settings");

/**
 * Open the email settings screen until it shows the stored row. Revalidation
 * serves the stale entry once while the refresh runs behind it, and a form
 * opened on an older revision is refused on save.
 */
const openCurrentEmailSettings = async (page: Page): Promise<void> => {
  const revision = smtpSection(page).locator('input[name="revision"]');
  await expect
    .poll(
      async () => {
        await page.goto(platformUrl("/services/email"));

        return await revision.inputValue();
      },
      {
        message: "/services/email never caught up with the stored row",
        timeout: 30_000,
      }
    )
    .toBe(smtpRevision());
};

/**
 * A section of `/account` by its heading. The email address form and the
 * password form both ask for the current password.
 */
const accountSection = (page: Page, heading: string): Locator =>
  page
    .locator("section")
    .filter({
      has: page.getByRole("heading", { exact: true, level: 2, name: heading }),
    })
    // The console's page is a section around every section of the screen.
    .last();

const emailChangeTokenCount = (newEmail?: string): string => {
  const emailFilter =
    newEmail === undefined
      ? ""
      : ` AND t.new_email = ${quoteSqlLiteral(newEmail)}`;

  return querySql(`
    SELECT COUNT(*)
    FROM platform_user_email_change_tokens t
    JOIN platform_users pu ON pu.id = t.platform_user_id
    WHERE pu.public_id = ${quoteSqlLiteral(PLATFORM_OPERATOR_SETTINGS_OPERATOR.publicId)}${emailFilter};
  `);
};

const requestEmailChange = async (
  page: Page,
  currentEmail: string,
  newEmail: string,
  currentPassword: string = PLATFORM_OPERATOR_SETTINGS_OPERATOR.password
): Promise<void> => {
  await signIn(page, "/account");

  const section = accountSection(page, "Change email address");
  await fillField(section.getByLabel("Current email address"), currentEmail);
  await fillField(section.getByLabel("New email address"), newEmail);
  await fillField(section.getByLabel("Current password"), currentPassword);
  await section
    .getByRole("button", { name: "Send confirmation email" })
    .click();
};

const submitPasswordChange = async (
  page: Page,
  currentPassword: string,
  newPassword: string
): Promise<void> => {
  const section = accountSection(page, "Change password");
  await fillField(section.getByLabel("Current password"), currentPassword);
  await fillField(section.getByLabel(/^New password/u), newPassword);
  await fillField(section.getByLabel("Confirm new password"), newPassword);
  await section.getByRole("button", { name: "Change password" }).click();
};

const confirmationTokenFor = async (recipient: string): Promise<string> => {
  const message = await waitForMessageTo(recipient);

  return tokenFromLink(message, CONFIRM_EMAIL_PATH);
};

/**
 * Open a confirmation link on the origin the browser reaches web-platform on.
 *
 * The mailed URL names the platform's seeded domain
 * (`https://platform.localhost/…`), which is neither the port web-platform
 * listens on nor a scheme this stack serves, so the token is carried over
 * rather than the whole link followed.
 */
const openConfirmation = (
  page: Page,
  token: string
): Promise<Response | null> =>
  page.goto(
    platformUrl(`${CONFIRM_EMAIL_PATH}?token=${encodeURIComponent(token)}`)
  );

/**
 * Open a confirmation link and confirm what it offers, which is what spends
 * its token: opening it alone changes nothing.
 */
const confirmFromLink = async (page: Page, token: string): Promise<void> => {
  await openConfirmation(page, token);
  await page.getByRole("button", { name: CONFIRM_BUTTON_LABEL }).click();
};

/**
 * Wait until the request has actually issued a token.
 *
 * Confirmation opens a token this suite read out of Mailpit, so the row has
 * to exist before the mailed link is followed.
 */
const waitForEmailChangeToken = async (newEmail: string): Promise<void> => {
  await expect.poll(() => emailChangeTokenCount(newEmail)).toBe("1");
};

/**
 * The operator's own account and the platform SMTP settings.
 *
 * `/account` is the email-address change and the password change.
 * `/services/email` is the platform default SMTP. Tokens are stored as hashes,
 * so every confirmation below opens a token this suite read out of Mailpit.
 *
 * The suite owns the account it moves — `131_platform_operator_settings.sql`
 * — and re-applies that scenario afterwards to put the original address, the
 * password, and Reply-to back. `mode: "serial"` keeps the confirmation of a
 * request in the same order as the request, and keeps the password change last
 * so that every test before it signs in with the seeded one.
 */
test.describe("web-platform operator settings", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    await resetScenario();
    await Promise.all([
      clearMessagesTo(PLATFORM_OPERATOR_SETTINGS_OPERATOR.email),
      clearMessagesTo(PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL),
      clearMessagesTo(PLATFORM_OPERATOR_SETTINGS_EXPIRED_EMAIL),
    ]);
  });

  test.afterAll(async () => {
    await resetScenario();
  });

  for (const settingsPath of SETTINGS_PATHS) {
    test(`${settingsPath} redirects to login while signed out`, async ({
      page,
    }) => {
      await page.goto(platformUrl(settingsPath));

      await expect(page).toHaveURL(/\/login\?next=/u);
      await expect(page).toHaveURL(
        new RegExp(`next=${encodeURIComponent(settingsPath)}`, "u")
      );
    });
  }

  test("the account screen names the signed-in operator in the header", async ({
    page,
  }) => {
    await signIn(page, "/account");

    await expect(
      page.getByRole("heading", { level: 1, name: "Account" })
    ).toBeVisible();
    await expect(page.getByText("Change email address")).toBeVisible();

    await openPlatformUserMenu(page);
    await expect(
      page.getByText(PLATFORM_OPERATOR_SETTINGS_OPERATOR.name)
    ).toBeVisible();
    await expect(
      page.getByText(PLATFORM_OPERATOR_SETTINGS_OPERATOR.publicId)
    ).toBeVisible();
  });

  // A form in the streamed page twice is a form in a Suspense fallback, which
  // takes what was typed into it off the screen once the page has loaded.
  test("the account screen sends each form's fields once, so nothing typed while it loads is lost", async ({
    page,
  }) => {
    await signIn(page, "/account");

    const accountUrl = platformUrl("/account");

    const response = await requestOnEdge(page.request, accountUrl, {
      headers: await browserCookies(page, accountUrl),
    });

    const html = await response.text();

    for (const name of [
      "current_email",
      "new_email",
      "new_password",
      "confirm_password",
    ]) {
      const copies = html.split(` name="${name}"`).length - 1;
      expect(copies, `fields named ${name}`).toBe(1);
    }
  });

  test("the account screen refuses an email change whose current password is wrong", async ({
    page,
  }) => {
    await requestEmailChange(
      page,
      PLATFORM_OPERATOR_SETTINGS_OPERATOR.email,
      PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL,
      "wrong-password"
    );

    await expect(statusMessage(page)).toContainText(WRONG_PASSWORD_MESSAGE);
    expect(operatorEmail()).toBe(PLATFORM_OPERATOR_SETTINGS_OPERATOR.email);
    expect(emailChangeTokenCount()).toBe("0");
  });

  test("an expired confirmation link reports the failure and leaves the address alone", async ({
    page,
  }) => {
    await requestEmailChange(
      page,
      PLATFORM_OPERATOR_SETTINGS_OPERATOR.email,
      PLATFORM_OPERATOR_SETTINGS_EXPIRED_EMAIL
    );
    await expect(statusMessage(page)).toContainText(
      EMAIL_CHANGE_REQUESTED_MESSAGE
    );
    await waitForEmailChangeToken(PLATFORM_OPERATOR_SETTINGS_EXPIRED_EMAIL);

    const token = await confirmationTokenFor(
      PLATFORM_OPERATOR_SETTINGS_EXPIRED_EMAIL
    );

    // The API dates the request 24 hours out, so nothing but the clock in the
    // row can put a link past its expiry inside a test run.
    runSql(`
      UPDATE platform_user_email_change_tokens
      SET expires_at = NOW() - INTERVAL '1 hour'
      WHERE new_email = ${quoteSqlLiteral(PLATFORM_OPERATOR_SETTINGS_EXPIRED_EMAIL)};
    `);

    await confirmFromLink(page, token);

    await expect(page.getByText(FAILED_MESSAGE)).toBeVisible();
    expect(operatorEmail()).toBe(PLATFORM_OPERATOR_SETTINGS_OPERATOR.email);
  });

  test("confirming from both addresses moves the account to the new one", async ({
    page,
  }) => {
    await Promise.all([
      clearMessagesTo(PLATFORM_OPERATOR_SETTINGS_OPERATOR.email),
      clearMessagesTo(PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL),
    ]);

    await requestEmailChange(
      page,
      PLATFORM_OPERATOR_SETTINGS_OPERATOR.email,
      PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL
    );
    await expect(statusMessage(page)).toContainText(
      EMAIL_CHANGE_REQUESTED_MESSAGE
    );
    await waitForEmailChangeToken(PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL);

    const currentEmailToken = await confirmationTokenFor(
      PLATFORM_OPERATOR_SETTINGS_OPERATOR.email
    );

    const newEmailToken = await confirmationTokenFor(
      PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL
    );

    // Opening a link only offers the confirmation, so the current address
    // stays unconfirmed until its button is pressed.
    await openConfirmation(page, currentEmailToken);
    await expect(
      page.getByRole("button", { name: CONFIRM_BUTTON_LABEL })
    ).toBeVisible();

    await confirmFromLink(page, newEmailToken);
    await expect(page.getByText(PENDING_CURRENT_EMAIL_MESSAGE)).toBeVisible();
    expect(operatorEmail()).toBe(PLATFORM_OPERATOR_SETTINGS_OPERATOR.email);

    await confirmFromLink(page, currentEmailToken);
    await expect(page.getByText(CHANGED_MESSAGE)).toBeVisible();
    expect(operatorEmail()).toBe(PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL);

    // A link an operator confirms twice reports the change it completed,
    // rather than reading as a failure the second time.
    await confirmFromLink(page, currentEmailToken);
    await expect(page.getByText(CHANGED_MESSAGE)).toBeVisible();
  });

  test("the new address signs in afterwards and the previous one does not", async ({
    page,
  }) => {
    await page.goto(platformUrl("/login?next=%2Faccount"));
    await fillLoginForm(page, PLATFORM_OPERATOR_SETTINGS_OPERATOR);

    await expectLoginPage(page);
    await expect(statusMessage(page)).toContainText(LOGIN_FAILED_MESSAGE);

    await signInAsPlatformOperator(
      page,
      {
        email: PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL,
        password: PLATFORM_OPERATOR_SETTINGS_OPERATOR.password,
      },
      "/account"
    );

    await expect(page).toHaveURL(/\/account\/?$/u);
    await openPlatformUserMenu(page);
    await expect(
      page.getByText(PLATFORM_OPERATOR_SETTINGS_OPERATOR.publicId)
    ).toBeVisible();
  });

  test("the email settings screen saves a reply-to that survives a reload", async ({
    page,
  }) => {
    await signInAsPlatformOperator(
      page,
      {
        email: PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL,
        password: PLATFORM_OPERATOR_SETTINGS_OPERATOR.password,
      },
      "/services/email"
    );
    await openCurrentEmailSettings(page);

    await expect(
      page.getByRole("heading", { level: 1, name: "Email delivery" })
    ).toBeVisible();
    await expect(page.getByText("Email settings")).toBeVisible();

    const replyTo = page.getByLabel("Reply-to address (optional)");
    await expect(replyTo).toHaveValue(PLATFORM_SMTP_SEED_REPLY_TO);
    await fillField(replyTo, PLATFORM_OPERATOR_SETTINGS_REPLY_TO);
    await smtpSection(page).getByRole("button", { name: "Save" }).click();

    await expect(statusMessage(page)).toContainText(SMTP_SAVED_MESSAGE);
    expect(smtpReplyTo()).toBe(PLATFORM_OPERATOR_SETTINGS_REPLY_TO);

    await page.goto(platformUrl("/services/email"));
    await expect(page.getByLabel("Reply-to address (optional)")).toHaveValue(
      PLATFORM_OPERATOR_SETTINGS_REPLY_TO
    );
  });

  test("the email settings screen refuses a save once another session has saved", async ({
    page,
  }) => {
    await signInAsPlatformOperator(
      page,
      {
        email: PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL,
        password: PLATFORM_OPERATOR_SETTINGS_OPERATOR.password,
      },
      "/services/email"
    );

    const replyTo = page.getByLabel("Reply-to address (optional)");
    const stored = smtpReplyTo();
    await expect(replyTo).toHaveValue(stored);

    // Another session saves while this screen is open.
    runSql(`
      UPDATE platform_smtp_config
      SET revision = revision + 1, updated_at = NOW();
    `);

    await fillField(replyTo, CONFLICTING_REPLY_TO);
    await smtpSection(page).getByRole("button", { name: "Save" }).click();

    await expect(statusMessage(page)).toContainText(SMTP_SAVE_CONFLICT_MESSAGE);
    expect(smtpReplyTo()).toBe(stored);
  });

  test("the change-password URL opens the form while signed in and the reset screen otherwise", async ({
    page,
  }) => {
    await page.goto(platformUrl("/.well-known/change-password"));
    await expect(page).toHaveURL(/\/reset-password\/?$/u);

    await signInAsPlatformOperator(
      page,
      {
        email: PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL,
        password: PLATFORM_OPERATOR_SETTINGS_OPERATOR.password,
      },
      "/account"
    );
    await page.goto(platformUrl("/.well-known/change-password"));

    await expect(page).toHaveURL(/\/account#change-password$/u);
    await expect(
      accountSection(page, "Change password").getByRole("button", {
        name: "Change password",
      })
    ).toBeInViewport();
  });

  test("the account screen changes the password, keeps this session, and ends the others", async ({
    browser,
    page,
  }) => {
    const current = {
      email: PLATFORM_OPERATOR_SETTINGS_NEW_EMAIL,
      password: PLATFORM_OPERATOR_SETTINGS_OPERATOR.password,
    };

    const otherDevice = await browser.newContext();
    const otherPage = await otherDevice.newPage();
    await signInAsPlatformOperator(otherPage, current, "/account");
    await signInAsPlatformOperator(page, current, "/account");

    const section = accountSection(page, "Change password");
    await submitPasswordChange(
      page,
      "wrong-password",
      PLATFORM_OPERATOR_SETTINGS_NEW_PASSWORD
    );
    await expect(section.getByText(WRONG_PASSWORD_MESSAGE)).toBeVisible();

    await submitPasswordChange(
      page,
      current.password,
      PLATFORM_OPERATOR_SETTINGS_NEW_PASSWORD
    );
    await expect(section.getByText(PASSWORD_CHANGED_MESSAGE)).toBeVisible();
    await recordIssuedSessionCookies(await page.context().cookies());

    await page.goto(platformUrl("/account"));
    await expect(page).toHaveURL(/\/account\/?$/u);
    await openPlatformUserMenu(page);
    await expect(
      page.getByText(PLATFORM_OPERATOR_SETTINGS_OPERATOR.publicId)
    ).toBeVisible();

    await otherPage.goto(platformUrl("/account"));
    await expectLoginPage(otherPage);

    await fillLoginForm(otherPage, current);
    await expect(otherPage.getByText(LOGIN_FAILED_MESSAGE)).toBeVisible();

    await signInAsPlatformOperator(
      otherPage,
      { ...current, password: PLATFORM_OPERATOR_SETTINGS_NEW_PASSWORD },
      "/account"
    );
    await expect(otherPage).toHaveURL(/\/account\/?$/u);
    await otherDevice.close();
  });
});
