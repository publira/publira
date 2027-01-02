import { generateKeyPairSync } from "node:crypto";

import { expect } from "@playwright/test";

import { test } from "../src/console-sessions";
import {
  DOCS_LOCALES,
  docsSection,
  docsText,
  expectDocsScreenshot,
  setDocsLocale,
} from "../src/docs-screenshots";
import { fillField } from "../src/forms";
import { SIGN_IN_PROVIDERS_ADMIN } from "../src/scenarios/sign-in-providers";
import { WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL } from "../src/urls";

/**
 * The tenant console's sign-in providers, as
 * `docs/<locale>/4-console/7-sign-in.md` shows them: Apple, Google, and
 * Microsoft, each offered, with where readers see its button, and the clients
 * the console's own sign-in uses, with whether it leaves the second factor to
 * them and whether it takes a password. Then what those clients put on the console's sign-in screen and on a member's account
 * settings.
 *
 * Saving them changes the sign-in screens of the tenant's site, so they are
 * saved on the tenant of `db/seeds/scenarios/340_sign_in_providers.sql`,
 * which names an iOS app, and which the setup of this project and the sign-in
 * providers suite each write afresh before they run.
 */
test.use({ baseURL: WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL });

// Every locale saves the same tenant's providers, and finds the key the locale
// before it saved, so they run in order on one worker rather than beside each
// other.
test.describe.configure({ mode: "default" });

const SIGN_IN_PATH = "/integrations/sign-in";

// Generated per run, as the sign-in providers suite generates its own: the
// server accepts a real P-256 key, and the console never shows it back.
const APPLE_KEY = generateKeyPairSync("ec", {
  namedCurve: "P-256",
  privateKeyEncoding: { format: "pem", type: "pkcs8" },
  publicKeyEncoding: { format: "pem", type: "spki" },
}).privateKey;

