import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

import { test } from "../src/console-sessions";
import {
  DOCS_LOCALES,
  docsField,
  docsLabelPattern,
  docsScreen,
  docsText,
  expectDocsScreenshot,
  setDocsLocale,
} from "../src/docs-screenshots";
import { fillField } from "../src/forms";
import { DOCS_GOOGLE_TAG_ADMIN } from "../src/scenarios/docs-google-tag";
import { WEB_ADMIN_DOCS_GOOGLE_TAG_BASE_URL } from "../src/urls";

/**
 * The tenant console's Google tag form, as
 * `docs/<locale>/4-console/8-google-tag.md` shows it: the IDs and the serving
 * modes, the server container URL, the gateway path with the tag it is set up
 * for, the dialog that generates a new path, and the reader consent choices.
 *
 * It is photographed on the tenant of
 * `db/seeds/scenarios/600_docs_google_tag.sql`, which saves a Tag Manager
 * container in the gateway mode under a gateway path written as a literal, so
 * the path on screen is the same on every run. The other modes are chosen on
 * the form and never saved. The tenant names no privacy policy page, so
 * choosing to ask readers first shows the warning that the banner has none to
 * link to.
 */
test.use({ baseURL: WEB_ADMIN_DOCS_GOOGLE_TAG_BASE_URL });

const GOOGLE_TAG_PATH = "/integrations/google-tag";

const PAGE = "console/google-tag";

for (const locale of DOCS_LOCALES) {
  const t = (key: string): string => docsText(locale, key);

  const servingMode = (page: Page, mode: string) =>
    page.getByRole("radio", {
      exact: true,
      name: t(`admin.settings.google_tag.serving_modes.${mode}.label`),
    });

  test.describe(`web-admin Google tag documentation screenshots in ${locale}`, () => {
    test.beforeEach(async ({ consoleSessions, page }) => {
      await consoleSessions.signIn(
        page,
        DOCS_GOOGLE_TAG_ADMIN,
        WEB_ADMIN_DOCS_GOOGLE_TAG_BASE_URL
      );
      await setDocsLocale(page, WEB_ADMIN_DOCS_GOOGLE_TAG_BASE_URL, locale);
      await page.goto(GOOGLE_TAG_PATH);
    });

    test("the IDs and the serving modes", async ({ page }) => {
      await servingMode(page, "google").click();
      await expect(servingMode(page, "google")).toBeChecked();

      await expectDocsScreenshot(page, {
        locale,
        element: docsScreen(page),
        page: PAGE,
        subject: "form",
      });
    });

    test("the server container URL", async ({ page }) => {
      await servingMode(page, "server_container").click();

      const url = page.getByRole("textbox", {
        name: docsLabelPattern(
          locale,
          "admin.settings.google_tag.server_container_url"
        ),
      });

      await fillField(url, "https://sgtm.example.com");

      await expectDocsScreenshot(page, {
        locale,
        element: [docsField(servingMode(page, "google")), docsField(url)],
        page: PAGE,
        subject: "server-container",
      });
    });

    test("the gateway path and its tag ID", async ({ page }) => {
      await expect(servingMode(page, "gateway")).toBeChecked();

      // The gateway's fields are one block of the form, outside the fieldset
      // of the fields a save submits, so the row of its first label is all
      // of them.
      await expectDocsScreenshot(page, {
        locale,
        element: docsField(
          page.getByText(t("admin.settings.google_tag.gateway_path"), {
            exact: true,
          })
        ),
        page: PAGE,
        subject: "gateway",
      });
    });

    test("generating a new gateway path", async ({ page }) => {
      await page
        .getByRole("button", {
          name: t("admin.settings.google_tag.gateway_path_regenerate"),
        })
        .click();

      await expectDocsScreenshot(page, {
        locale,
        element: page.getByRole("alertdialog").or(page.getByRole("dialog")),
        page: PAGE,
        subject: "regenerate",
      });
    });

    test("the reader consent choices", async ({ page }) => {
      const askFirst = page.getByRole("radio", {
        exact: true,
        name: t("admin.settings.google_tag.consent_modes.opt_in.label"),
      });

      await askFirst.click();
      await expect(
        page.getByText(
          t("admin.settings.google_tag.consent_privacy_page_missing")
        )
      ).toBeVisible();

      await expectDocsScreenshot(page, {
        locale,
        element: docsField(askFirst),
        page: PAGE,
        subject: "consent",
      });
    });
  });
}
