import type { Page, Response } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { applyScenarioSql, querySql, quoteSqlLiteral, runSql } from "../src/db";
import { statusMessage } from "../src/forms";
import {
  carriesLink,
  clearMessagesTo,
  countArrivedMessagesTo,
  tokenFromLink,
  waitForMessageTo,
} from "../src/mail";
import { outboxCheckpoint, waitForWorker } from "../src/outbox";
import {
  ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP,
  ACCOUNT_LIFECYCLE_MEMBER,
  ACCOUNT_LIFECYCLE_REPLAY_PASSWORD,
  ACCOUNT_LIFECYCLE_RESET_PASSWORD,
  ACCOUNT_LIFECYCLE_RETURNING_SIGNUP,
  ACCOUNT_LIFECYCLE_SCENARIO,
  ACCOUNT_LIFECYCLE_SIGNUP,
  ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP,
  ACCOUNT_LIFECYCLE_UNKNOWN_EMAIL,
} from "../src/scenarios/account-lifecycle";
import { SEED_TENANT_ID } from "../src/scenarios/auth";
import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import {
  expectLoginPage,
  fillLoginForm,
  HOST_LOGIN_FAILED_MESSAGE,
  HOST_SESSION_COOKIE_NAME,
  sessionCookieValue,
} from "../src/session";
import { openStorefrontUserMenu, signInAsMember } from "../src/storefront";
import { storefrontUrl } from "../src/urls";

/** The paths the mailed links point at, on the tenant's own domain. */
const VERIFY_PATH = "/verify";
const CONFIRM_PASSWORD_PATH = "/confirm-password";
const RESET_PASSWORD_PATH = "/reset-password";
const RESEND_VERIFICATION_PATH = "/resend-verification";

/**
 * The pending page says the same thing for a free address and a registered one,
 * so the copy names no outcome: which mail was sent is what the mailbox says.
 */
const SIGNUP_SENT_MESSAGE =
  "We sent an email to the address you entered. Open it to continue.";

/** Subject of the mail a sign-up for a registered address sends its owner. */
const SIGNUP_ATTEMPT_SUBJECT = "Seed Tenant sign-up attempt";

const VERIFIED_MESSAGE =
  "Your email address has been confirmed. You can sign in now.";

const VERIFY_FAILED_MESSAGE =
  "Could not confirm your email address. The link may have expired or be invalid.";

const RESET_SENT_MESSAGE =
  "We sent a reset email. Open the link in it to set a new password.";

const RESET_DONE_MESSAGE =
  "Your password has been reset. Sign in with your new password.";

const RESET_CONFIRM_FAILED_MESSAGE =
  "Could not reset your password. The link may have expired or be invalid.";

/**
 * The resend page says the same thing for every address, the way the reset
 * request does: a sign-up waiting to be confirmed, one already confirmed, and
 * an address with no account at all all end here.
 */
const RESEND_SENT_MESSAGE =
  "We sent a confirmation email. Open the link in it to finish signing up.";

/** What a failed confirmation offers instead of a dead end. */
const RESEND_VERIFICATION_LINK = "Send a new confirmation email";

/** What each flow says about a link that arrived without its token. */
const VERIFY_LINK_INVALID_MESSAGE =
  "This confirmation link is not valid. Request a new confirmation email.";

const RESET_LINK_INVALID_MESSAGE =
  "This password reset link is not valid. Request a new reset email.";

const RESET_PASSWORD_LINK = "Back to password reset";

/** Matches the seed tenant's account at `email`: another tenant may have one there too. */
const accountAt = (email: string): string =>
  `tenant_id = ${quoteSqlLiteral(SEED_TENANT_ID)} AND email = ${quoteSqlLiteral(email)}`;

const accountStatus = (email: string): string =>
  querySql(`SELECT status FROM users WHERE ${accountAt(email)};`);

const accountName = (email: string): string =>
  querySql(`SELECT name FROM users WHERE ${accountAt(email)};`);

const accountCount = (email: string): string =>
  querySql(`SELECT count(*) FROM users WHERE ${accountAt(email)};`);

const isEmailConfirmed = (email: string): boolean =>
  querySql(`
    SELECT email_verified_at IS NOT NULL
    FROM users
    WHERE ${accountAt(email)};
  `) === "t";

