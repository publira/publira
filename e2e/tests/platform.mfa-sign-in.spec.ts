import type { Browser, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  applyScenarioSql,
  quoteSqlLiteral,
  restorePlatformSettingsRow,
  runSql,
  snapshotPlatformSettingsRow,
} from "../src/db";
import { fillField, statusMessage } from "../src/forms";
import { stubGoogleSignIn } from "../src/google-sign-in";
import {
  signInAsPlatformOperator,
  signInAsSeedPlatformSuperAdmin,
} from "../src/platform";
import {
  platformSignInProvidersTag,
  revalidatePlatformTags,
} from "../src/revalidate";
import {
  PLATFORM_MFA_OPERATOR,
  PLATFORM_MFA_SCENARIO,
  PLATFORM_PASSKEY_OPERATOR,
} from "../src/scenarios/platform-mfa";
import {
  PLATFORM_GOOGLE_CLIENT_ID,
  PLATFORM_SIGN_IN_OPERATOR,
  PLATFORM_SIGN_IN_SCENARIO,
  platformGoogleAccount,
} from "../src/scenarios/platform-sign-in";
import { totpCode } from "../src/totp";
import { platformUrl, WEB_PLATFORM_BASE_URL } from "../src/urls";
import {
  addVirtualAuthenticator,
  withoutPasskeyAutofill,
} from "../src/webauthn";

/**
 * A Platform Console operator finishing a sign-in on `/mfa`: first the
 * enrollment the platform requires of every operator, then a sign-in with a
 * code from the authenticator, then one with a recovery code that enrollment
 * issued. A second operator enrolls a passkey instead, from Chromium's virtual
 * authenticator, and signs in with it from then on: alone, from the email
 * field's autofill and from **Sign in with a passkey**, and as the step after
 * the password. A third signs in with Google and is held for the same
 * enrollment.
 *
 * Once the requirement is on, no operator can sign in to switch it off
 * without enrolling first, so the scenario file switches it off on teardown
 * instead of the console.
 */

const NEXT_PATH = "/tenants";

const SECURITY_POLICY_PATH = "/policies/security";

const REQUIRE_OPERATOR_MFA =
  "Require multi-factor authentication for every Platform Console operator";

const requireMfaOfOperators = async (browser: Browser): Promise<void> => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInAsSeedPlatformSuperAdmin(page, SECURITY_POLICY_PATH);

  await page
    .getByRole("checkbox", { exact: true, name: REQUIRE_OPERATOR_MFA })
    .setChecked(true);
  await page.getByRole("button", { name: "Save security policy" }).click();
  await expect(statusMessage(page)).toContainText("Security policy saved.");

  // The saved policy is what the page reads back, ticked.
  await page.reload();
  await expect(
    page.getByRole("checkbox", { exact: true, name: REQUIRE_OPERATOR_MFA })
  ).toBeChecked();

  await context.close();
};

const signInToMfa = async (
  page: Page,
  operator: { email: string; password: string } = PLATFORM_MFA_OPERATOR
): Promise<void> => {
  await signInAsPlatformOperator(page, operator, NEXT_PATH);
  await expect(page).toHaveURL(/\/mfa$/u);
};

const recoveryCodes = (page: Page) =>
  page.getByRole("listitem").getByRole("code");

const tenantsHeading = (page: Page) =>
  page.getByRole("heading", { exact: true, name: "Tenants" }).first();

const expectConsole = async (page: Page): Promise<void> => {
  await expect(page).toHaveURL(new RegExp(`${NEXT_PATH}/?$`, "u"));
  await expect(tenantsHeading(page)).toBeVisible();
};

/** The Google account linked to {@link PLATFORM_SIGN_IN_OPERATOR}. */
const LINKED_ACCOUNT = platformGoogleAccount("e2e-mfa-enrollment");

/**
 * Register the platform's Google client and link {@link LINKED_ACCOUNT}. Once
 * the requirement is on, no operator can sign in to do either from the console
 * without enrolling first.
 */
