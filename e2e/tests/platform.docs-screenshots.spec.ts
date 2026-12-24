import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

import type { ConsoleSessions } from "../src/console-sessions";
import { test } from "../src/console-sessions";
import {
  DOCS_LOCALES,
  docsField,
  docsScreenHeader,
  docsSection,
  docsText,
  docsTextPattern,
  expectDocsScreenshot,
  setDocsLocale,
} from "../src/docs-screenshots";
import { fillField } from "../src/forms";
import { reauthenticationDialog } from "../src/reauthentication";
import {
  DOCS_PLATFORM_AUDITOR,
  DOCS_PLATFORM_OPERATOR,
  DOCS_PLATFORM_TENANT,
} from "../src/scenarios/docs-platform";
import { SEED_PLATFORM_SUPER_ADMIN } from "../src/scenarios/platform-tenants";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

/**
 * The Platform Console as the pages under `docs/<locale>/3-operations/` show
 * it apart from its services: signing in, operators, an operator's own
 * account, the platform's defaults and policies, notifications, and the
 * audit log.
 *
 * The operators other than the seeded super admin, the notification, and the
 * audit log entries are written by `db/seeds/scenarios/470_docs_platform.sql`,
 * with fixed dates. A form is filled in where a passage explains what filling
 * it in shows, and is never saved.
 */
test.use({ baseURL: WEB_PLATFORM_BASE_URL });

/** Sign in as `credentials` and open `path` in `locale`. */
const openScreen = async (
  page: Page,
  consoleSessions: ConsoleSessions,
  locale: string,
  path: string,
  credentials: { email: string; password: string } = SEED_PLATFORM_SUPER_ADMIN
): Promise<void> => {
  await consoleSessions.signIn(page, credentials, WEB_PLATFORM_BASE_URL);
  await setDocsLocale(page, WEB_PLATFORM_BASE_URL, locale);
  await page.goto(path);
};