/**
 * Whether the account's verification token has already been spent.
 *
 * A replay is only a replay against a token the flow has consumed, so the
 * tests below read this before reopening a link a second time.
 */
const isVerificationTokenUsed = (email: string): boolean =>
  querySql(`
    SELECT used_at IS NOT NULL
    FROM user_email_verification_tokens
    WHERE user_id = (SELECT id FROM users WHERE ${accountAt(email)});
  `) === "t";

/**
 * The same, for the member's password reset. A request deletes the account's
 * earlier tokens before it issues one, so there is never more than a row here.
 */
const isResetTokenCompleted = (): boolean =>
  querySql(`
    SELECT completed_at IS NOT NULL
    FROM user_password_reset_tokens
    WHERE user_id = (
      SELECT id FROM users WHERE public_id = ${quoteSqlLiteral(ACCOUNT_LIFECYCLE_MEMBER.publicId)}
    );
  `) === "t";

/**
 * Date the account's verification token out.
 *
 * The API issues it 24 hours ahead, so nothing but the clock in the row can
 * put a link past its expiry inside a test run.
 */
const expireVerificationToken = (email: string): void => {
  runSql(`
    UPDATE user_email_verification_tokens
    SET expires_at = NOW() - INTERVAL '1 hour'
    WHERE user_id = (SELECT id FROM users WHERE ${accountAt(email)});
  `);
};

/** The same, for the member's outstanding password reset. */
const expireResetToken = (): void => {
  runSql(`
    UPDATE user_password_reset_tokens
    SET expires_at = NOW() - INTERVAL '1 hour'
    WHERE user_id = (
      SELECT id FROM users WHERE public_id = ${quoteSqlLiteral(ACCOUNT_LIFECYCLE_MEMBER.publicId)}
    );
  `);
};

const sessionCookie = async (page: Page): Promise<string | undefined> => {
  const cookies = await page.context().cookies();

  return sessionCookieValue(cookies, HOST_SESSION_COOKIE_NAME);
};

interface SignupAccount {
  email: string;
  name: string;
  password: string;
}

/**
 * Fill the sign-up form the page shows and submit it. A reader who came by a
 * link has the sign-in form still in the document, hidden, under the same
 * labels.
 */
const submitSignupForm = async (
  page: Page,
  account: SignupAccount
): Promise<void> => {
  const field = (label: string) =>
    page.getByLabel(label, { exact: true }).filter({ visible: true });

  await field("Display name").fill(account.name);
  await field("Email address").fill(account.email);
  await field("Password").fill(account.password);
  await field("Confirm password").fill(account.password);
  await page.getByRole("button", { name: "Sign up" }).click();
};

/** Open `/signup`, fill it, and submit it. */
const submitSignup = async (
  page: Page,
  account: SignupAccount
): Promise<void> => {
  await page.goto(storefrontUrl("/signup"));
  await submitSignupForm(page, account);
};

/** Fill `/resend-verification` and submit it. */
const submitResendVerification = async (
  page: Page,
  email: string
): Promise<void> => {
  await page.goto(storefrontUrl("/resend-verification"));
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send confirmation email" }).click();
};

/** Fill `/reset-password` and submit it. */
const submitResetRequest = async (page: Page, email: string): Promise<void> => {
  await page.goto(storefrontUrl("/reset-password"));
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send reset email" }).click();
};

/**
 * Open a mailed link on the origin the browser reaches web-storefront on.
 */
const openWithToken = (
  page: Page,
  pathname: string,
  token: string
): Promise<Response | null> =>
  page.goto(storefrontUrl(`${pathname}?token=${encodeURIComponent(token)}`));

const CONFIRM_ADDRESS_BUTTON_LABEL = "Confirm email address";

/**
 * Open a mailed verification link and confirm what it offers, which is what
 * spends its token: opening it alone changes nothing.
 */
const confirmAddress = async (page: Page, token: string): Promise<void> => {
  await openWithToken(page, VERIFY_PATH, token);
  await page
    .getByRole("button", { name: CONFIRM_ADDRESS_BUTTON_LABEL })
    .click();
};

/** Set a new password on the `/confirm-password` form and submit it. */
const submitNewPassword = async (
  page: Page,
  password: string
): Promise<void> => {
  await page.getByLabel(/^New password\s*\*?$/u).fill(password);
  await page.getByLabel(/^Confirm new password\s*\*?$/u).fill(password);
  await page.getByRole("button", { name: "Reset password" }).click();
};

