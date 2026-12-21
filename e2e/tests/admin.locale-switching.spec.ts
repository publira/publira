import { expect, test } from "@playwright/test";

import en from "../../locales/en.json" with { type: "json" };
import ja from "../../locales/ja.json" with { type: "json" };
import { signInAsSeedAdmin } from "../src/admin";
import { applyScenarioSql } from "../src/db";
import {
  expectDocumentLocale,
  storedLocaleCookie,
  switchConsoleLocale,
} from "../src/locale";
import { LOCALE_SWITCHING_SCENARIO } from "../src/scenarios/locale-switching";
import {
  WEB_ADMIN_BASE_URL,
  WEB_ADMIN_JAPANESE_DEFAULT_BASE_URL,
} from "../src/urls";

const adminUrl = (pathname: string, baseUrl = WEB_ADMIN_BASE_URL): string =>
  `${baseUrl}${pathname}`;

/**
 * The console keeps no locale in its URLs: the operator's choice lives in the
 * `publira_locale` cookie, and a request without one renders in the language
 * the tenant saved. `proxy.test.ts` covers the cookie parsing; what a running
 * stack adds is that the choice survives a reload, that the saved default
 * answers a screen with no session at all, and that the two resolve in that
 * order.
 */
test.describe("web-admin display language", () => {
  test("the header switcher stores the choice and re-renders the console in it", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/settings");
    await expect(
      page.getByRole("heading", { level: 1, name: "Settings" })
    ).toBeVisible();
    await expectDocumentLocale(page, "English");
    expect(await storedLocaleCookie(page)).toBeUndefined();

    await switchConsoleLocale(page, "English", "日本語");

    // The switcher refreshes the route once the Action settles, which routes
    // the screen onto the new locale without a reload by the operator, and
    // the control sets `<html lang>` itself because the shell is static.
    await expect(
      page.getByRole("heading", { level: 1, name: "設定" })
    ).toBeVisible();
    await expectDocumentLocale(page, "日本語");
    expect(await storedLocaleCookie(page)).toBe("ja");

    // A reload proves the cookie is what carries it, not the action's answer.
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: "設定" })
    ).toBeVisible();
    await expectDocumentLocale(page, "日本語");

    await switchConsoleLocale(page, "日本語", "English");

    await expect(
      page.getByRole("heading", { level: 1, name: "Settings" })
    ).toBeVisible();
    await expectDocumentLocale(page, "English");
    expect(await storedLocaleCookie(page)).toBe("en");
  });

  test("the page and its scripts carry only the selected client catalog", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/creators");
    const response = await page.reload();
    expect(response?.status()).toBe(200);
    const html = await response?.text();

    const scripts = await page.locator("script[src]").evaluateAll((tags) =>
      tags.flatMap((tag) => {
        const src = tag.getAttribute("src");

        return src?.startsWith("/_next/static/") ? [src] : [];
      })
    );

    expect(scripts.length).toBeGreaterThan(0);

    const chunks = await page.evaluate(
      (paths) =>
        Promise.all(
          paths.map(async (src) => {
            const script = await fetch(src);

            if (!script.ok) {
              throw new Error(`Reading ${src} returned HTTP ${script.status}`);
            }

            return script.text();
          })
        ),
      scripts
    );

    const clientMessage = en.admin.auth.login.eyebrow;
    const otherLocaleMessage = ja.admin.auth.login.eyebrow;

    const emailMessage =
      en.email.admin_console_email_change_confirmation.body_current_email;

    expect(html?.includes(clientMessage)).toBe(true);

    for (const message of [otherLocaleMessage, emailMessage]) {
      expect(html?.includes(message), message).toBe(false);
      expect(
        chunks.some((chunk) => chunk.includes(message)),
        message
      ).toBe(false);
    }
  });

  test("the Japanese author list and form use the same creation label", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/creators");
    await switchConsoleLocale(page, "English", "日本語");

    const createAuthor = "著者を作成";
    await page.getByRole("link", { exact: true, name: createAuthor }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: createAuthor })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { exact: true, name: createAuthor })
    ).toBeVisible();
  });

  // The proxy writes the locale in front of the path itself, so one the
  // operator types there is part of the path and matches no screen.
  test("a URL that starts with a locale is not a route and changes no language", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/settings");
    await expect(
      page.getByRole("heading", { level: 1, name: "Settings" })
    ).toBeVisible();

    const response = await page.goto(adminUrl("/ja/settings"));

    expect(response?.status()).toBe(404);
    expect(await storedLocaleCookie(page)).toBeUndefined();

    await page.goto(adminUrl("/settings"));

    await expect(
      page.getByRole("heading", { level: 1, name: "Settings" })
    ).toBeVisible();
    await expectDocumentLocale(page, "English");
  });

  // The documentation is versioned by release, which this test does not pin:
  // `next` for a prerelease, `vX.Y` for the rest.
  test("a screen's Help link opens its section in a new tab, in the display language", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/settings");

    const english = page.getByRole("link", {
      exact: true,
      name: "Help for Settings — General (opens in a new tab)",
    });

    await expect(english).toHaveAttribute(
      "href",
      /^https:\/\/www\.publira\.dev\/docs\/(?:next|v\d+\.\d+)\/console\/setup\/settings#general$/u
    );
    await expect(english).toHaveAttribute("target", "_blank");

    await switchConsoleLocale(page, "English", "日本語");

    await expect(
      page.getByRole("link", {
        exact: true,
        name: "設定 - 基本情報のヘルプ (新しいタブで開きます)",
      })
    ).toHaveAttribute(
      "href",
      /^https:\/\/www\.publira\.dev\/ja\/docs\/(?:next|v\d+\.\d+)\/console\/setup\/settings#%E5%9F%BA%E6%9C%AC%E6%83%85%E5%A0%B1$/u
    );
  });

  // Every locale of `locales/index.json` reaches the console the same way, so
  // one of them being switched to here is what proves a catalog added to the
  // registry is actually served rather than only present in the repository.
  test("the switcher serves Korean as well", async ({ page }) => {
    await signInAsSeedAdmin(page, "/settings");
    await expect(
      page.getByRole("heading", { level: 1, name: "Settings" })
    ).toBeVisible();

    await switchConsoleLocale(page, "English", "한국어");

    await expect(
      page.getByRole("heading", { level: 1, name: "설정" })
    ).toBeVisible();
    await expectDocumentLocale(page, "한국어");
    expect(await storedLocaleCookie(page)).toBe("ko");
  });

  // The two Chinese codes are the ones carrying a subtag, so they are also
  // what proves the cookie and `<html lang>` carry such a code unchanged.
  test("the switcher serves Simplified Chinese as well", async ({ page }) => {
    await signInAsSeedAdmin(page, "/settings");
    await expect(
      page.getByRole("heading", { level: 1, name: "Settings" })
    ).toBeVisible();

    await switchConsoleLocale(page, "English", "简体中文");

    await expect(
      page.getByRole("heading", { level: 1, name: "设置" })
    ).toBeVisible();
    await expectDocumentLocale(page, "简体中文");
    expect(await storedLocaleCookie(page)).toBe("zh-Hans");
  });

  // The two Chinese catalogs share a language and differ only in script, so
  // switching to this one is what proves the choice is carried at the whole
  // code rather than at `zh`.
  test("the switcher serves Traditional Chinese as well", async ({ page }) => {
    await signInAsSeedAdmin(page, "/settings");
    await expect(
      page.getByRole("heading", { level: 1, name: "Settings" })
    ).toBeVisible();

    await switchConsoleLocale(page, "English", "繁體中文");

    await expect(
      page.getByRole("heading", { level: 1, name: "設定" })
    ).toBeVisible();
    await expectDocumentLocale(page, "繁體中文");
    expect(await storedLocaleCookie(page)).toBe("zh-Hant");
  });
});

