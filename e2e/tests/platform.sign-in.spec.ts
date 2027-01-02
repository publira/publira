import { randomUUID } from "node:crypto";

import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  applyScenarioSql,
  deletePlatformOperatorsByEmails,
  restorePlatformSettingsRow,
  runSql,
  snapshotPlatformSettingsRow,
} from "../src/db";
import { fillField } from "../src/forms";
import { stubGoogleSignIn } from "../src/google-sign-in";
import { tokenFromLink, waitForMessageTo } from "../src/mail";
import { stubMicrosoftSignIn } from "../src/microsoft-sign-in";
import {
  signInAsSeedPlatformSuperAdmin,
  signOutPlatform,
} from "../src/platform";
import {
  platformSignInProvidersTag,
  revalidatePlatformTags,
} from "../src/revalidate";
import {
  PLATFORM_GOOGLE_CLIENT_ID,
  PLATFORM_MICROSOFT_CLIENT_ID,
  PLATFORM_MICROSOFT_DIRECTORY_ID,
  PLATFORM_SIGN_IN_OPERATOR,
  PLATFORM_SIGN_IN_SCENARIO,
  platformGoogleAccount,
  platformMicrosoftAccount,
} from "../src/scenarios/platform-sign-in";
import { fillLoginForm } from "../src/session";
import { totpCode } from "../src/totp";
import { uniqueSuffix } from "../src/unique-suffix";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

/**
 * Signing in to the Platform Console with Google and Microsoft, from the
 * clients a Super admin registers to an operator who has no password at all,
 * with the second factor an operator holds asked for or left to the provider,
 * and with the password sign-in turned off.
 *
 * The providers are played by routes that answer their authorization endpoints
 * with an ID token the provider's stand-in in the stack signs; everything after
 * that is the console and the API as deployed.
 */

const SETTINGS_PATH = "/services/sign-in";

const PROVIDERS = ["Google", "Microsoft"] as const;

type Provider = (typeof PROVIDERS)[number];

const added: string[] = [];

/** Sign `name` in at `provider` on every page and window of `context`. */
const stubProvider = async (
  context: BrowserContext,
  provider: Provider,
  name: string
): Promise<void> => {
  await (provider === "Google"
    ? stubGoogleSignIn(context, platformGoogleAccount(name))
    : stubMicrosoftSignIn(
        context,
        platformMicrosoftAccount(name, randomUUID()),
        { domainOwnerVerified: false }
      ));
};

/** The page's own content is a section too, so the innermost one is taken. */
const settingsSection = (
  page: Page,
  name:
    | Provider
    | "Leave multi-factor authentication to Google and Microsoft"
    | "Password sign-in"
) =>
  page
    .getByRole("main")
    .locator("section")
    .filter({ has: page.getByRole("heading", { exact: true, name }) })
    .last();

const continueWith = (page: Page, provider: Provider) =>
  page.getByRole("button", { name: `Continue with ${provider}` });

/** Sign in with a password, leaving any confirmation for the test to answer. */
const signInWithPassword = async (page: Page, path: string): Promise<void> => {
  await page.goto(`/login?next=${encodeURIComponent(path)}`);
  await fillLoginForm(page, PLATFORM_SIGN_IN_OPERATOR);
  await page.waitForURL((url) => url.pathname === path);
};

/** Sign out, and sign in to the same account with `provider`. */
const signInAgainWith = async (
  page: Page,
  provider: Provider
): Promise<void> => {
  await signOutPlatform(page);
  await page.goto("/login?next=%2Faccount");
  await continueWith(page, provider).click();
  await page.waitForURL((url) => url.pathname === "/account");
};

/** Link the Google account `name` from the account settings `page` shows. */
const linkGoogle = async (page: Page, name: string): Promise<void> => {
  await page.getByRole("button", { name: "Link Google" }).click();
  await expect(
    page.getByText(`Confirm it's you to link ${name}@google.example.`)
  ).toBeVisible();
  await fillField(
    page.locator('main form:has(input[name="target"]) input[name="password"]'),
    PLATFORM_SIGN_IN_OPERATOR.password
  );
  await page.getByRole("button", { exact: true, name: "Link" }).click();
  await expect(page.getByText("Your Google account was linked.")).toBeVisible();
};

