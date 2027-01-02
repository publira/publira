import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { applyScenarioSql, emptyPlatformOperators, querySql } from "../src/db";
import { fillField } from "../src/forms";
import { expectDocumentLocale } from "../src/locale";
import {
  platformAuditLogsTag,
  platformSetupStatusTag,
  revalidatePlatformTags,
} from "../src/revalidate";
import {
  PLATFORM_SETUP_SCENARIO,
  SETUP_DEFAULT_CURRENCY_CODE,
  SETUP_DEFAULT_CURRENCY_LABEL,
  SETUP_LOCKED_OUT_CURRENCY_LABEL,
  SETUP_DEFAULT_LOCALE_CODE,
  SETUP_DEFAULT_LOCALE_LABEL,
  SETUP_OPERATOR,
  SETUP_TIMEZONE,
} from "../src/scenarios/platform-setup";
import { fillLoginForm } from "../src/session";
import { platformUrl } from "../src/urls";

/**
 * `Password` told apart from `Password (confirm)`: both labels start the same
 * way, and `Field.Label required` appends the asterisk that ends this one.
 */
const passwordInput = (page: Page): Locator =>
  page.getByLabel(/^Password\s*\*$/u);

const savedDefaultLocale = (): string =>
  querySql("SELECT default_locale FROM platform_config WHERE singleton");

const savedDefaultCurrency = (): string =>
  querySql("SELECT default_currency FROM platform_config WHERE singleton");

const savedDefaultTimezone = (): string =>
  querySql("SELECT default_timezone FROM platform_config WHERE singleton");

const savedHelpLinks = (): string =>
  querySql(
    "SELECT help_link_mode || ' ' || coalesce(help_link_base_url, '') FROM platform_config WHERE singleton"
  );

/**
 * Platform Console initial setup: `/setup` → `CreateInitialUser` → the console.
 *
 * The screen renders only while the platform has no operator at all —
 * `CheckSetupStatus` reports setup as complete as soon as one `platform_users`
 * row exists. `afterAll` re-applies the development seed's platform rows
 * whether the suite passed or failed.
 *
 * The browser asks for English throughout, and the setup screen answers in it
 * because a platform that has saved nothing has only `Accept-Language` to go on.
 * What the form saved is then read back from `platform_config` rather than
 * inferred from a screen; that the saved default outranks the visitor's own
 * preference is `platform.locale-switching.spec.ts`, which saves a language and
 * opens the login screen in a context with no cookie at all.
 *
 * The browser runs in a pinned time zone as well, so the zone the form opens on
 * and saves is a known one rather than whichever zone the machine running the
 * suite happens to be in.
 *
 * Serial: the second test asserts what `/setup` does once the first has given
 * the platform an operator, so it has nothing to say if the first one failed.
 */
test.describe.configure({ mode: "serial" });

