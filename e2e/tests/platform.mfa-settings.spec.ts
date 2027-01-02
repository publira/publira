import { expect, test } from "@playwright/test";

import { applyScenarioSql } from "../src/db";
import { fillField, statusMessage } from "../src/forms";
import { signInAsPlatformOperator } from "../src/platform";
import {
  PLATFORM_MFA_SCENARIO,
  PLATFORM_MFA_SETTINGS_OPERATOR,
} from "../src/scenarios/platform-mfa";
import { totpCode } from "../src/totp";
import { platformUrl } from "../src/urls";
import {
  addVirtualAuthenticator,
  withoutPasskeyAutofill,
} from "../src/webauthn";

/**
 * A Platform Console operator managing their own multi-factor authentication from
 * `/account`: turning it on, renewing the recovery codes, and turning it off
 * again, which a code from before the renewal cannot do. The recovery codes
 * are shown only once, so the page the router keeps for Back must not show
 * them again.
 *
 * The same operator, put back to a password alone, then adds a passkey there
 * instead, from Chromium's virtual authenticator, which signs them in alone
 * only once it has answered a sign-in with the password, and renames and
 * removes it. Both use the one account the scenario keeps for this screen, so
 * they run in order on one worker.
 *
 * The scenario switches the platform's requirement off as well, but this
 * suite runs with the parallel ones, before the sign-in suite switches it on.
 */

const ACCOUNT_PATH = "/account";

const LOGIN_URL = platformUrl(
  `/login?next=${encodeURIComponent(ACCOUNT_PATH)}`
);

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  applyScenarioSql(PLATFORM_MFA_SCENARIO);
});

test.afterAll(() => {
  applyScenarioSql(PLATFORM_MFA_SCENARIO);
});

test.describe("platform operator MFA account settings", () => {
  test("an operator turns multi-factor authentication on, renews the recovery codes, and turns it off", async ({
    page,
  }) => {
    await signInAsPlatformOperator(
      page,
      PLATFORM_MFA_SETTINGS_OPERATOR,
      ACCOUNT_PATH
    );
    await expect(page).toHaveURL(new RegExp(`${ACCOUNT_PATH}$`, "u"));
    await expect(
      page.getByText("Multi-factor authentication is off.")
    ).toBeVisible();

    await page.getByRole("button", { exact: true, name: "Set up" }).click();
    const secretText = await page.getByText(/^[A-Z2-7]{16,}$/u).textContent();
    const secret = secretText?.trim() ?? "";
    await fillField(page.getByLabel("Verification code"), totpCode(secret));
    await page
      .getByRole("button", { name: "Turn on multi-factor authentication" })
      .click();

    await expect(
      page.getByText("Multi-factor authentication is now on.")
    ).toBeVisible();
    const recoveryCodes = page.getByRole("listitem").getByRole("code");
    await expect(recoveryCodes).toHaveCount(10);
    const issued = (await recoveryCodes.first().textContent()) ?? "";
    expect(issued).not.toBe("");

    // The codes are shown once: the page the router brings back on Back has
    // the factor on and nothing it issued.
    await page
      .getByRole("navigation")
      .getByRole("link", { exact: true, name: "Tenants" })
      .click();
    await expect(page).toHaveURL(/\/tenants\/?$/u);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`${ACCOUNT_PATH}$`, "u"));
    await expect(
      page.getByText(
        "Multi-factor authentication is on with an authenticator app."
      )
    ).toBeVisible();
    await expect(page.getByText(issued)).toHaveCount(0);

    // A new batch replaces every code, so the first one issued is gone.
    await fillField(
      page
        .locator("form")
        .filter({ hasText: "Regenerate recovery codes" })
        .getByLabel("Verification code"),
      totpCode(secret, 1)
    );
    await page.getByRole("button", { exact: true, name: "Regenerate" }).click();
    await expect(
      page.getByText("New recovery codes have been issued.")
    ).toBeVisible();
    await expect(recoveryCodes).toHaveCount(10);
    await expect(page.getByText(issued)).toHaveCount(0);
    const renewed = (await recoveryCodes.first().textContent()) ?? "";

    // A recovery code may take the factor off, for an operator whose
    // authenticator is gone, but not one the new batch replaced.
    const turnOffForm = page
      .locator("form")
      .filter({ hasText: "Turn off multi-factor authentication" });

    const turnOffCode = turnOffForm.getByLabel("Verification code");

    const turnOff = turnOffForm.getByRole("button", {
      exact: true,
      name: "Turn off",
    });

    await fillField(turnOffCode, issued);
    await turnOff.click();
    await expect(
      turnOffForm.getByText(
        "The code is incorrect. Check your authenticator app and try again."
      )
    ).toBeVisible();
    await expect(
      page.getByText(
        "Multi-factor authentication is on with an authenticator app."
      )
    ).toBeVisible();

    await fillField(turnOffCode, renewed);
    await turnOff.click();
    await expect(
      page.getByText("The authenticator app has been turned off.")
    ).toBeVisible();
    await expect(
      page.getByText("Multi-factor authentication is off.")
    ).toBeVisible();
  });
});