for (const locale of DOCS_LOCALES) {
  const t = (key: string): string => docsText(locale, key);

  test.describe(`web-platform documentation screenshots in ${locale}`, () => {
    test.describe("the Platform Console and publiractl", () => {
      test("the sign-in screen", async ({ page }) => {
        await setDocsLocale(page, WEB_PLATFORM_BASE_URL, locale);
        await page.goto("/login");

        await expect(
          page.getByRole("link", {
            name: t("platform.auth.login.forgot_password"),
          })
        ).toBeVisible();

        await expectDocsScreenshot(page, {
          locale,
          element: page.getByRole("main"),
          page: "operations/platform-console",
          subject: "sign-in",
        });
      });

      test("a change made from the command line in the audit log", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/audit-logs?tenant_id=${DOCS_PLATFORM_TENANT.publicId}&action=tenant_created`
        );

        await expect(page.locator("tbody tr")).toHaveCount(1);

        await expectDocsScreenshot(page, {
          locale,
          element: page.getByRole("table"),
          page: "operations/platform-console",
          subject: "audit-log-command-line",
        });
      });

      test("the operator list", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/operators");

        await expect(
          page.getByText(DOCS_PLATFORM_AUDITOR.name, { exact: true })
        ).toBeVisible();

        await expectDocsScreenshot(page, {
          locale,
          element: [docsScreenHeader(page), page.getByRole("table")],
          page: "operations/platform-console",
          subject: "operators",
        });
      });

      test("adding an operator", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/operators/new");

        await expectDocsScreenshot(page, {
          locale,
          element: [docsScreenHeader(page), page.locator("main form")],
          page: "operations/platform-console",
          subject: "add-operator",
        });
      });

      test("confirming it's you", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/operators/new");
        // The dialog is what the image shows, so it is left unanswered, and
        // the operator it stands in front of is never added.
        await page.removeLocatorHandler(reauthenticationDialog(page));

        const form = page.locator("main form");
        await fillField(
          form.locator('input[name="operator_name"]'),
          "New Operator"
        );
        await fillField(
          form.locator('input[name="operator_email"]'),
          "new-operator@example.com"
        );
        await form.getByRole("combobox").click();
        await page
          .getByRole("option", {
            exact: true,
            name: t("platform.common.roles.platform_auditor"),
          })
          .click();
        await form
          .getByRole("button", { exact: true, name: t("platform.common.add") })
          .click();

        const dialog = page.getByRole("dialog", {
          name: t("platform.reauthentication.title"),
        });

        await expect(dialog).toBeVisible();

        await expectDocsScreenshot(page, {
          locale,
          element: dialog,
          page: "operations/platform-console",
          subject: "confirm-its-you",
        });
      });

      test("an operator's page, for changing their role and suspending them", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/operators/${DOCS_PLATFORM_AUDITOR.publicId}`
        );

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            docsSection(page, t("platform.operators.info_title")),
          ],
          page: "operations/platform-console",
          subject: "operator",
        });
      });

      test("the account menu", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/");

        const button = page.getByRole("button", {
          name: docsTextPattern(locale, "platform.shell.account_menu"),
        });

        await button.click();

        const settings = page.getByRole("menuitem", {
          name: t("platform.shell.account_settings"),
        });

        await expect(settings).toBeVisible();

        await expectDocsScreenshot(page, {
          locale,
          element: [button, page.getByRole("menu")],
          page: "operations/platform-console",
          subject: "account-menu",
        });
      });

      test("changing an operator's own email address", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/account");

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("platform.settings.email_change_title")),
          page: "operations/platform-console",
          subject: "account-settings",
        });
      });

      test("changing an operator's own password", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/account");

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(
            page,
            t("platform.settings.password_change_title")
          ),
          page: "operations/platform-console",
          subject: "account-password",
        });
      });

      test("an operator's own two-step verification", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/account");

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("platform.settings.mfa.title")),
          page: "operations/platform-console",
          subject: "account-two-step-verification",
        });
      });
    });

    test.describe("platform defaults and policies", () => {
      test("where the settings are in the sidebar", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/general");

        const sidebar = page.getByRole("navigation").first();
        await expectDocsScreenshot(page, {
          locale,
          element: [
            sidebar.getByText(t("platform.nav.platform"), { exact: true }),
            sidebar.getByRole("link", {
              name: t("platform.nav.retention_label"),
            }),
          ],
          page: "operations/platform-policies",
          subject: "sidebar",
        });
      });

      test("General settings", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/general");

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsSection(page, t("platform.settings.default_locale_title")),
            docsSection(page, t("platform.settings.help_links_title")),
          ],
          page: "operations/platform-policies",
          subject: "general",
        });
      });

      test("requiring two-step verification of tenant administrators", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/policies/security");

        await expectDocsScreenshot(page, {
          locale,
          element: docsField(
            page.getByRole("checkbox", {
              name: t("platform.policy.security.mfa_required"),
            })
          ),
          page: "operations/platform-policies",
          subject: "mfa-required",
        });
      });

      test("requiring two-step verification of platform operators", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/policies/security");

        await expectDocsScreenshot(page, {
          locale,
          element: docsField(
            page.getByRole("checkbox", {
              name: t(
                "platform.policy.security.mfa_required_for_platform_operator"
              ),
            })
          ),
          page: "operations/platform-policies",
          subject: "operator-mfa-required",
        });
      });

      test("allowing tenants to issue coins", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/policies/security");

        await expectDocsScreenshot(page, {
          locale,
          element: docsField(
            page.getByRole("checkbox", {
              name: t("platform.policy.security.tenant_coins_allowed"),
            })
          ),
          page: "operations/platform-policies",
          subject: "tenant-coins",
        });
      });

      test("Rate limits", async ({ consoleSessions, page }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          "/policies/rate-limits"
        );

        await expectDocsScreenshot(page, {
          locale,
          // Down to the save bar, which stays at the foot of the window over
          // the rows below it, so the image shows the page as it opens.
          element: [
            docsScreenHeader(page),
            page.getByRole("button", {
              name: t("platform.policy.rate_limits.save"),
            }),
          ],
          page: "operations/platform-policies",
          subject: "rate-limits",
        });
      });

      test("the sign-in attempt limits on Rate limits", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          "/policies/rate-limits"
        );

        await expectDocsScreenshot(page, {
          locale,
          element: [
            page.getByRole("group", {
              exact: true,
              name: t(
                "platform.policy.rate_limits.limit.login_attempts_per_account"
              ),
            }),
            page.getByRole("group", {
              exact: true,
              name: t(
                "platform.policy.rate_limits.limit.login_attempts_per_source"
              ),
            }),
          ],
          page: "operations/platform-policies",
          subject: "sign-in-attempts",
        });
      });

      test("the anonymous read limits on Rate limits", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          "/policies/rate-limits"
        );

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(
            page,
            t("platform.policy.rate_limits.group.anonymous.title")
          ),
          page: "operations/platform-policies",
          subject: "anonymous-reads",
        });
      });

      test("the disposable email domain list", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/policies/security");

        await expectDocsScreenshot(page, {
          locale,
          element: docsField(
            page.getByRole("textbox", {
              name: t("platform.policy.security.disposable_email_domains_url"),
            })
          ),
          page: "operations/platform-policies",
          subject: "disposable-email-domains",
        });
      });

      test("Community limits", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/policies/community");

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("button", {
              name: t("platform.policy.community.save"),
            }),
          ],
          page: "operations/platform-policies",
          subject: "community",
        });
      });

      test("Retention defaults", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/policies/retention");

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("button", {
              name: t("platform.policy.retention.save"),
            }),
          ],
          page: "operations/platform-policies",
          subject: "retention",
        });
      });
    });

    test("an episode that could not be published, under Notifications", async ({
      consoleSessions,
      page,
    }) => {
      await openScreen(
        page,
        consoleSessions,
        locale,
        "/notifications",
        DOCS_PLATFORM_OPERATOR
      );

      await expect(
        page
          .getByRole("main")
          .getByText(t("platform.notifications.events.publish_failed_title"))
      ).toBeVisible();

      await expectDocsScreenshot(page, {
        locale,
        element: [docsScreenHeader(page), page.getByRole("table")],
        page: "operations/scheduled-jobs",
        subject: "notifications",
      });
    });

    test.describe("securing an install", () => {
      test("requiring two-step verification and saving the policy", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/policies/security");

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsField(
              page.getByRole("checkbox", {
                name: t("platform.policy.security.mfa_required"),
              })
            ),
            page.getByRole("button", {
              name: t("platform.policy.security.save"),
            }),
          ],
          page: "operations/security/two-step-verification",
          subject: "mfa-required",
        });
      });

      test("the audit log narrowed to one tenant", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/audit-logs?tenant_id=${DOCS_PLATFORM_TENANT.publicId}`
        );

        await expect(
          page.getByText(
            docsTextPattern(locale, "platform.audit.tenant_filter"),
            { exact: true }
          )
        ).toBeVisible();

        await expectDocsScreenshot(page, {
          locale,
          element: [docsScreenHeader(page), page.getByRole("table")],
          page: "operations/security/audit-logs",
          subject: "tenant-filter",
        });
      });
    });
  });
}
