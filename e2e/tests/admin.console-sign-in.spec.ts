import { randomUUID } from "node:crypto";

import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { selectOption, signInAsAdmin, signOutAdmin } from "../src/admin";
import { applyScenarioSql } from "../src/db";
import { fillField } from "../src/forms";
import { stubGoogleSignIn } from "../src/google-sign-in";
import { linkFrom, waitForMessageTo } from "../src/mail";
import { stubMicrosoftSignIn } from "../src/microsoft-sign-in";
import {
  consoleSignInProvidersTag,
  revalidateAdminTags,
} from "../src/revalidate";
import {
  CONSOLE_GOOGLE_CLIENT_ID,
  CONSOLE_MICROSOFT_CLIENT_ID,
  CONSOLE_MICROSOFT_DIRECTORY_ID,
  CONSOLE_SIGN_IN_ADMIN,
  CONSOLE_SIGN_IN_EDITOR,
  CONSOLE_SIGN_IN_EDITOR_ACCOUNT,
  CONSOLE_SIGN_IN_SCENARIO,
  CONSOLE_SIGN_IN_TENANT,
  consoleGoogleAccount,
  consoleMicrosoftAccount,
} from "../src/scenarios/console-sign-in";
import { fillLoginForm } from "../src/session";
import { totpCode } from "../src/totp";
import { uniqueSuffix } from "../src/unique-suffix";
import { WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL } from "../src/urls";

/**
 * Signing in to a tenant's console with Google and Microsoft, from the clients
 * a tenant admin registers for it to a member who has no password at all, and
 * asking them for the second factor they hold or leaving it to the provider, and
 * turning the password sign-in off beside them.
 *
 * The providers are played by routes that answer their authorization endpoints
 * with an ID token the provider's stand-in in the stack signs; everything after
 * that is the console and the API as deployed.
 */

const ACCOUNT_PATH = "/settings/account";
const MEMBERS_PATH = "/members";
const SETTINGS_PATH = "/integrations/sign-in";

const PROVIDERS = ["Google", "Microsoft"] as const;

type Provider = (typeof PROVIDERS)[number];

/** Sign `name` in at `provider` on every page and window of `context`. */
const stubProvider = async (
  context: BrowserContext,
  provider: Provider,
  name: string
): Promise<void> => {
  await (provider === "Google"
    ? stubGoogleSignIn(context, consoleGoogleAccount(name))
    : stubMicrosoftSignIn(
        context,
        consoleMicrosoftAccount(name, randomUUID()),
        {
          domainOwnerVerified: false,
        }
      ));
};

const continueWith = (page: Page, provider: Provider) =>
  page.getByRole("button", { name: `Continue with ${provider}` });

const callbackUrl = (provider: Provider): string =>
  `${WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL}/api/v1/auth/${provider.toLowerCase()}/callback`;

/** The part of the console's own clients that is `provider`'s. */
const consoleClient = (page: Page, provider: Provider) =>
  page
    .getByRole("main")
    .locator("div")
    .filter({
      has: page.getByRole("heading", { exact: true, level: 3, name: provider }),
    })
    .filter({ hasText: callbackUrl(provider) })
    .last();

/** The page's own content is a section too, so the innermost one is taken. */
const settingsSection = (
  page: Page,
  name:
    | "Leave multi-factor authentication to Google and Microsoft"
    | "Password sign-in to this console"
) =>
  page
    .getByRole("main")
    .locator("section")
    .filter({ has: page.getByRole("heading", { exact: true, name }) })
    .last();

const invitationRow = (page: Page, email: string) =>
  page.getByRole("row").filter({ hasText: email });

const inviteTenantAdmin = async (page: Page, email: string): Promise<void> => {
  await fillField(page.getByLabel("Email address to invite"), email);
  await selectOption(
    page,
    // The required mark is part of the label, and every member row has a
    // combobox named "Role of …".
    page.getByRole("combobox", { name: /^Role\W*$/u }),
    "Tenant admin"
  );
  await page.getByRole("button", { name: "Send invitation" }).click();
};

const removeClient = async (page: Page, provider: Provider): Promise<void> => {
  await consoleClient(page, provider)
    .getByRole("button", { name: "Remove" })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove" })
    .click();
};