test.describe("platform operator passkey account settings", () => {
  test("a passkey added from the account settings signs in alone once it has answered a sign-in with the password, and is renamed and removed", async ({
    page,
  }) => {
    // The test before this one can leave an authenticator app on the account.
    applyScenarioSql(PLATFORM_MFA_SCENARIO);
    await withoutPasskeyAutofill(page);
    await addVirtualAuthenticator(page);
    await signInAsPlatformOperator(
      page,
      PLATFORM_MFA_SETTINGS_OPERATOR,
      ACCOUNT_PATH
    );
    await expect(page).toHaveURL(new RegExp(`${ACCOUNT_PATH}$`, "u"));
    await expect(page.getByText("No passkeys are registered.")).toBeVisible();

    await page.getByRole("button", { name: "Add a passkey" }).click();

    // The account held no factor, so the passkey brings the recovery codes.
    await expect(page.getByText("The passkey has been added.")).toBeVisible();
    await expect(page.getByRole("listitem").getByRole("code")).toHaveCount(10);
    await expect(
      page.getByText("Multi-factor authentication is on with a passkey.")
    ).toBeVisible();

    await fillField(
      page.getByLabel("Name", { exact: true }),
      "E2E authenticator"
    );
    await page.getByRole("button", { exact: true, name: "Save" }).click();
    await expect(
      page.getByText("The passkey's name has been saved.")
    ).toBeVisible();

    const passkeyNamed = (name: string) =>
      page.getByRole("listitem").filter({ hasText: name });

    await expect(passkeyNamed("E2E authenticator")).toContainText(
      "Not used yet"
    );

    // Signing out leaves the passkey in the authenticator. No password has
    // been given beside it, so it does not sign in alone.
    const signInWithPasskey = page.getByRole("button", {
      name: "Sign in with a passkey",
    });

    await page.context().clearCookies();
    await page.goto(LOGIN_URL);
    await signInWithPasskey.click();
    await expect(statusMessage(page)).toContainText(
      "This passkey cannot sign you in on its own yet."
    );
    await expect(page).toHaveURL(LOGIN_URL);

    // The next sign-in with the password stops for it.
    await signInAsPlatformOperator(
      page,
      PLATFORM_MFA_SETTINGS_OPERATOR,
      ACCOUNT_PATH
    );
    await expect(page).toHaveURL(/\/mfa$/u);
    await page
      .getByRole("button", { exact: true, name: "Use a passkey" })
      .click();
    await expect(page).toHaveURL(new RegExp(`${ACCOUNT_PATH}$`, "u"));
    await expect(passkeyNamed("E2E authenticator")).toContainText("Last used");

    // From then on it needs no password.
    await page.context().clearCookies();
    await page.goto(LOGIN_URL);
    await signInWithPasskey.click();
    await expect(page).toHaveURL(new RegExp(`${ACCOUNT_PATH}$`, "u"));

    await passkeyNamed("E2E authenticator")
      .getByRole("button", { exact: true, name: "Rename" })
      .click();
    await fillField(page.getByLabel("Name", { exact: true }), "Renamed key");
    await page.getByRole("button", { exact: true, name: "Save" }).click();
    await expect(passkeyNamed("Renamed key")).toBeVisible();
    await expect(passkeyNamed("E2E authenticator")).toHaveCount(0);

    // The account holds a factor now, so adding another is confirmed with
    // it: the confirmation field is left empty and the passkey answers.
    await page.getByRole("button", { exact: true, name: "Set up" }).click();
    await expect(page.getByText(/^[A-Z2-7]{16,}$/u)).toBeVisible();

    // So is removing one, and the passkey being removed is proof enough.
    await passkeyNamed("Renamed key")
      .getByRole("button", { exact: true, name: "Remove" })
      .click();
    const removal = page.getByRole("alertdialog");
    await removal.getByRole("button", { exact: true, name: "Remove" }).click();

    await expect(page.getByText("No passkeys are registered.")).toBeVisible();
    await expect(
      page.getByText("Multi-factor authentication is off.")
    ).toBeVisible();

    // With the passkey gone, the password alone signs in again.
    await page.context().clearCookies();
    await signInAsPlatformOperator(
      page,
      PLATFORM_MFA_SETTINGS_OPERATOR,
      ACCOUNT_PATH
    );
    await expect(page).toHaveURL(new RegExp(`${ACCOUNT_PATH}$`, "u"));
  });
});