const removeClient = async (page: Page, provider: Provider): Promise<void> => {
  const section = settingsSection(page, provider);
  await section.getByRole("button", { name: "Remove" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove" })
    .click();
  await expect(
    section.getByText("Not registered", { exact: true })
  ).toBeVisible();
};

const addSuperAdmin = async (page: Page, email: string): Promise<void> => {
  added.push(email);
  await fillField(
    page.getByRole("textbox", { name: /^Name/u }),
    `E2E Provider Operator ${email}`
  );
  await fillField(
    page.getByRole("textbox", { name: /^Email address/u }),
    email
  );
  await page.getByRole("combobox").click();
  await page.getByRole("option", { exact: true, name: "Super admin" }).click();
  await page.getByRole("button", { exact: true, name: "Add" }).click();
};

test.describe("web-platform sign-in with Google and Microsoft", () => {
  test.describe.configure({ mode: "serial" });

  let snapshot = "";

  test.beforeAll(async () => {
    applyScenarioSql(PLATFORM_SIGN_IN_SCENARIO);
    snapshot = snapshotPlatformSettingsRow("platform_sign_in_config");
    runSql("DELETE FROM platform_sign_in_config;");
    await revalidatePlatformTags([platformSignInProvidersTag]);
  });

  test.afterAll(async () => {
    deletePlatformOperatorsByEmails(added.splice(0));
    applyScenarioSql(PLATFORM_SIGN_IN_SCENARIO);

    if (snapshot) {
      restorePlatformSettingsRow("platform_sign_in_config", snapshot);
    } else {
      runSql("DELETE FROM platform_sign_in_config;");
    }

    await revalidatePlatformTags([platformSignInProvidersTag]);
  });

  test("the sign-in screen offers a provider once its client is registered", async ({
    browser,
    page,
  }) => {
    const visitor = await browser.newPage({ baseURL: WEB_PLATFORM_BASE_URL });

    // The seed revalidates in the background, so a rerun's first load can
    // still show the clients an earlier run registered.
    await expect(async () => {
      await visitor.goto("/login");
      await expect(
        visitor.getByRole("button", { exact: true, name: "Sign in" })
      ).toBeVisible();
      await expect(continueWith(visitor, "Google")).toHaveCount(0, {
        timeout: 1000,
      });
    }).toPass();

    await signInAsSeedPlatformSuperAdmin(page, SETTINGS_PATH);
    const google = settingsSection(page, "Google");
    const microsoft = settingsSection(page, "Microsoft");

    await expect(
      google.getByText(`${WEB_PLATFORM_BASE_URL}/api/v1/auth/google/callback`, {
        exact: true,
      })
    ).toBeVisible();
    await expect(
      microsoft.getByText(
        `${WEB_PLATFORM_BASE_URL}/api/v1/auth/microsoft/callback`,
        { exact: true }
      )
    ).toBeVisible();

    const googleClientId = google.getByRole("textbox", { name: /^Client ID/u });
    await fillField(googleClientId, "not-a-client");
    await google.getByRole("button", { name: "Save" }).click();
    await expect(
      google.getByText(/^Enter a client ID ending in/u)
    ).toBeVisible();

    await fillField(googleClientId, PLATFORM_GOOGLE_CLIENT_ID);
    await google.getByRole("button", { name: "Save" }).click();
    await expect(google.getByText("Registered", { exact: true })).toBeVisible();

    await visitor.reload();
    await expect(continueWith(visitor, "Google")).toBeVisible();
    await expect(continueWith(visitor, "Microsoft")).toHaveCount(0);

    await fillField(
      microsoft.getByRole("textbox", { name: /^Application \(client\) ID/u }),
      PLATFORM_MICROSOFT_CLIENT_ID
    );
    await fillField(
      microsoft.getByRole("textbox", { name: /^Directory \(tenant\) ID/u }),
      PLATFORM_MICROSOFT_DIRECTORY_ID
    );
    await microsoft.getByRole("button", { name: "Save" }).click();
    await expect(
      microsoft.getByText("Registered", { exact: true })
    ).toBeVisible();

    await visitor.reload();
    await expect(continueWith(visitor, "Google")).toBeVisible();
    await expect(continueWith(visitor, "Microsoft")).toBeVisible();
    await visitor.close();
  });

  for (const provider of PROVIDERS) {
    test(`a new operator sets up their account, signs in, and confirms it's them with ${provider}`, async ({
      browser,
      page,
    }) => {
      const name = `e2e-${provider.toLowerCase()}-${uniqueSuffix()}`;
      const email = `${name}@example.com`;

      await signInAsSeedPlatformSuperAdmin(page, "/operators/new");
      await addSuperAdmin(page, email);
      await expect(page.locator("tr", { hasText: email })).toBeVisible();

      const token = tokenFromLink(
        await waitForMessageTo(email),
        "/confirm-password"
      );

      const context = await browser.newContext({
        baseURL: WEB_PLATFORM_BASE_URL,
      });

      await stubProvider(context, provider, name);
      const operator = await context.newPage();

      // Nobody's account until the mailed link says whose it is.
      await operator.goto("/login");
      await continueWith(operator, provider).click();
      await expect(
        operator.getByText(
          `This ${provider} account can't sign in to this console.`
        )
      ).toBeVisible();

      await operator.goto(
        `/confirm-password?token=${encodeURIComponent(token)}`
      );
      await continueWith(operator, provider).click();
      await expect(
        operator.getByText(`Your account is ready. Sign in with ${provider}.`)
      ).toBeVisible();

      await operator.goto("/login?next=%2Foperators%2Fnew");
      await continueWith(operator, provider).click();
      await operator.waitForURL((url) => url.pathname === "/operators/new");

      // They have no password, so the provider is all the dialog offers.
      const second = `${name}-added@example.com`;
      await addSuperAdmin(operator, second);

      const dialog = operator.getByRole("dialog", {
        name: "Confirm it's you",
      });

      await expect(continueWith(operator, provider)).toBeVisible();
      await expect(dialog.getByLabel("Password")).toHaveCount(0);
      await continueWith(operator, provider).click();

      await operator.waitForURL((url) => url.pathname === "/operators");
      await expect(operator.locator("tr", { hasText: second })).toBeVisible();
      await context.close();
    });
  }

  test("an operator links both accounts, signs in with each, and unlinks them", async ({
    context,
    page,
  }) => {
    const name = `e2e-linked-${uniqueSuffix()}`;
    await stubProvider(context, "Google", name);
    await stubProvider(context, "Microsoft", name);

    await signInWithPassword(page, "/account");
    await linkGoogle(page, name);

    // The account linked first proves who links the second.
    await page.getByRole("button", { name: "Link Microsoft" }).click();
    await expect(
      page.getByText(`Confirm it's you to link ${name}@microsoft.example.`)
    ).toBeVisible();
    await continueWith(page, "Google").click();
    await expect(
      page.getByText("Your Microsoft account was linked.")
    ).toBeVisible();

    await signInAgainWith(page, "Google");
    await signInAgainWith(page, "Microsoft");

    await page.getByRole("button", { name: "Unlink Google" }).click();
    const dialog = page.getByRole("dialog", { name: "Unlink Google?" });
    await dialog
      .getByRole("button", { name: "Continue with Microsoft" })
      .click();
    await expect(
      page.getByText("Your Google account was unlinked.")
    ).toBeVisible();

    await page.getByRole("button", { name: "Unlink Microsoft" }).click();
    const last = page.getByRole("dialog", { name: "Unlink Microsoft?" });
    await fillField(
      last.locator('input[name="password"]'),
      PLATFORM_SIGN_IN_OPERATOR.password
    );
    await last.getByRole("button", { exact: true, name: "Unlink" }).click();
    await expect(
      page.getByText("Your Microsoft account was unlinked.")
    ).toBeVisible();

    await signOutPlatform(page);
    await continueWith(page, "Google").click();
    await expect(
      page.getByText("This Google account can't sign in to this console.")
    ).toBeVisible();
  });

  test("a provider sign-in asks for the second factor the operator holds, until a Super admin leaves it to the provider", async ({
    browser,
    page,
  }) => {
    const name = `e2e-mfa-${uniqueSuffix()}`;

    const context = await browser.newContext({
      baseURL: WEB_PLATFORM_BASE_URL,
    });

    await stubProvider(context, "Google", name);
    const operator = await context.newPage();

    await signInWithPassword(operator, "/account");
    await linkGoogle(operator, name);
    await operator.getByRole("button", { exact: true, name: "Set up" }).click();

    const secretText = await operator
      .getByText(/^[A-Z2-7]{16,}$/u)
      .textContent();

    const secret = secretText?.trim() ?? "";
    await fillField(operator.getByLabel("Verification code"), totpCode(secret));
    await operator
      .getByRole("button", { name: "Turn on multi-factor authentication" })
      .click();
    await expect(
      operator.getByText("Multi-factor authentication is now on.")
    ).toBeVisible();

    await signOutPlatform(operator);
    await operator.goto("/login?next=%2Ftenants");
    await continueWith(operator, "Google").click();
    await expect(operator).toHaveURL(/\/mfa$/u);
    // The enrollment spent the current step, and a step is accepted once.
    await fillField(
      operator.getByLabel("Verification code"),
      totpCode(secret, 1)
    );
    await operator.getByRole("button", { name: "Verify" }).click();
    await operator.waitForURL((url) => url.pathname === "/tenants");

    await signInAsSeedPlatformSuperAdmin(page, SETTINGS_PATH);

    const section = settingsSection(
      page,
      "Leave multi-factor authentication to Google and Microsoft"
    );

    await expect(section.getByText("Off", { exact: true })).toBeVisible();
    await section.getByRole("button", { name: "Turn on" }).click();
    await page
      .getByRole("alertdialog", {
        name: "Leave multi-factor authentication to Google and Microsoft?",
      })
      .getByRole("button", { name: "Turn on" })
      .click();
    await expect(section.getByText("On", { exact: true })).toBeVisible();

    await signInAgainWith(operator, "Google");
    await context.close();

    await section.getByRole("button", { name: "Turn off" }).click();
    await expect(section.getByText("Off", { exact: true })).toBeVisible();
  });

  test("a Super admin turns the password sign-in off and on, and the sign-in screen follows", async ({
    browser,
    page,
  }) => {
    const visitor = await browser.newPage({ baseURL: WEB_PLATFORM_BASE_URL });

    const signIn = visitor.getByRole("button", {
      exact: true,
      name: "Sign in",
    });

    // Opened while a password still signed operators in.
    await visitor.goto("/login");
    await expect(signIn).toBeVisible();

    await signInAsSeedPlatformSuperAdmin(page, SETTINGS_PATH);
    const section = settingsSection(page, "Password sign-in");
    await section.getByRole("button", { name: "Turn off" }).click();
    await page
      .getByRole("alertdialog", { name: "Turn off password sign-in?" })
      .getByRole("button", { name: "Turn off" })
      .click();
    await expect(section.getByText("Off", { exact: true })).toBeVisible();

    await fillLoginForm(visitor, PLATFORM_SIGN_IN_OPERATOR);
    await expect(
      visitor.getByText(/^Password sign-in to this console is off\./u)
    ).toBeVisible();

    await visitor.reload();
    await expect(continueWith(visitor, "Google")).toBeVisible();
    await expect(signIn).toHaveCount(0);
    await expect(visitor.getByRole("textbox")).toHaveCount(0);
    await expect(
      visitor.getByRole("link", { name: "Forgot your password?" })
    ).toHaveCount(0);

    // An operator added meanwhile is asked for no password they could not use.
    const email = `e2e-password-off-${uniqueSuffix()}@example.com`;
    await page.goto("/operators/new");
    await addSuperAdmin(page, email);
    await expect(page.locator("tr", { hasText: email })).toBeVisible();

    const token = tokenFromLink(
      await waitForMessageTo(email),
      "/confirm-password"
    );

    await visitor.goto(`/confirm-password?token=${encodeURIComponent(token)}`);
    await expect(
      visitor.getByText("Set up your account", { exact: true }).first()
    ).toBeVisible();
    await expect(continueWith(visitor, "Google")).toBeVisible();
    await expect(visitor.getByLabel(/password/iu)).toHaveCount(0);
    await page.goto(SETTINGS_PATH);

    // The last client is the only way in left, so it stays.
    await removeClient(page, "Google");
    const microsoft = settingsSection(page, "Microsoft");
    await microsoft.getByRole("button", { name: "Remove" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Remove" })
      .click();
    await expect(
      microsoft.getByText(/^Password sign-in is off, so the last client/u)
    ).toBeVisible();

    await section.getByRole("button", { name: "Turn on" }).click();
    await expect(section.getByText("On", { exact: true })).toBeVisible();

    await visitor.goto("/login");
    await expect(signIn).toBeVisible();
    await expect(continueWith(visitor, "Microsoft")).toBeVisible();
    await visitor.close();
  });

  test("a platform with no client left offers a password alone, and keeps it on", async ({
    browser,
    page,
  }) => {
    await signInAsSeedPlatformSuperAdmin(page, SETTINGS_PATH);
    await removeClient(page, "Microsoft");

    const section = settingsSection(page, "Password sign-in");
    await expect(
      section.getByRole("button", { name: "Turn off" })
    ).toBeDisabled();
    await expect(
      section.getByText(/^Register a Google or Microsoft client/u)
    ).toBeVisible();

    const visitor = await browser.newPage({ baseURL: WEB_PLATFORM_BASE_URL });
    await visitor.goto("/login");
    await expect(
      visitor.getByRole("button", { exact: true, name: "Sign in" })
    ).toBeVisible();
    await expect(
      visitor.getByRole("button", { name: /^Continue with/u })
    ).toHaveCount(0);
    await visitor.close();
  });
});
