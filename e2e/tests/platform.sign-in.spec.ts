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
import { tokenFromLink, waitForMessageTo } from "../src/mail";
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
import { uniqueSuffix } from "../src/scenarios/platform-tenants";
import { fillLoginForm } from "../src/session";
import { stubGoogleSignIn, stubMicrosoftSignIn } from "../src/sign-in-provider";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

/**
 * Signing in to the Platform Console with Google and Microsoft, from the
 * clients a Super admin registers to an operator who has no password at all.
 *
 * The providers are played by routes that answer their authorization endpoints
 * with an ID token the stack's sign-in-provider stand-in signs; everything
 * after that is the console and the API as deployed.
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
const providerSection = (page: Page, provider: Provider) =>
  page
    .getByRole("main")
    .locator("section")
    .filter({ has: page.getByRole("heading", { exact: true, name: provider }) })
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

const removeClient = async (page: Page, provider: Provider): Promise<void> => {
  const section = providerSection(page, provider);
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
    const google = providerSection(page, "Google");
    const microsoft = providerSection(page, "Microsoft");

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
    await page.getByRole("button", { name: "Link Google" }).click();
    await expect(
      page.getByText(`Confirm it's you to link ${name}@google.example.`)
    ).toBeVisible();
    await fillField(
      page.locator(
        'main form:has(input[name="target"]) input[name="password"]'
      ),
      PLATFORM_SIGN_IN_OPERATOR.password
    );
    await page.getByRole("button", { exact: true, name: "Link" }).click();
    await expect(
      page.getByText("Your Google account was linked.")
    ).toBeVisible();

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

  test("the sign-in screen stops offering a provider whose client is removed", async ({
    browser,
    page,
  }) => {
    await signInAsSeedPlatformSuperAdmin(page, SETTINGS_PATH);

    await removeClient(page, "Google");
    await removeClient(page, "Microsoft");

    const visitor = await browser.newPage({ baseURL: WEB_PLATFORM_BASE_URL });
    // From the whole response: the buttons are streamed in after the form, so
    // the page has none for a moment either way. The copy itself is in the
    // response whenever a Client Component takes it, hence the brackets.
    const response = await visitor.goto("/login");
    const html = await response?.text();

    expect(html).toContain(">Sign in<");
    expect(html).not.toContain(">Continue with");
    await visitor.close();
  });
});