test.describe("web-platform initial setup", () => {
  test.use({ locale: "en-US", timezoneId: SETUP_TIMEZONE });

  test.beforeAll(async () => {
    emptyPlatformOperators();
    // The console would otherwise keep reading the platform as set up, and
    // show the Help link its policy leads to and the audit entries of the
    // operators just deleted, until the reads expired.
    await revalidatePlatformTags([
      platformAuditLogsTag,
      platformSetupStatusTag,
    ]);
  });

  test.afterAll(() => {
    applyScenarioSql(PLATFORM_SETUP_SCENARIO);
  });

  test("the form creates the first operator and saves the language, time zone, currency, and Help links it chose, refusing a currency the lock keeps", async ({
    page,
  }) => {
    const response = await page.goto(platformUrl("/setup"));

    expect(response?.status(), await page.content()).toBe(200);
    // Exact: the screen's own <title> is "Initial setup | Publira Platform
    // Console", and `getByText` reaches into <head>.
    await expect(
      page.getByText("Initial setup", { exact: true })
    ).toBeVisible();
    await expect(
      page.getByText("Create the first administrator account.")
    ).toBeVisible();

    // The selector opens on what the browser asked for: there is no saved
    // language yet, which is the whole reason this screen chooses one.
    const localeSelect = page.getByRole("combobox", {
      name: /^Default language/u,
    });

    await expect(localeSelect).toHaveText("English");
    // The time zone opens on the browser's own and is left as it is, so what
    // gets saved is the zone the operator never had to choose.
    await expect(
      page.getByRole("combobox", { name: /^Default time zone/u })
    ).toHaveValue(SETUP_TIMEZONE);

    // Emptying the operators deleted the settings row too, so there is no
    // saved currency to start on and the field waits for a choice.
    const currencyInput = page.getByRole("combobox", {
      name: /^Default currency/u,
    });

    await expect(currencyInput).toHaveValue("");

    await fillField(
      page.getByRole("textbox", { name: /^Full name/u }),
      SETUP_OPERATOR.name
    );
    await fillField(
      page.getByRole("textbox", { name: /^Email address/u }),
      SETUP_OPERATOR.email
    );
    await fillField(passwordInput(page), SETUP_OPERATOR.password);
    await fillField(
      page.getByLabel(/^Password \(confirm\)/u),
      SETUP_OPERATOR.password
    );

    await localeSelect.click();
    await page
      .getByRole("option", { exact: true, name: SETUP_DEFAULT_LOCALE_LABEL })
      .click();

    // Help links start on the official documentation, since nothing is saved,
    // and the base address is asked for only once Custom URL is chosen.
    await expect(
      page.getByRole("radio", { name: "Official documentation" })
    ).toBeChecked();
    await page.getByRole("radio", { name: "Custom URL" }).click();

    const helpLinkBase = page.getByRole("textbox", {
      name: /^Documentation base address/u,
    });

    // A protocol-relative address is another host to a browser, so it is
    // refused beside the field before anything is created.
    await fillField(helpLinkBase, "//docs.example.com");
    await page.getByRole("button", { name: "Create administrator" }).click();
    await expect(helpLinkBase).toHaveAttribute("aria-invalid", "true");
    await expect(helpLinkBase).toHaveAccessibleDescription(
      /Enter an absolute HTTP or HTTPS URL, or a path on this host such as \/help/u
    );

    await fillField(helpLinkBase, "/help");

    const chooseCurrency = async (label: string): Promise<void> => {
      await fillField(currencyInput, label);
      await page.getByRole("option", { exact: true, name: label }).click();
      await expect(currencyInput).toHaveValue(label);
    };

    // The seeded tenants have purchases and no payment settings of their
    // own, so the currency they sell in — USD, now that the settings row is
    // gone — cannot change, and the server refuses the whole setup.
    await chooseCurrency(SETUP_LOCKED_OUT_CURRENCY_LABEL);
    await page.getByRole("button", { name: "Create administrator" }).click();
    await expect(
      page.getByText(
        /^A tenant that sells in the saved default currency has had a purchase/u
      )
    ).toBeVisible();

    await chooseCurrency(SETUP_DEFAULT_CURRENCY_LABEL);
    await page.getByRole("button", { name: "Create administrator" }).click();

    await page.waitForURL(
      (url) => url.pathname === "/login" && url.search === "?setup=done"
    );
    await expect(
      page.getByText(
        "Your administrator account has been created. Sign in with it."
      )
    ).toBeVisible();
    expect(savedDefaultLocale()).toBe(SETUP_DEFAULT_LOCALE_CODE);
    expect(savedDefaultCurrency()).toBe(SETUP_DEFAULT_CURRENCY_CODE);
    expect(savedDefaultTimezone()).toBe(SETUP_TIMEZONE);
    expect(savedHelpLinks()).toBe("custom /help");

    // A fresh document rather than the Action's client-side redirect: `<html
    // lang>` is written by the inline script in the root layout, which only runs
    // on a real navigation.
    await page.goto(platformUrl("/login"));
    await expect(
      page.getByText("Platform Console sign-in", { exact: true })
    ).toBeVisible();
    await expectDocumentLocale(page, SETUP_DEFAULT_LOCALE_LABEL);

    await fillLoginForm(page, SETUP_OPERATOR);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Cross-tenant operations hub",
      })
    ).toBeVisible();

    // The first operator is a super admin, which is what makes the console
    // usable at all: nobody else can invite the second one.
    await page.goto(platformUrl("/operators"));
    const row = page.locator("tr", { hasText: SETUP_OPERATOR.email });
    await expect(row.getByText(SETUP_OPERATOR.name)).toBeVisible();
    await expect(row.getByText("Super admin", { exact: true })).toBeVisible();
    await expect(row.getByText("Active", { exact: true })).toBeVisible();

    // The platform's log begins with their own creation, filed under them.
    await page.goto(platformUrl("/audit-logs?action=operator_created"));
    const entry = page.locator("tbody tr");
    await expect(entry).toHaveCount(1);
    await expect(entry).toContainText("Created an operator");
    await expect(entry.getByText(SETUP_OPERATOR.name)).toHaveCount(2);
  });

  test("/setup sends the operator to the login screen once one exists", async ({
    page,
  }) => {
    const response = await page.goto(platformUrl("/setup"));

    // No page content in the message: the browser may already be navigating to
    // `/login`, and `page.content()` throws while it does.
    expect(response?.status()).toBe(200);
    await page.waitForURL((url) => url.pathname === "/login");
    await expect(
      page.getByRole("button", { exact: true, name: "Sign in" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Create administrator" })
    ).toHaveCount(0);
  });
});