/**
 * A reader's first contact with a tenant site: signing up, confirming the
 * address, and resetting a forgotten password.
 *
 * Every token below is read out of Mailpit (`e2e/compose.yaml`), because the
 * API stores them hashed and the mailed link is the only readable form of one.
 *
 * The suite owns every account it touches — `100_account_lifecycle.sql` — and
 * re-applies that scenario afterwards to put the member's password back and
 * remove the accounts the sign-ups created. `mode: "serial"` keeps a
 * confirmation in the same order as the request that issued its token, keeps
 * a replay after the use it replays, and keeps the reset that changes the
 * member's password to the end.
 */
test.describe("web-storefront reader account lifecycle", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    applyScenarioSql(ACCOUNT_LIFECYCLE_SCENARIO);
    // Mail from an earlier run of this suite is still in the sink, and its
    // links point at tokens the scenario has just deleted.
    await Promise.all([
      clearMessagesTo(ACCOUNT_LIFECYCLE_SIGNUP.email),
      clearMessagesTo(ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP.email),
      clearMessagesTo(ACCOUNT_LIFECYCLE_RETURNING_SIGNUP.email),
      clearMessagesTo(ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP.email),
      clearMessagesTo(ACCOUNT_LIFECYCLE_MEMBER.email),
      clearMessagesTo(ACCOUNT_LIFECYCLE_UNKNOWN_EMAIL),
    ]);
  });

  test.afterAll(() => {
    applyScenarioSql(ACCOUNT_LIFECYCLE_SCENARIO);
  });

  test("signing up lands on the pending page and issues no session", async ({
    page,
  }) => {
    await submitSignup(page, ACCOUNT_LIFECYCLE_SIGNUP);

    await page.waitForURL(/\/signup\/pending\/?$/u);
    await expect(page.getByText(SIGNUP_SENT_MESSAGE)).toBeVisible();
    await expect(
      page.getByText(`Sent to: ${ACCOUNT_LIFECYCLE_SIGNUP.email}`)
    ).toBeVisible();

    expect(await sessionCookie(page)).toBeUndefined();
    // The worker opens the account after the form has answered.
    await expect
      .poll(() => accountStatus(ACCOUNT_LIFECYCLE_SIGNUP.email))
      .toBe("inactive");
    expect(isEmailConfirmed(ACCOUNT_LIFECYCLE_SIGNUP.email)).toBe(false);
  });

  test("the mailed link confirms the address and the new account signs in", async ({
    page,
  }) => {
    const message = await waitForMessageTo(ACCOUNT_LIFECYCLE_SIGNUP.email);
    const token = tokenFromLink(message, VERIFY_PATH);

    // Opening the link only offers the confirmation; the account stays as
    // it was until the reader presses the button.
    await openWithToken(page, VERIFY_PATH, token);
    await expect(
      page.getByRole("button", { name: CONFIRM_ADDRESS_BUTTON_LABEL })
    ).toBeVisible();
    expect(accountStatus(ACCOUNT_LIFECYCLE_SIGNUP.email)).toBe("inactive");
    expect(isEmailConfirmed(ACCOUNT_LIFECYCLE_SIGNUP.email)).toBe(false);
    expect(isVerificationTokenUsed(ACCOUNT_LIFECYCLE_SIGNUP.email)).toBe(false);

    await page
      .getByRole("button", { name: CONFIRM_ADDRESS_BUTTON_LABEL })
      .click();

    await expect(page.getByText(VERIFIED_MESSAGE)).toBeVisible();
    expect(accountStatus(ACCOUNT_LIFECYCLE_SIGNUP.email)).toBe("active");
    expect(isEmailConfirmed(ACCOUNT_LIFECYCLE_SIGNUP.email)).toBe(true);

    await signInAsMember(page, ACCOUNT_LIFECYCLE_SIGNUP, "/my");

    await expect(page).toHaveURL(/\/my\/?$/u);
    await expect(
      page.getByRole("heading", { level: 1, name: "My Page" })
    ).toBeVisible();
    await openStorefrontUserMenu(page);
    await expect(
      page.getByRole("menu").getByText(ACCOUNT_LIFECYCLE_SIGNUP.name)
    ).toBeVisible();
    expect(await sessionCookie(page)).toBeTruthy();
  });

  test("confirming the consumed verification link again reports the confirmation", async ({
    page,
  }) => {
    // The same message the test above read; nothing has been sent to this
    // address since, so the link in it is the one the flow already spent.
    const message = await waitForMessageTo(ACCOUNT_LIFECYCLE_SIGNUP.email);
    const token = tokenFromLink(message, VERIFY_PATH);
    expect(isVerificationTokenUsed(ACCOUNT_LIFECYCLE_SIGNUP.email)).toBe(true);

    await confirmAddress(page, token);

    // A reader who confirms their link twice is told the address is
    // confirmed, rather than that something went wrong with a confirmation
    // that worked.
    await expect(page.getByText(VERIFIED_MESSAGE)).toBeVisible();
    expect(accountStatus(ACCOUNT_LIFECYCLE_SIGNUP.email)).toBe("active");
    expect(isEmailConfirmed(ACCOUNT_LIFECYCLE_SIGNUP.email)).toBe(true);
  });

  test("a reader who signs up from a series page is back on it after the first sign-in", async ({
    page,
  }) => {
    const seriesUrl = storefrontUrl(`/series/${SEED_TENANT.series.publicId}`);

    await page.goto(seriesUrl);
    await page
      .getByRole("link", {
        name: `Sign in to follow ${SEED_TENANT.series.title}`,
      })
      .click();
    await page.getByRole("link", { exact: true, name: "Sign up" }).click();
    await page.waitForURL(/\/signup\?/u);
    await submitSignupForm(page, ACCOUNT_LIFECYCLE_RETURNING_SIGNUP);
    await page.waitForURL(/\/signup\/pending/u);

    const message = await waitForMessageTo(
      ACCOUNT_LIFECYCLE_RETURNING_SIGNUP.email
    );

    await confirmAddress(page, tokenFromLink(message, VERIFY_PATH));
    await expect(page.getByText(VERIFIED_MESSAGE)).toBeVisible();
    await page.getByRole("main").getByRole("link", { name: "Sign in" }).click();
    await page.waitForURL(/\/login/u);
    await fillLoginForm(page, ACCOUNT_LIFECYCLE_RETURNING_SIGNUP);

    await expect(page).toHaveURL(seriesUrl);
    await expect(
      page.getByRole("button", { name: `Follow ${SEED_TENANT.series.title}` })
    ).toBeVisible();
  });

  /**
   * A registered address ends where a free one ends, so the browser says
   * nothing about which addresses have accounts. The only place the difference
   * appears is the account owner's mailbox, and what arrives there reports the
   * attempt rather than acting on the account.
   */
  test("signing up with a registered address lands on the pending page and tells its owner", async ({
    page,
  }) => {
    await clearMessagesTo(ACCOUNT_LIFECYCLE_MEMBER.email);

    await submitSignup(page, {
      email: ACCOUNT_LIFECYCLE_MEMBER.email,
      name: "Impersonating Signup",
      password: "another-password",
    });

    await page.waitForURL(/\/signup\/pending\/?$/u);
    await expect(page.getByText(SIGNUP_SENT_MESSAGE)).toBeVisible();
    await expect(
      page.getByText(`Sent to: ${ACCOUNT_LIFECYCLE_MEMBER.email}`)
    ).toBeVisible();
    expect(await sessionCookie(page)).toBeUndefined();

    // The worker queues the notice in the same transaction as anything else it
    // does with the sign-up, so once the notice arrives the rows below are final.
    const message = await waitForMessageTo(ACCOUNT_LIFECYCLE_MEMBER.email);

    // No account was added under the address, and the registered one is as it
    // was: still its owner's, and still confirmed.
    expect(accountCount(ACCOUNT_LIFECYCLE_MEMBER.email)).toBe("1");
    expect(accountName(ACCOUNT_LIFECYCLE_MEMBER.email)).toBe(
      ACCOUNT_LIFECYCLE_MEMBER.name
    );
    expect(accountStatus(ACCOUNT_LIFECYCLE_MEMBER.email)).toBe("active");
    expect(isEmailConfirmed(ACCOUNT_LIFECYCLE_MEMBER.email)).toBe(true);

    expect(message.subject).toBe(SIGNUP_ATTEMPT_SUBJECT);
    expect(message.text).toContain(RESET_PASSWORD_PATH);
    expect(message.text).not.toContain(RESEND_VERIFICATION_PATH);
    // Nothing that confirms an address: whoever submitted the form must not be
    // able to reach this account through the mail their attempt produced.
    expect(() => tokenFromLink(message, VERIFY_PATH)).toThrow();
  });

  /**
   * The same attempt on an account that is registered but still unconfirmed.
   * A reset would set a password that account cannot be signed into with, so
   * the notice its owner receives names the resend page instead.
   */
  test("signing up with an unconfirmed address tells its owner how to finish the first sign-up", async ({
    page,
  }) => {
    await submitSignup(page, ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP);
    await page.waitForURL(/\/signup\/pending\/?$/u);
    expect(isEmailConfirmed(ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP.email)).toBe(
      false
    );
    // The verification mail that sign-up sent is not the one under test, and
    // the notice below is read as the newest message at this address. It is
    // waited for before the mailbox is cleared: the sign-up hands it to the
    // sink after the response the browser already followed, so clearing an
    // empty mailbox would leave it in flight to arrive after the notice.
    await waitForMessageTo(ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP.email);
    await clearMessagesTo(ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP.email);

    await submitSignup(page, {
      email: ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP.email,
      name: "Unconfirmed Impersonating Signup",
      password: "another-password",
    });

    await page.waitForURL(/\/signup\/pending\/?$/u);
    await expect(page.getByText(SIGNUP_SENT_MESSAGE)).toBeVisible();
    expect(await sessionCookie(page)).toBeUndefined();

    const message = await waitForMessageTo(
      ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP.email
    );

    // The waiting account is as its first sign-up left it: one account, under
    // the name that created it, still inactive and still unconfirmed.
    expect(accountCount(ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP.email)).toBe("1");
    expect(accountName(ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP.email)).toBe(
      ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP.name
    );
    expect(accountStatus(ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP.email)).toBe(
      "inactive"
    );
    expect(isEmailConfirmed(ACCOUNT_LIFECYCLE_UNCONFIRMED_SIGNUP.email)).toBe(
      false
    );

    expect(message.subject).toBe(SIGNUP_ATTEMPT_SUBJECT);
    expect(message.text).toContain(RESEND_VERIFICATION_PATH);
    expect(message.text).not.toContain(RESET_PASSWORD_PATH);
    // The resend page is a form the owner fills in themselves: the attempt
    // produces no link that confirms the address on its own.
    expect(() => tokenFromLink(message, VERIFY_PATH)).toThrow();
  });

  test("an expired verification link reports the failure and leaves the account unconfirmed", async ({
    page,
  }) => {
    await submitSignup(page, ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP);
    await page.waitForURL(/\/signup\/pending\/?$/u);

    const message = await waitForMessageTo(
      ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP.email
    );

    const token = tokenFromLink(message, VERIFY_PATH);
    expireVerificationToken(ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP.email);

    await confirmAddress(page, token);

    await expect(page.getByText(VERIFY_FAILED_MESSAGE)).toBeVisible();
    // The account cannot be signed into or reset while it is unconfirmed, so
    // the failure has to offer the one thing that still works on it.
    await expect(
      page.getByRole("link", { name: RESEND_VERIFICATION_LINK })
    ).toBeVisible();
    expect(accountStatus(ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP.email)).toBe(
      "inactive"
    );
    expect(isEmailConfirmed(ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP.email)).toBe(
      false
    );
  });

  /**
   * The way out of the expiry above, and the reason this suite runs in order:
   * the account it confirms is the one the test before it left unconfirmed.
   */
  test("a resend confirms the address whose first link expired", async ({
    page,
  }) => {
    // The expired link's mail is still in the sink, and both carry a `/verify`
    // link, so the one this test spends has to be the only one there.
    await clearMessagesTo(ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP.email);

    await submitResendVerification(
      page,
      ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP.email
    );

    await page.waitForURL(/\/resend-verification\/requested\/?$/u);
    await expect(page.getByText(RESEND_SENT_MESSAGE)).toBeVisible();
    await expect(
      page.getByText(`Sent to: ${ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP.email}`)
    ).toBeVisible();

    const message = await waitForMessageTo(
      ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP.email
    );

    await confirmAddress(page, tokenFromLink(message, VERIFY_PATH));

    await expect(page.getByText(VERIFIED_MESSAGE)).toBeVisible();
    expect(accountStatus(ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP.email)).toBe(
      "active"
    );
    expect(isEmailConfirmed(ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP.email)).toBe(true);

    // The resend left the account alone, so the password from the sign-up is
    // still the one that signs in.
    await signInAsMember(page, ACCOUNT_LIFECYCLE_EXPIRED_SIGNUP, "/my");
    await expect(page).toHaveURL(/\/my\/?$/u);
  });

  test("a resend for an unregistered address lands on the same page and mails nothing", async ({
    page,
  }) => {
    // The worker decides whether the address has an account, after the form
    // has answered; until it has, no mail would have arrived either way.
    const checkpoint = outboxCheckpoint(SEED_TENANT.publicId, [
      "reader_email_verification_request",
    ]);

    await submitResendVerification(page, ACCOUNT_LIFECYCLE_UNKNOWN_EMAIL);

    await page.waitForURL(/\/resend-verification\/requested\/?$/u);
    await expect(page.getByText(RESEND_SENT_MESSAGE)).toBeVisible();
    await expect(
      page.getByText(`Sent to: ${ACCOUNT_LIFECYCLE_UNKNOWN_EMAIL}`)
    ).toBeVisible();

    await waitForWorker(checkpoint);
    expect(accountCount(ACCOUNT_LIFECYCLE_UNKNOWN_EMAIL)).toBe("0");
    expect(await countArrivedMessagesTo(ACCOUNT_LIFECYCLE_UNKNOWN_EMAIL)).toBe(
      0
    );
  });

  test("a reset request for a registered address lands on the requested page", async ({
    page,
  }) => {
    await clearMessagesTo(ACCOUNT_LIFECYCLE_MEMBER.email);

    await submitResetRequest(page, ACCOUNT_LIFECYCLE_MEMBER.email);

    await page.waitForURL(/\/reset-password\/requested\/?$/u);
    await expect(page.getByText(RESET_SENT_MESSAGE)).toBeVisible();
    await expect(
      page.getByText(`Sent to: ${ACCOUNT_LIFECYCLE_MEMBER.email}`)
    ).toBeVisible();

    const message = await waitForMessageTo(ACCOUNT_LIFECYCLE_MEMBER.email);
    expect(tokenFromLink(message, CONFIRM_PASSWORD_PATH)).toHaveLength(64);
  });

  test("a reset request for an unregistered address lands on the same page and mails nothing", async ({
    page,
  }) => {
    const checkpoint = outboxCheckpoint(SEED_TENANT.publicId, [
      "reader_password_reset_request",
    ]);

    await submitResetRequest(page, ACCOUNT_LIFECYCLE_UNKNOWN_EMAIL);

    await page.waitForURL(/\/reset-password\/requested\/?$/u);
    await expect(page.getByText(RESET_SENT_MESSAGE)).toBeVisible();
    await expect(
      page.getByText(`Sent to: ${ACCOUNT_LIFECYCLE_UNKNOWN_EMAIL}`)
    ).toBeVisible();

    await waitForWorker(checkpoint);
    expect(accountCount(ACCOUNT_LIFECYCLE_UNKNOWN_EMAIL)).toBe("0");
    expect(await countArrivedMessagesTo(ACCOUNT_LIFECYCLE_UNKNOWN_EMAIL)).toBe(
      0
    );
  });

  test("a verification link without a token says so and offers a new confirmation email", async ({
    page,
  }) => {
    await page.goto(storefrontUrl(VERIFY_PATH));

    await expect(page.getByText(VERIFY_LINK_INVALID_MESSAGE)).toBeVisible();
    await expect(
      page.getByRole("link", { name: RESEND_VERIFICATION_LINK })
    ).toBeVisible();
  });

  test("a reset link without a token names the reset link and leads back to the request", async ({
    page,
  }) => {
    await page.goto(storefrontUrl(CONFIRM_PASSWORD_PATH));

    await expect(page.getByText(RESET_LINK_INVALID_MESSAGE)).toBeVisible();
    await page.getByRole("link", { name: RESET_PASSWORD_LINK }).click();
    await page.waitForURL(/\/reset-password\/?$/u);
  });

  test("an expired reset link reports the failure and leaves the password alone", async ({
    page,
  }) => {
    await clearMessagesTo(ACCOUNT_LIFECYCLE_MEMBER.email);
    await submitResetRequest(page, ACCOUNT_LIFECYCLE_MEMBER.email);
    await page.waitForURL(/\/reset-password\/requested\/?$/u);

    const message = await waitForMessageTo(ACCOUNT_LIFECYCLE_MEMBER.email);
    const token = tokenFromLink(message, CONFIRM_PASSWORD_PATH);
    expireResetToken();

    await openWithToken(page, CONFIRM_PASSWORD_PATH, token);
    await submitNewPassword(page, ACCOUNT_LIFECYCLE_RESET_PASSWORD);

    await expect(statusMessage(page)).toContainText(
      RESET_CONFIRM_FAILED_MESSAGE
    );

    await signInAsMember(page, ACCOUNT_LIFECYCLE_MEMBER, "/my");
    await expect(page).toHaveURL(/\/my\/?$/u);
  });

  test("the mailed link sets a new password, and only the new one signs in", async ({
    page,
  }) => {
    await clearMessagesTo(ACCOUNT_LIFECYCLE_MEMBER.email);
    await submitResetRequest(page, ACCOUNT_LIFECYCLE_MEMBER.email);
    await page.waitForURL(/\/reset-password\/requested\/?$/u);

    const message = await waitForMessageTo(ACCOUNT_LIFECYCLE_MEMBER.email);
    const token = tokenFromLink(message, CONFIRM_PASSWORD_PATH);

    await openWithToken(page, CONFIRM_PASSWORD_PATH, token);
    await submitNewPassword(page, ACCOUNT_LIFECYCLE_RESET_PASSWORD);

    await page.waitForURL(/\/login\?reset=done$/u);
    await expect(statusMessage(page)).toContainText(RESET_DONE_MESSAGE);

    await page.goto(storefrontUrl("/login?returnTo=%2Fmy"));
    await fillLoginForm(page, ACCOUNT_LIFECYCLE_MEMBER);
    await expectLoginPage(page);
    await expect(statusMessage(page)).toContainText(HOST_LOGIN_FAILED_MESSAGE);

    await signInAsMember(
      page,
      {
        email: ACCOUNT_LIFECYCLE_MEMBER.email,
        password: ACCOUNT_LIFECYCLE_RESET_PASSWORD,
      },
      "/my"
    );

    await expect(page).toHaveURL(/\/my\/?$/u);
    await expect(
      page.getByRole("heading", { name: "Reading history" })
    ).toBeVisible();
  });

  test("reopening the consumed reset link cannot set a second password", async ({
    page,
  }) => {
    // The same message the test above spent, so this is a genuine replay of a
    // completed reset rather than a fresh one. The reset it completed mails a
    // "password changed" notice after it, so the newest message is not
    // necessarily the reset mail.
    const message = await waitForMessageTo(
      ACCOUNT_LIFECYCLE_MEMBER.email,
      (candidate) => carriesLink(candidate, CONFIRM_PASSWORD_PATH)
    );

    const token = tokenFromLink(message, CONFIRM_PASSWORD_PATH);
    expect(isResetTokenCompleted()).toBe(true);

    await openWithToken(page, CONFIRM_PASSWORD_PATH, token);
    await submitNewPassword(page, ACCOUNT_LIFECYCLE_REPLAY_PASSWORD);

    // The completed reset is reported as done rather than as a failure, the
    // way a confirmation link confirmed twice is — but the password it carried
    // never reaches the account.
    await page.waitForURL(/\/login\?reset=done$/u);

    await page.goto(storefrontUrl("/login?returnTo=%2Fmy"));
    await fillLoginForm(page, {
      email: ACCOUNT_LIFECYCLE_MEMBER.email,
      password: ACCOUNT_LIFECYCLE_REPLAY_PASSWORD,
    });
    await expectLoginPage(page);
    await expect(statusMessage(page)).toContainText(HOST_LOGIN_FAILED_MESSAGE);

    await signInAsMember(
      page,
      {
        email: ACCOUNT_LIFECYCLE_MEMBER.email,
        password: ACCOUNT_LIFECYCLE_RESET_PASSWORD,
      },
      "/my"
    );
    await expect(page).toHaveURL(/\/my\/?$/u);
  });
});
