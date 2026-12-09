import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

import type { ConsoleSessions } from "../src/console-sessions";
import { test } from "../src/console-sessions";
import {
  DOCS_LOCALES,
  docsLabelPattern,
  docsScreen,
  docsScreenHeader,
  docsSection,
  docsText,
  expectDocsScreenshot,
  setDocsLocale,
} from "../src/docs-screenshots";
import { fillField } from "../src/forms";
import {
  DOCS_PLATFORM_READER,
  DOCS_PLATFORM_SUSPENDED_READER,
  DOCS_PLATFORM_SUSPENDED_TENANT,
  DOCS_PLATFORM_TENANT,
} from "../src/scenarios/docs-platform";
import { SEED_PLATFORM_SUPER_ADMIN } from "../src/scenarios/platform-tenants";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

/**
 * The Platform Console's tenants, their staff, and their readers, as
 * `docs/<locale>/3-operations/` shows them on the pages about tenants, a
 * tenant's staff, and users.
 *
 * The tenants, staff, readers, and invitations photographed here are written
 * by `db/seeds/scenarios/470_docs_platform.sql`, with fixed dates, on two
 * tenants of their own: the tenant console's screenshots photograph the seed
 * tenant's readers and staff. Nothing is saved: the dialog that deletes a
 * tenant is photographed with the tenant's name typed and left unconfirmed.
 */
test.use({ baseURL: WEB_PLATFORM_BASE_URL });

/** Sign in as the seeded super admin and open `path` in `locale`. */
const openScreen = async (
  page: Page,
  consoleSessions: ConsoleSessions,
  locale: string,
  path: string
): Promise<void> => {
  await consoleSessions.signIn(
    page,
    SEED_PLATFORM_SUPER_ADMIN,
    WEB_PLATFORM_BASE_URL
  );
  await setDocsLocale(page, WEB_PLATFORM_BASE_URL, locale);
  await page.goto(path);
};

const TENANT_PATH = `/tenants/${DOCS_PLATFORM_TENANT.publicId}`;
const MEMBERS_PATH = `${TENANT_PATH}/members`;

for (const locale of DOCS_LOCALES) {
  const t = (key: string): string => docsText(locale, key);

  test.describe(`web-platform tenant documentation screenshots in ${locale}`, () => {
    test.describe("tenants", () => {
      test("the create form", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/tenants/new");

        await expectDocsScreenshot(page, {
          locale,
          element: [docsScreenHeader(page), page.locator("main form")],
          page: "operations/tenants",
          subject: "create-tenant",
        });
      });

      test("a tenant's profile and domain settings", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, TENANT_PATH);

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsSection(page, t("platform.tenants.basic_title")),
            docsSection(page, t("platform.tenants.domain_settings_title")),
          ],
          page: "operations/tenants",
          subject: "profile-domain",
        });
      });

      test("Suspend at the top of a tenant's page", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, TENANT_PATH);

        await expectDocsScreenshot(page, {
          locale,
          element: docsScreenHeader(page),
          page: "operations/tenants",
          subject: "suspend",
        });
      });

      test("a suspended tenant", async ({ consoleSessions, page }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/tenants/${DOCS_PLATFORM_SUSPENDED_TENANT.publicId}`
        );

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            docsSection(page, t("platform.tenants.basic_title")),
          ],
          page: "operations/tenants",
          subject: "suspended",
        });
      });

      test("the dialog that deletes a suspended tenant, with its name typed", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/tenants/${DOCS_PLATFORM_SUSPENDED_TENANT.publicId}`
        );
        await page
          .getByRole("button", {
            exact: true,
            name: t("platform.tenants.delete"),
          })
          .click();

        const dialog = page.getByRole("dialog");
        await fillField(
          dialog.getByRole("textbox", {
            name: docsLabelPattern(
              locale,
              "platform.tenants.delete_name_label"
            ),
          }),
          DOCS_PLATFORM_SUSPENDED_TENANT.name
        );
        await expect(
          dialog.getByRole("button", {
            exact: true,
            name: t("platform.tenants.delete_action"),
          })
        ).toBeEnabled();

        await expectDocsScreenshot(page, {
          locale,
          element: dialog,
          page: "operations/tenants",
          subject: "delete",
        });
      });

      test("the dashboard's tenant counts", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/");

        await expectDocsScreenshot(page, {
          locale,
          element: page.locator("main dl").filter({
            has: page.getByText(t("platform.dashboard.stats.suspended_label")),
          }),
          page: "operations/tenants",
          subject: "dashboard-counts",
        });
      });
    });

    test.describe("a tenant's staff", () => {
      test("inviting a tenant admin", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, MEMBERS_PATH);

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            docsSection(page, t("platform.tenants.invite_admin_title")),
          ],
          page: "operations/tenant-staff",
          subject: "invite-admin",
        });
      });

      test("the invitations, with the role each one grants", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, MEMBERS_PATH);

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("platform.tenants.invitations_title")),
          page: "operations/tenant-staff",
          subject: "invitations",
        });
      });

      test("adding an existing user", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, MEMBERS_PATH);

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("platform.tenants.add_member")),
          page: "operations/tenant-staff",
          subject: "add-member",
        });
      });

      test("the members, with Change role and Remove", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, MEMBERS_PATH);

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("platform.tenants.members_list_title")),
          page: "operations/tenant-staff",
          subject: "members",
        });
      });
    });

    test.describe("users", () => {
      test("the user list narrowed to one email address", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/users?email=${encodeURIComponent(DOCS_PLATFORM_READER.email)}`
        );

        // One row per tenant: the second account was signed up with a +tag,
        // which the search does not tell apart from the bare address.
        const rows = page.locator("main table tbody tr");
        await expect(rows).toHaveCount(2);
        await expect(
          rows.getByRole("link", {
            exact: true,
            name: DOCS_PLATFORM_TENANT.name,
          })
        ).toBeVisible();
        await expect(
          rows.getByRole("link", {
            exact: true,
            name: DOCS_PLATFORM_SUSPENDED_TENANT.name,
          })
        ).toBeVisible();

        await expectDocsScreenshot(page, {
          locale,
          element: docsScreen(page),
          page: "operations/users",
          subject: "list",
        });
      });

      test("a reader's page", async ({ consoleSessions, page }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/users/${DOCS_PLATFORM_READER.publicId}`
        );

        await expectDocsScreenshot(page, {
          locale,
          element: docsScreen(page),
          page: "operations/users",
          subject: "details",
        });
      });

      test("a suspended reader's page", async ({ consoleSessions, page }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/users/${DOCS_PLATFORM_SUSPENDED_READER.publicId}`
        );

        await expectDocsScreenshot(page, {
          locale,
          element: docsScreenHeader(page),
          page: "operations/users",
          subject: "suspended",
        });
      });
    });
  });
}