/** Sign out, and sign in to the same account with `provider`. */
const signInAgainWith = async (
  page: Page,
  provider: Provider
): Promise<void> => {
  await signOutAdmin(page);
  await page.goto(`/login?next=${encodeURIComponent(ACCOUNT_PATH)}`);
  await continueWith(page, provider).click();
  await page.waitForURL((url) => url.pathname === ACCOUNT_PATH);
};

test.use({ baseURL: WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL });

test.describe("web-admin sign-in with Google and Microsoft", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(async () => {
    applyScenarioSql(CONSOLE_SIGN_IN_SCENARIO);
    await revalidateAdminTags([
      consoleSignInProvidersTag(CONSOLE_SIGN_IN_TENANT.id),
    ]);
  });

  test.afterAll(async () => {
    applyScenarioSql(CONSOLE_SIGN_IN_SCENARIO);
    await revalidateAdminTags([
      consoleSignInProvidersTag(CONSOLE_SIGN_IN_TENANT.id),
    ]);
  });

  test("the sign-in screen offers the client readers use, and the console's own once registered", async ({
    browser,
    page,
  }) => {
    const visitor = await browser.newPage({
      baseURL: WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL,
    });

    // The seed revalidates in the background, so a rerun's first load can
    // still show the clients an earlier run registered.
    await expect(async () => {
      await visitor.goto("/login");
      await expect(continueWith(visitor, "Google")).toBeVisible();
      await expect(continueWith(visitor, "Microsoft")).toHaveCount(0, {
        timeout: 1000,
      });
    }).toPass();

    await signInAsAdmin(
      page,
      CONSOLE_SIGN_IN_ADMIN,
      SETTINGS_PATH,
      WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL
    );
    const google = consoleClient(page, "Google");
    const microsoft = consoleClient(page, "Microsoft");

    await expect(google.getByText("Readers' client")).toBeVisible();
    await expect(microsoft.getByText("Not offered")).toBeVisible();

    const googleClientId = google.getByRole("textbox", { name: /^Client ID/u });
    await fillField(googleClientId, "not-a-client");
    await google.getByRole("button", { name: "Save the client" }).click();
    await expect(
      google.getByText(/^Enter a client ID ending in/u)
    ).toBeVisible();

    await fillField(googleClientId, CONSOLE_GOOGLE_CLIENT_ID);
    await google.getByRole("button", { name: "Save the client" }).click();
    await expect(google.getByText("Console's own client")).toBeVisible();

    await fillField(
      microsoft.getByRole("textbox", { name: /^Application \(client\) ID/u }),
      CONSOLE_MICROSOFT_CLIENT_ID
    );
    await fillField(
      microsoft.getByRole("textbox", { name: /^Directory \(tenant\) ID/u }),
      CONSOLE_MICROSOFT_DIRECTORY_ID
    );
    await microsoft.getByRole("button", { name: "Save the client" }).click();
    await expect(microsoft.getByText("Console's own client")).toBeVisible();

    await visitor.reload();
    await expect(continueWith(visitor, "Google")).toBeVisible();
    await expect(continueWith(visitor, "Microsoft")).toBeVisible();
    await visitor.close();
  });

  for (const provider of PROVIDERS) {
    test(`an invited member accepts, signs in, and confirms it's them with ${provider}`, async ({
      browser,
      page,
    }) => {
      const name = `e2e-${provider.toLowerCase()}-${uniqueSuffix()}`;
      const email = `${name}@example.com`;

      await signInAsAdmin(
        page,
        CONSOLE_SIGN_IN_ADMIN,
        MEMBERS_PATH,
        WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL
      );
      await inviteTenantAdmin(page, email);
      await expect(invitationRow(page, email)).toBeVisible();

      const invitation = linkFrom(
        await waitForMessageTo(email),
        "/accept-invite"
      );

      const context = await browser.newContext({
        baseURL: WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL,
      });

      await stubProvider(context, provider, name);
      const member = await context.newPage();

      // Nobody's account until the invitation says whose it is.
      await member.goto("/login");
      await continueWith(member, provider).click();
      await expect(
        member.getByText(
          `This ${provider} account can't sign in to this console.`
        )
      ).toBeVisible();

      await member.goto(invitation);
      await continueWith(member, provider).click();
      await expect(
        member.getByText(
          `The invitation is accepted. Sign in with ${provider}.`
        )
      ).toBeVisible();

      await member.goto(`/login?next=${encodeURIComponent(MEMBERS_PATH)}`);
      await continueWith(member, provider).click();
      await member.waitForURL((url) => url.pathname === MEMBERS_PATH);

      // They have no password, so the provider is all the dialog offers.
      const second = `${name}-invited@example.com`;
      await inviteTenantAdmin(member, second);

      const dialog = member.getByRole("dialog", { name: "Confirm it's you" });
      await expect(continueWith(member, provider)).toBeVisible();
      await expect(dialog.getByLabel("Password")).toHaveCount(0);
      await continueWith(member, provider).click();

      await expect(invitationRow(member, second)).toBeVisible();
      await context.close();
    });
  }

  test("a member links an account linked on the site and a new one, and signs in with each", async ({
    context,
    page,
  }) => {
    await stubProvider(context, "Google", CONSOLE_SIGN_IN_EDITOR_ACCOUNT);
    await stubProvider(context, "Microsoft", CONSOLE_SIGN_IN_EDITOR_ACCOUNT);

    // Linked on the site, which takes no more than a session there.
    await page.goto("/login");
    await continueWith(page, "Google").click();
    await expect(
      page.getByText(
        "sign in with it and link the Google account from your account settings"
      )
    ).toBeVisible();

    await page.goto(`/login?next=${encodeURIComponent(ACCOUNT_PATH)}`);
    await fillLoginForm(page, CONSOLE_SIGN_IN_EDITOR);
    await page.waitForURL((url) => url.pathname === ACCOUNT_PATH);
    await expect(page.getByText("Linked on the site only.")).toBeVisible();

    await page.getByRole("button", { name: "Link Google" }).click();
    await expect(
      page.getByText(
        `Confirm it's you to link ${CONSOLE_SIGN_IN_EDITOR_ACCOUNT}@google.example.`
      )
    ).toBeVisible();
    await fillField(
      page.locator(
        'main form:has(input[name="target"]) input[name="password"]'
      ),
      CONSOLE_SIGN_IN_EDITOR.password
    );
    await page.getByRole("button", { exact: true, name: "Link" }).click();
    await expect(
      page.getByText("Your Google account was linked.")
    ).toBeVisible();

    // The account linked first proves who links the second.
    await page.getByRole("button", { name: "Link Microsoft" }).click();
    await expect(
      page.getByText(
        `Confirm it's you to link ${CONSOLE_SIGN_IN_EDITOR_ACCOUNT}@microsoft.example.`
      )
    ).toBeVisible();
    await continueWith(page, "Google").click();
    await expect(
      page.getByText("Your Microsoft account was linked.")
    ).toBeVisible();

    await signInAgainWith(page, "Google");
    await signInAgainWith(page, "Microsoft");
  });

  test("a provider sign-in asks for the second factor the account holds, until a Tenant admin leaves it to the provider", async ({
    browser,
    page,
  }) => {
    const context = await browser.newContext({
      baseURL: WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL,
    });

    await stubProvider(context, "Google", CONSOLE_SIGN_IN_EDITOR_ACCOUNT);
    const member = await context.newPage();

    await member.goto(`/login?next=${encodeURIComponent(ACCOUNT_PATH)}`);
    await continueWith(member, "Google").click();
    await member.waitForURL((url) => url.pathname === ACCOUNT_PATH);
    await member.getByRole("button", { exact: true, name: "Set up" }).click();
    const secretText = await member.getByText(/^[A-Z2-7]{16,}$/u).textContent();
    const secret = secretText?.trim() ?? "";
    await fillField(member.getByLabel("Verification code"), totpCode(secret));
    await member
      .getByRole("button", { name: "Turn on multi-factor authentication" })
      .click();
    await expect(
      member.getByText("Multi-factor authentication is now on.")
    ).toBeVisible();

    await signOutAdmin(member);
    await member.goto(`/login?next=${encodeURIComponent(MEMBERS_PATH)}`);
    await continueWith(member, "Google").click();
    await expect(member).toHaveURL(/\/mfa$/u);
    // The enrollment spent the current step, and a step is accepted once.
    await fillField(
      member.getByLabel("Verification code"),
      totpCode(secret, 1)
    );
    await member.getByRole("button", { name: "Verify" }).click();
    await member.waitForURL((url) => url.pathname === MEMBERS_PATH);

    await signInAsAdmin(
      page,
      CONSOLE_SIGN_IN_ADMIN,
      SETTINGS_PATH,
      WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL
    );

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

    await signInAgainWith(member, "Google");
    await context.close();

    // The last client of the console's own is what the setting relies on.
    await removeClient(page, "Microsoft");
    await expect(
      consoleClient(page, "Microsoft").getByText("Not offered")
    ).toBeVisible();
    await removeClient(page, "Google");
    await expect(
      consoleClient(page, "Google").getByText(
        /^Multi-factor authentication is left to Google and Microsoft/u
      )
    ).toBeVisible();

    await section.getByRole("button", { name: "Turn off" }).click();
    await expect(section.getByText("Off", { exact: true })).toBeVisible();
  });

  test("removing the console's clients leaves the one readers use", async ({
    browser,
    page,
  }) => {
    await signInAsAdmin(
      page,
      CONSOLE_SIGN_IN_ADMIN,
      SETTINGS_PATH,
      WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL
    );

    await removeClient(page, "Google");
    await expect(
      consoleClient(page, "Google").getByText("Readers' client")
    ).toBeVisible();

    // Nothing vouches for a second factor on the readers' client.
    await expect(
      settingsSection(
        page,
        "Leave multi-factor authentication to Google and Microsoft"
      ).getByRole("button", { name: "Turn on" })
    ).toBeDisabled();

    const visitor = await browser.newPage({
      baseURL: WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL,
    });

    await visitor.goto("/login");
    await expect(continueWith(visitor, "Google")).toBeVisible();
    await expect(continueWith(visitor, "Microsoft")).toHaveCount(0);
    await visitor.close();
  });

  test("a Tenant admin turns the password sign-in off and on, and the sign-in screen follows", async ({
    browser,
    page,
  }) => {
    const name = `e2e-password-off-${uniqueSuffix()}`;
    const email = `${name}@example.com`;

    const context = await browser.newContext({
      baseURL: WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL,
    });

    await stubProvider(context, "Google", name);
    const visitor = await context.newPage();

    const signIn = visitor.getByRole("button", {
      exact: true,
      name: "Sign in",
    });

    // Opened while a password still signed members in.
    await visitor.goto("/login");
    await expect(signIn).toBeVisible();

    await signInAsAdmin(
      page,
      CONSOLE_SIGN_IN_ADMIN,
      SETTINGS_PATH,
      WEB_ADMIN_CONSOLE_SIGN_IN_BASE_URL
    );
    const section = settingsSection(page, "Password sign-in to this console");
    await section.getByRole("button", { name: "Turn off" }).click();
    await page
      .getByRole("alertdialog", { name: "Turn off password sign-in?" })
      .getByRole("button", { name: "Turn off" })
      .click();
    await expect(section.getByText("Off", { exact: true })).toBeVisible();

    await fillLoginForm(visitor, CONSOLE_SIGN_IN_EDITOR);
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

    // A member invited meanwhile is asked for no password they could not use.
    await page.goto(MEMBERS_PATH);
    await inviteTenantAdmin(page, email);
    await expect(invitationRow(page, email)).toBeVisible();
    await visitor.goto(
      linkFrom(await waitForMessageTo(email), "/accept-invite")
    );
    await expect(continueWith(visitor, "Google")).toBeVisible();
    await expect(visitor.getByRole("textbox")).toHaveCount(0);
    await continueWith(visitor, "Google").click();
    await expect(
      visitor.getByText("The invitation is accepted. Sign in with Google.")
    ).toBeVisible();
    await visitor.goto(`/login?next=${encodeURIComponent(ACCOUNT_PATH)}`);
    await continueWith(visitor, "Google").click();
    await visitor.waitForURL((url) => url.pathname === ACCOUNT_PATH);

    // The readers' client is the only way in left, so it stays.
    await page.goto(SETTINGS_PATH);
    await page
      .getByRole("group", { exact: true, name: "Google" })
      .getByRole("checkbox", { name: "Offer Sign in with Google" })
      .uncheck();
    await page
      .getByRole("button", { name: "Save the sign-in providers" })
      .click();
    await expect(
      page.getByText(/^Password sign-in to the console is off, and members/u)
    ).toBeVisible();

    await page.goto(SETTINGS_PATH);
    await section.getByRole("button", { name: "Turn on" }).click();
    await expect(section.getByText("On", { exact: true })).toBeVisible();

    await signOutAdmin(visitor);
    await visitor.goto("/login");
    await expect(signIn).toBeVisible();
    await expect(continueWith(visitor, "Google")).toBeVisible();
    await context.close();
  });
});