for (const locale of DOCS_LOCALES) {
  const t = (key: string): string => docsText(locale, key);

  test.describe(`web-admin sign-in documentation screenshots in ${locale}`, () => {
    test("Apple, Google, and Microsoft, offered", async ({
      consoleSessions,
      page,
    }) => {
      await consoleSessions.signIn(
        page,
        SIGN_IN_PROVIDERS_ADMIN,
        WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL
      );
      await setDocsLocale(page, WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL, locale);
      await page.goto(SIGN_IN_PATH);

      const apple = page.getByRole("group", {
        exact: true,
        name: t("admin.settings.sign_in.apple.title"),
      });

      const google = page.getByRole("group", {
        exact: true,
        name: t("admin.settings.sign_in.google.title"),
      });

      const microsoft = page.getByRole("group", {
        exact: true,
        name: t("admin.settings.sign_in.microsoft.title"),
      });

      await apple
        .getByRole("checkbox", {
          name: t("admin.settings.sign_in.apple.enabled"),
        })
        .check();
      await fillField(
        apple.getByRole("textbox", {
          name: t("admin.settings.sign_in.apple.services_id"),
        }),
        "com.example.comics.web"
      );
      await fillField(
        apple.getByRole("textbox", {
          name: t("admin.settings.sign_in.apple.team_id"),
        }),
        "ABCDE12345"
      );
      await fillField(
        apple.getByRole("textbox", {
          name: t("admin.settings.sign_in.apple.key_id"),
        }),
        "2X9R4HXF34"
      );

      // The run in the locale before this one saved a key, which the form
      // keeps until it is asked to take another.
      const changeKey = apple.getByRole("button", {
        name: t("admin.settings.credentials.key_change"),
      });

      const keyFile = page.locator('input[name="apple_private_key_file"]');
      await expect(changeKey.or(keyFile).first()).toBeAttached();

      if ((await changeKey.count()) > 0) {
        await changeKey.click();
      }

      await keyFile.setInputFiles({
        buffer: Buffer.from(APPLE_KEY),
        mimeType: "application/octet-stream",
        name: "AuthKey_2X9R4HXF34.p8",
      });
      await google
        .getByRole("checkbox", {
          name: t("admin.settings.sign_in.google.enabled"),
        })
        .check();
      await fillField(
        google.getByRole("textbox", {
          name: t("admin.settings.sign_in.google.web_client_id"),
        }),
        "123456789012-abc123.apps.googleusercontent.com"
      );
      await microsoft
        .getByRole("checkbox", {
          name: t("admin.settings.sign_in.microsoft.enabled"),
        })
        .check();
      await fillField(
        microsoft.getByRole("textbox", {
          name: t("admin.settings.sign_in.microsoft.client_id"),
        }),
        "11111111-2222-3333-4444-555555555555"
      );
      await page
        .getByRole("button", { name: t("admin.settings.sign_in.submit") })
        .click();
      await expect(
        page.getByText(t("admin.settings.sign_in.saved"))
      ).toBeVisible();
      await page.reload();

      // The key is generated for this run, and the console shows the last
      // characters of it.
      await expectDocsScreenshot(page, {
        locale,
        element: apple,
        mask: [
          apple.getByRole("textbox", {
            name: t("admin.settings.sign_in.apple.private_key"),
          }),
        ],
        page: "console/sign-in",
        subject: "apple",
      });
      await expectDocsScreenshot(page, {
        locale,
        element: google,
        page: "console/sign-in",
        subject: "google",
      });
      await expectDocsScreenshot(page, {
        locale,
        element: microsoft,
        page: "console/sign-in",
        subject: "microsoft",
      });
    });

    test("the console's own clients, the sign-in screen, and linked accounts", async ({
      consoleSessions,
      page,
    }) => {
      await consoleSessions.signIn(
        page,
        SIGN_IN_PROVIDERS_ADMIN,
        WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL
      );
      await setDocsLocale(page, WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL, locale);
      await page.goto(SIGN_IN_PATH);

      const section = docsSection(
        page,
        t("admin.settings.console_sign_in.title")
      );

      await fillField(
        section.getByRole("textbox", {
          name: t("admin.settings.sign_in.microsoft.client_id"),
        }),
        "11111111-2222-3333-4444-666666666666"
      );
      await fillField(
        section.getByRole("textbox", {
          name: t("admin.settings.console_sign_in.directory_id"),
        }),
        "66666666-7777-8888-9999-000000000000"
      );
      // One form per provider, Google's first.
      await section
        .getByRole("button", {
          name: t("admin.settings.console_sign_in.submit"),
        })
        .last()
        .click();
      await expect(
        page.getByText(t("admin.settings.console_sign_in.saved"))
      ).toBeVisible();
      await page.reload();
      await expectDocsScreenshot(page, {
        locale,
        element: section,
        page: "console/sign-in",
        subject: "console-clients",
      });
      await expectDocsScreenshot(page, {
        locale,
        element: docsSection(
          page,
          t("admin.settings.console_sign_in.provider_mfa.title")
        ),
        page: "console/sign-in",
        subject: "provider-mfa",
      });
      await expectDocsScreenshot(page, {
        locale,
        element: docsSection(
          page,
          t("admin.settings.console_sign_in.password.title")
        ),
        page: "console/sign-in",
        subject: "password-sign-in",
      });

      await page.goto("/settings/account");
      await expectDocsScreenshot(page, {
        locale,
        element: docsSection(page, t("admin.settings.linked.title")),
        page: "console/setup/your-account",
        subject: "linked-accounts",
      });

      // Signed out, to be shown the sign-in screen.
      await page.context().clearCookies();
      await setDocsLocale(page, WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL, locale);
      await page.goto("/login");
      await expect(page.getByRole("button", { name: /Google/u })).toBeVisible();
      await expect(
        page.getByRole("button", { name: /Microsoft/u })
      ).toBeVisible();
      // Offered only once the page has hydrated.
      await expect(
        page.getByRole("button", {
          name: docsText(locale, "admin.auth.login.passkey_submit"),
        })
      ).toBeVisible();
      await expectDocsScreenshot(page, {
        locale,
        element: page.getByRole("main"),
        page: "console",
        subject: "sign-in-providers",
      });
    });
  });
}
