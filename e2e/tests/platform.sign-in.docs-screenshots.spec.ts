import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

import { test } from "../src/console-sessions";
import {
  quoteSqlLiteral,
  restorePlatformSettingsRow,
  runSql,
  snapshotPlatformSettingsRow,
} from "../src/db";
import {
  DOCS_LOCALES,
  docsScreen,
  docsSection,
  docsText,
  docsTextPattern,
  expectDocsScreenshot,
  setDocsLocale,
} from "../src/docs-screenshots";
import {
  platformSignInProvidersTag,
  revalidatePlatformTags,
} from "../src/revalidate";
import { DOCS_PLATFORM_OPERATOR } from "../src/scenarios/docs-platform";
import {
  PLATFORM_GOOGLE_CLIENT_ID,
  PLATFORM_MICROSOFT_CLIENT_ID,
  PLATFORM_MICROSOFT_DIRECTORY_ID,
} from "../src/scenarios/platform-sign-in";
import { SEED_PLATFORM_SUPER_ADMIN } from "../src/scenarios/platform-tenants";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

/**
 * Signing in to the Platform Console, as `docs/<locale>/3-operations/` shows
 * it: the sign-in screen before and after the platform registers its Google
 * and Microsoft clients, the screen that registers them, leaves the second
 * factor to them, and turns the password sign-in off, and an operator's linked
 * accounts.
 *
 * Nothing here turns the password sign-in off: every other shot of the console
 * signs in with a password meanwhile.
 *
 * Which providers the sign-in screen offers is one setting of the whole
 * stack, so every test here, in every locale, is in one group that runs in
 * order on one worker.
 */
test.use({ baseURL: WEB_PLATFORM_BASE_URL });

/**
 * Open the sign-in screen once it offers the providers, or no longer does.
 * Dropping the tag revalidates in the background, so the first load after a
 * change can still show the clients as they were.
 */
const openSignIn = async (
  page: Page,
  locale: string,
  offered: boolean
): Promise<void> => {
  await setDocsLocale(page, WEB_PLATFORM_BASE_URL, locale);

  const buttons = page.getByRole("button", {
    name: docsTextPattern(locale, "platform.auth.providers.continue"),
  });

  await expect(async () => {
    await page.goto("/login");
    await expect(
      page.getByRole("link", {
        name: docsText(locale, "platform.auth.login.forgot_password"),
      })
    ).toBeVisible();
    await expect(buttons).toHaveCount(offered ? 2 : 0, { timeout: 1000 });
  }).toPass();
  // Offered only once the page has hydrated.
  await expect(
    page.getByRole("button", {
      name: docsText(locale, "platform.auth.login.passkey_submit"),
    })
  ).toBeVisible();
};

const removeClients = async (): Promise<void> => {
  runSql("DELETE FROM platform_sign_in_config;");
  await revalidatePlatformTags([platformSignInProvidersTag]);
};

const registerClients = async (): Promise<void> => {
  runSql(`
    DELETE FROM platform_sign_in_config;
    INSERT INTO platform_sign_in_config (
      google_client_id, microsoft_client_id, microsoft_directory_id
    )
    VALUES (
      ${quoteSqlLiteral(PLATFORM_GOOGLE_CLIENT_ID)},
      ${quoteSqlLiteral(PLATFORM_MICROSOFT_CLIENT_ID)},
      ${quoteSqlLiteral(PLATFORM_MICROSOFT_DIRECTORY_ID)}
    );
  `);
  await revalidatePlatformTags([platformSignInProvidersTag]);
};

test.describe("web-platform sign-in documentation screenshots", () => {
  test.describe.configure({ mode: "default" });

  let snapshot = "";

  test.beforeAll(() => {
    snapshot = snapshotPlatformSettingsRow("platform_sign_in_config");
  });

  test.afterAll(async () => {
    await removeClients();

    if (snapshot) {
      restorePlatformSettingsRow("platform_sign_in_config", snapshot);
    }
  });

  for (const locale of DOCS_LOCALES) {
    test(`before any client is registered, in ${locale}`, async ({
      consoleSessions,
      page,
    }) => {
      await removeClients();
      await openSignIn(page, locale, false);

      await expectDocsScreenshot(page, {
        locale,
        element: page.getByRole("main"),
        page: "operations/platform-console",
        subject: "sign-in",
      });

      await consoleSessions.signIn(
        page,
        SEED_PLATFORM_SUPER_ADMIN,
        WEB_PLATFORM_BASE_URL
      );
      await setDocsLocale(page, WEB_PLATFORM_BASE_URL, locale);
      await page.goto("/services/sign-in");
      await expect(
        page.getByRole("heading", { exact: true, name: "Microsoft" })
      ).toBeVisible();

      await expectDocsScreenshot(page, {
        locale,
        element: docsScreen(page),
        page: "operations/platform-console",
        subject: "sign-in-clients",
      });
    });

    test(`once both clients are registered, in ${locale}`, async ({
      consoleSessions,
      page,
    }) => {
      await registerClients();
      await openSignIn(page, locale, true);

      await expectDocsScreenshot(page, {
        locale,
        element: page.getByRole("main"),
        page: "operations/platform-console",
        subject: "sign-in-providers",
      });

      await consoleSessions.signIn(
        page,
        SEED_PLATFORM_SUPER_ADMIN,
        WEB_PLATFORM_BASE_URL
      );
      await setDocsLocale(page, WEB_PLATFORM_BASE_URL, locale);
      await page.goto("/services/sign-in");

      const passwordSignIn = docsSection(
        page,
        docsText(locale, "platform.sign_in.password.title")
      );

      await expect(
        passwordSignIn.getByRole("button", {
          name: docsText(locale, "platform.sign_in.password.turn_off"),
        })
      ).toBeEnabled();

      await expectDocsScreenshot(page, {
        locale,
        element: docsSection(
          page,
          docsText(locale, "platform.sign_in.provider_mfa.title")
        ),
        page: "operations/platform-console",
        subject: "provider-mfa",
      });
      await expectDocsScreenshot(page, {
        locale,
        element: passwordSignIn,
        page: "operations/platform-console",
        subject: "password-sign-in",
      });

      await consoleSessions.signIn(
        page,
        DOCS_PLATFORM_OPERATOR,
        WEB_PLATFORM_BASE_URL
      );
      await setDocsLocale(page, WEB_PLATFORM_BASE_URL, locale);
      await page.goto("/account");

      const linked = docsSection(
        page,
        docsText(locale, "platform.settings.linked.title")
      );

      await expect(
        linked.getByText(DOCS_PLATFORM_OPERATOR.email)
      ).toBeVisible();

      await expectDocsScreenshot(page, {
        locale,
        element: linked,
        page: "operations/platform-console",
        subject: "linked-accounts",
      });
    });
  }
});