const linkGoogleAccount = async (): Promise<void> => {
  applyScenarioSql(PLATFORM_SIGN_IN_SCENARIO);
  runSql(`
    DELETE FROM platform_sign_in_config;
    INSERT INTO platform_sign_in_config (google_client_id)
    VALUES (${quoteSqlLiteral(PLATFORM_GOOGLE_CLIENT_ID)});
    INSERT INTO platform_user_identities (
      id, platform_user_id, provider, subject, email_at_link
    )
    SELECT
      '018f0f53-0003-7000-8000-000000000001'::uuid,
      id,
      'google',
      ${quoteSqlLiteral(LINKED_ACCOUNT.subject)},
      ${quoteSqlLiteral(LINKED_ACCOUNT.email)}
    FROM platform_users
    WHERE public_id = ${quoteSqlLiteral(PLATFORM_SIGN_IN_OPERATOR.publicId)};
  `);
  await revalidatePlatformTags([platformSignInProvidersTag]);
};

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ browser }) => {
  applyScenarioSql(PLATFORM_MFA_SCENARIO);
  await requireMfaOfOperators(browser);
});

test.afterAll(() => {
  applyScenarioSql(PLATFORM_MFA_SCENARIO);
});

test.describe("platform operator MFA sign-in", () => {
  let secret = "";
  let recoveryCode = "";

  test("a required enrollment shows the recovery codes and goes on to the console", async ({
    page,
  }) => {
    await signInToMfa(page);

    await expect(
      page.getByRole("heading", { name: "Set up multi-factor authentication" })
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Set up an authenticator app" })
      .click();
    const secretText = await page.getByText(/^[A-Z2-7]{16,}$/u).textContent();
    secret = secretText?.trim() ?? "";
    expect(secret).not.toBe("");
    await fillField(page.getByLabel("Verification code"), totpCode(secret));
    await page
      .getByRole("button", { name: "Turn on multi-factor authentication" })
      .click();

    await expect(recoveryCodes(page)).toHaveCount(10);
    await expect(page).toHaveURL(/\/mfa$/u);
    recoveryCode = (await recoveryCodes(page).first().textContent()) ?? "";
    expect(recoveryCode).not.toBe("");

    await page
      .getByRole("link", { name: "Continue to the Platform Console" })
      .click();
    await expect(page).toHaveURL(new RegExp(`${NEXT_PATH}/?$`, "u"));
    await expect(tenantsHeading(page)).toBeVisible();

    // The codes are shown once: going back does not bring them up again.
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${NEXT_PATH}/?$`, "u"));
    await expect(page.getByText(recoveryCode)).toHaveCount(0);
  });

  test("a code from the authenticator finishes the sign-in", async ({
    page,
  }) => {
    await signInToMfa(page);

    // A wrong code keeps the operator on the screen to try again.
    await fillField(page.getByLabel("Verification code"), "000000");
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(
      page.getByText(
        "The code is incorrect. Check your authenticator app and try again."
      )
    ).toBeVisible();
    await expect(page).toHaveURL(/\/mfa$/u);

    // The enrollment spent the current step, and a step is accepted once, so
    // this sign-in presents the next one.
    await fillField(page.getByLabel("Verification code"), totpCode(secret, 1));
    await page.getByRole("button", { name: "Verify" }).click();

    await expect(page).toHaveURL(new RegExp(`${NEXT_PATH}/?$`, "u"));
    await expect(tenantsHeading(page)).toBeVisible();
  });

  test("a recovery code sign-in says how many codes are left and goes on to where the sign-in was heading", async ({
    page,
  }) => {
    await signInToMfa(page);

    await fillField(page.getByLabel("Verification code"), recoveryCode);
    await page.getByRole("button", { name: "Verify" }).click();

    await expect(
      page.getByRole("heading", { name: "Signed in with a recovery code" })
    ).toBeVisible();
    await expect(page.getByText(/^9 recovery codes are left\./u)).toBeVisible();
    await expect(page).toHaveURL(/\/mfa$/u);

    await page
      .getByRole("link", { name: "Continue to the Platform Console" })
      .click();
    await expect(page).toHaveURL(new RegExp(`${NEXT_PATH}/?$`, "u"));
    await expect(tenantsHeading(page)).toBeVisible();

    // A spent recovery code does not sign in a second time.
    await page.context().clearCookies();
    await signInToMfa(page);
    await fillField(page.getByLabel("Verification code"), recoveryCode);
    await page.getByRole("button", { name: "Verify" }).click();
    await expect(
      page.getByText(
        "The code is incorrect. Check your authenticator app and try again."
      )
    ).toBeVisible();
  });

  test("opening /mfa with no challenge goes to the sign-in screen", async ({
    page,
  }) => {
    await page.goto(`${WEB_PLATFORM_BASE_URL}/mfa`);

    await expect(page).toHaveURL(/\/login/u);
  });
});

test.describe("platform operator passkey sign-in", () => {
  test("a required enrollment registers a passkey, which then signs in alone and answers the step after the password", async ({
    page,
  }) => {
    await addVirtualAuthenticator(page);
    await signInToMfa(page, PLATFORM_PASSKEY_OPERATOR);

    await page.getByRole("button", { name: "Set up a passkey" }).click();
    await expect(recoveryCodes(page)).toHaveCount(10);
    await page
      .getByRole("link", { name: "Continue to the Platform Console" })
      .click();
    await expectConsole(page);

    // Signing out leaves the passkey in the authenticator for the next
    // sign-in. The virtual authenticator picks it from the email field's
    // autofill by itself, and a passkey satisfies the requirement with no
    // further step.
    const loginUrl = platformUrl(
      `/login?next=${encodeURIComponent(NEXT_PATH)}`
    );

    await page.context().clearCookies();
    await page.goto(loginUrl);
    await expectConsole(page);

    await withoutPasskeyAutofill(page);
    await page.context().clearCookies();
    await page.goto(loginUrl);
    await page.getByRole("button", { name: "Sign in with a passkey" }).click();
    await expectConsole(page);

    await page.context().clearCookies();
    await signInToMfa(page, PLATFORM_PASSKEY_OPERATOR);
    await page
      .getByRole("button", { exact: true, name: "Use a passkey" })
      .click();
    await expectConsole(page);
  });
});

test.describe("platform operator MFA sign-in with Google", () => {
  let snapshot = "";

  test.beforeAll(async () => {
    snapshot = snapshotPlatformSettingsRow("platform_sign_in_config");
    await linkGoogleAccount();
  });

  test.afterAll(async () => {
    applyScenarioSql(PLATFORM_SIGN_IN_SCENARIO);

    if (snapshot) {
      restorePlatformSettingsRow("platform_sign_in_config", snapshot);
    } else {
      runSql("DELETE FROM platform_sign_in_config;");
    }

    await revalidatePlatformTags([platformSignInProvidersTag]);
  });

  test("a sign-in with Google is held for the required enrollment too", async ({
    page,
  }) => {
    await stubGoogleSignIn(page, LINKED_ACCOUNT);

    // Dropping the tag revalidates in the background, so the first load can
    // still show the sign-in screen without the button.
    const google = page.getByRole("button", { name: "Continue with Google" });
    await expect(async () => {
      await page.goto(`/login?next=${encodeURIComponent(NEXT_PATH)}`);
      await expect(google).toBeVisible({ timeout: 1000 });
    }).toPass();
    await google.click();
    await expect(page).toHaveURL(/\/mfa$/u);

    await page
      .getByRole("button", { name: "Set up an authenticator app" })
      .click();
    const secret = await page.getByText(/^[A-Z2-7]{16,}$/u).textContent();
    await fillField(
      page.getByLabel("Verification code"),
      totpCode(secret?.trim() ?? "")
    );
    await page
      .getByRole("button", { name: "Turn on multi-factor authentication" })
      .click();
    await expect(recoveryCodes(page)).toHaveCount(10);

    await page
      .getByRole("link", { name: "Continue to the Platform Console" })
      .click();
    await expect(page).toHaveURL(new RegExp(`${NEXT_PATH}/?$`, "u"));
    await expect(tenantsHeading(page)).toBeVisible();
  });
});