/**
 * The login screen has no session, so it has no operator to have made a
 * choice. It renders in what the tenant saved, which is read from the public
 * `GetTenant` — and the two seeded tenants save different languages, so the
 * same screen answers in two of them.
 *
 * Two tenants rather than one tenant edited mid-run: that read is a shared
 * `"use cache"` entry with `cacheLife("hours")`, dropped by the tag the admin
 * API revalidates, and the E2E stack runs the APIs without the revalidation
 * settings — https://github.com/publira/publira/issues/1509.
 */
test.describe("web-admin default language", () => {
  test.beforeAll(() => {
    applyScenarioSql(LOCALE_SWITCHING_SCENARIO);
  });

  test("a console with no stored choice opens in the tenant's saved default", async ({
    page,
  }) => {
    const english = await page.goto(adminUrl("/login"));

    expect(english?.status(), await page.content()).toBe(200);
    await expect(page.getByText("Admin console sign-in")).toBeVisible();
    await expect(
      page.getByRole("button", { exact: true, name: "Sign in" })
    ).toBeVisible();
    await expectDocumentLocale(page, "English");

    const japanese = await page.goto(
      adminUrl("/login", WEB_ADMIN_JAPANESE_DEFAULT_BASE_URL)
    );

    expect(japanese?.status(), await page.content()).toBe(200);
    await expect(page.getByText("管理画面ログイン")).toBeVisible();
    await expect(
      page.getByRole("button", { exact: true, name: "ログイン" })
    ).toBeVisible();
    await expectDocumentLocale(page, "日本語");
    // A screen with no session links to the documentation in that language too.
    await expect(
      page.getByRole("link", {
        exact: true,
        name: "ログインのヘルプ (新しいタブで開きます)",
      })
    ).toHaveAttribute(
      "href",
      /^https:\/\/www\.publira\.dev\/ja\/docs\/(?:next|v\d+\.\d+)\/console#%E3%83%AD%E3%82%B0%E3%82%A4%E3%83%B3$/u
    );
  });

  test("a stored choice wins over the tenant default on a screen with no session", async ({
    page,
  }) => {
    await page.context().addCookies([
      {
        name: "publira_locale",
        url: WEB_ADMIN_JAPANESE_DEFAULT_BASE_URL,
        value: "en",
      },
    ]);

    await page.goto(adminUrl("/login", WEB_ADMIN_JAPANESE_DEFAULT_BASE_URL));

    await expect(page.getByText("Admin console sign-in")).toBeVisible();
    await expectDocumentLocale(page, "English");
  });
});
