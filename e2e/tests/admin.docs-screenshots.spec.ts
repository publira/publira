import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import type { ConsoleSessions } from "../src/console-sessions";
import { test } from "../src/console-sessions";
import { applyScenarioSql } from "../src/db";
import {
  DOCS_LOCALES,
  docsLabelPattern,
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
  ADMIN_MFA_SETTINGS_ADMIN,
  ADMIN_MFA_SETTINGS_SCENARIO,
} from "../src/scenarios/admin-mfa-settings";
import { ANNOUNCEMENT_BANNER_ADMIN } from "../src/scenarios/announcement-banner";
import { COMMENT_MODERATION_ADMIN } from "../src/scenarios/comment-moderation";
import { CONTACT_WORKFLOW_EDITOR } from "../src/scenarios/contact-workflow";
import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import { SEED_ADMIN } from "../src/scenarios/seed-users";
import { totpCode } from "../src/totp";
import {
  WEB_ADMIN_ANNOUNCEMENT_BANNER_BASE_URL,
  WEB_ADMIN_BASE_URL,
  WEB_ADMIN_COMMENT_MODERATION_BASE_URL,
  WEB_ADMIN_CONTACT_WORKFLOW_BASE_URL,
} from "../src/urls";

/**
 * The tenant console as the overview under `docs/<locale>/4-console/` and the
 * pages under `docs/<locale>/4-console/3-setup/` show it: signing in, the
 * sidebar, the tenant's settings, branding, pages, announcements, campaign
 * banners, members, mail, audit log, and a member's own account.
 *
 * Each test takes the region one passage explains and compares it with the
 * image beside that page, so a change to the console that alters a documented
 * screen fails here until the image is regenerated. The seed tenant holds
 * most of what these screens show; the announcement list is photographed on
 * the banner tenant, given three announcements by
 * `db/seeds/scenarios/430_docs_announcements.sql`, the invitation list is
 * given two by `440_docs_members.sql`, the campaign banner list a banner in
 * each standing by `560_docs_campaign_banners.sql`, and multi-factor authentication
 * is turned on for the account `370_admin_mfa_settings.sql` keeps for it. A
 * form is filled in where a passage explains what filling it in opens, and is
 * never saved.
 */
test.use({ baseURL: WEB_ADMIN_BASE_URL });

/** The seed tenant's page that the site's privacy policy is written on. */
const PAGE_ID = "018f1000-0001-7000-8000-000000000001";

/**
 * The moderation tenant's draft page, which `840_docs_pages.sql` adds so that
 * the dialog that deletes a page, offered only while the page is unpublished,
 * has a page to open on.
 */
const DRAFT_PAGE = {
  id: "018f1090-0840-7000-8000-000000000001",
  slug: "/about",
} as const;

/** Sign in as the seed tenant's admin and open `path` in `locale`. */
const openScreen = async (
  page: Page,
  consoleSessions: ConsoleSessions,
  locale: string,
  path: string
): Promise<void> => {
  await consoleSessions.signIn(page, SEED_ADMIN, WEB_ADMIN_BASE_URL);
  await setDocsLocale(page, WEB_ADMIN_BASE_URL, locale);
  await page.goto(path);
};

/** The same on the moderation tenant's console, which holds the draft page. */
const openModerationTenant = async (
  page: Page,
  consoleSessions: ConsoleSessions,
  locale: string,
  path: string
): Promise<void> => {
  await consoleSessions.signIn(
    page,
    COMMENT_MODERATION_ADMIN,
    WEB_ADMIN_COMMENT_MODERATION_BASE_URL
  );
  await setDocsLocale(page, WEB_ADMIN_COMMENT_MODERATION_BASE_URL, locale);
  await page.goto(`${WEB_ADMIN_COMMENT_MODERATION_BASE_URL}${path}`);
};

/** The same on the banner tenant's console, which holds the announcements. */
const openBannerTenant = async (
  page: Page,
  consoleSessions: ConsoleSessions,
  locale: string,
  path: string
): Promise<void> => {
  await consoleSessions.signIn(
    page,
    ANNOUNCEMENT_BANNER_ADMIN,
    WEB_ADMIN_ANNOUNCEMENT_BANNER_BASE_URL
  );
  await setDocsLocale(page, WEB_ADMIN_ANNOUNCEMENT_BANNER_BASE_URL, locale);
  await page.goto(`${WEB_ADMIN_ANNOUNCEMENT_BANNER_BASE_URL}${path}`);
};

for (const locale of DOCS_LOCALES) {
  const t = (key: string): string => docsText(locale, key);

  test.describe(`web-admin documentation screenshots in ${locale}`, () => {
    test("the sign-in screen, for Signing in on the console's overview", async ({
      page,
    }) => {
      await setDocsLocale(page, WEB_ADMIN_BASE_URL, locale);
      await page.goto("/login");

      await expect(
        page.getByRole("heading", { level: 1, name: SEED_TENANT.name })
      ).toBeVisible();
      // Offered only once the page has hydrated.
      await expect(
        page.getByRole("button", { name: t("admin.auth.login.passkey_submit") })
      ).toBeVisible();

      await expectDocsScreenshot(page, {
        locale,
        element: page.getByRole("main"),
        page: "console",
        subject: "sign-in",
      });
    });

    test("a Tenant admin's sidebar, for Roles on the console's overview", async ({
      consoleSessions,
      page,
    }) => {
      // Tall enough for the whole sidebar, which scrolls inside itself at the
      // project's height.
      await page.setViewportSize({ height: 1400, width: 1280 });
      await openScreen(page, consoleSessions, locale, "/");

      const sidebar = page.getByRole("navigation").first();
      await expectDocsScreenshot(page, {
        locale,
        element: [
          sidebar.getByRole("link").first(),
          sidebar.getByRole("link").last(),
        ],
        page: "console",
        subject: "sidebar",
      });
    });

    test("the sidebar groups the setup pages are in", async ({
      consoleSessions,
      page,
    }) => {
      await page.setViewportSize({ height: 1400, width: 1280 });
      await openScreen(page, consoleSessions, locale, "/");

      const sidebar = page.getByRole("navigation").first();
      await expectDocsScreenshot(page, {
        locale,
        element: [
          sidebar.getByText(t("admin.nav.site"), { exact: true }),
          sidebar.getByRole("link").last(),
        ],
        page: "console/setup",
        subject: "sidebar",
      });
    });

    test.describe("settings", () => {
      test("the General tab", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/settings");

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            docsSection(page, t("admin.settings.site.title")),
          ],
          page: "console/setup/settings",
          subject: "public-site-display",
        });
      });

      test("a card as an Editor sees it", async ({ consoleSessions, page }) => {
        // The help desk tenant has an Editor, and the seed tenant none.
        await consoleSessions.signIn(
          page,
          CONTACT_WORKFLOW_EDITOR,
          WEB_ADMIN_CONTACT_WORKFLOW_BASE_URL
        );
        await setDocsLocale(page, WEB_ADMIN_CONTACT_WORKFLOW_BASE_URL, locale);
        await page.goto(`${WEB_ADMIN_CONTACT_WORKFLOW_BASE_URL}/settings`);

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("admin.settings.site.title")),
          page: "console/setup/settings",
          subject: "read-only",
        });
      });

      for (const [subject, title] of [
        ["time-zone", "admin.settings.timezone.title"],
        ["languages", "admin.settings.locales.title"],
        ["reader-comments", "admin.settings.comments.title"],
        ["episode-page-delivery", "admin.settings.episode_images.title"],
        ["author-pages", "admin.settings.creator_pages.title"],
        ["age-verification", "admin.settings.age_verification.title"],
        ["terms-and-privacy-policy", "admin.settings.legal_pages.title"],
        ["reader-sign-up", "admin.settings.sign_up.title"],
        ["refused-email-addresses", "admin.settings.email_rejection.title"],
        ["crawler-exclusions", "admin.settings.crawlers.title"],
        [
          "search-engine-verification",
          "admin.settings.site_verification.title",
        ],
        ["tax-and-invoices", "admin.settings.tax.title"],
      ] as const) {
        test(`the ${subject} card`, async ({ consoleSessions, page }) => {
          await openScreen(page, consoleSessions, locale, "/settings");

          await expectDocsScreenshot(page, {
            element: docsSection(page, t(title)),
            page: "console/setup/settings",
            locale,
            subject,
          });
        });
      }

      for (const [subject, title] of [
        ["community-limits", "admin.settings.policy.community.title"],
        ["retention-periods", "admin.settings.policy.retention.title"],
      ] as const) {
        test(`the ${subject} form on Limits and retention`, async ({
          consoleSessions,
          page,
        }) => {
          await openScreen(page, consoleSessions, locale, "/settings/policy");

          await expectDocsScreenshot(page, {
            element: docsSection(page, t(title)),
            page: "console/setup/settings",
            locale,
            subject,
          });
        });
      }

      for (const [subject, title] of [
        ["reader-icon-policy", "admin.settings.reader_icons.policy.title"],
        ["reader-icon-presets", "admin.settings.reader_icons.presets.title"],
      ] as const) {
        test(`the ${subject} card on Reader icons`, async ({
          consoleSessions,
          page,
        }) => {
          await openScreen(
            page,
            consoleSessions,
            locale,
            "/settings/reader-icons"
          );

          await expectDocsScreenshot(page, {
            element: docsSection(page, t(title)),
            page: "console/setup/settings",
            locale,
            subject,
          });
        });
      }
    });

    test.describe("branding", () => {
      test("the logo and the icon", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/branding");

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsSection(page, t("admin.settings.logo.title")),
            docsSection(page, t("admin.settings.icon.title")),
          ],
          page: "console/setup/branding",
          subject: "logo-and-icon",
        });
      });

      for (const [subject, title] of [
        ["colors", "admin.settings.theme.groups.brand.title"],
        ["typefaces", "admin.settings.theme.typefaces.title"],
      ] as const) {
        test(`the theme's ${subject}`, async ({ consoleSessions, page }) => {
          await openScreen(page, consoleSessions, locale, "/branding");

          await expectDocsScreenshot(page, {
            element: docsSection(page, t(title)),
            page: "console/setup/branding",
            locale,
            subject,
          });
        });
      }

      test("the theme's preview", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/branding");
        await page
          .getByRole("tab", { name: t("admin.settings.theme.tabs.preview") })
          .click();

        await expectDocsScreenshot(page, {
          locale,
          element: page.getByRole("tabpanel"),
          page: "console/setup/branding",
          subject: "preview",
        });
      });

      test("the theme's dark palette", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/branding");
        await page
          .getByRole("tab", { name: t("admin.settings.theme.tabs.dark") })
          .click();

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("admin.settings.theme.dark.title")),
          page: "console/setup/branding",
          subject: "dark-palette",
        });
      });

      test("the brand marks", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/branding");

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("admin.settings.brand_marks.title")),
          page: "console/setup/branding",
          subject: "brand-marks",
        });
      });

      test("the guidelines a brand mark is uploaded under", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/branding");
        await docsSection(page, t("admin.settings.brand_marks.title"))
          .getByRole("button", { name: t("admin.settings.brand_marks.upload") })
          .first()
          .click();

        await expectDocsScreenshot(page, {
          locale,
          element: page.getByRole("dialog"),
          page: "console/setup/branding",
          subject: "brand-marks-consent",
        });
      });
    });

    test.describe("pages", () => {
      test("the page list", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/pages");

        await expectDocsScreenshot(page, {
          locale,
          element: [docsScreenHeader(page), page.getByRole("row").last()],
          page: "console/setup/pages",
          subject: "list",
        });
      });

      test("the form that creates a page", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/pages/new");

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("button", { name: t("admin.pages.form.create") }),
          ],
          page: "console/setup/pages",
          subject: "create-form",
        });
      });

      test("a page's edit screen, with its languages", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, `/pages/${PAGE_ID}`);

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("button", { name: t("admin.pages.workspace.save") }),
          ],
          page: "console/setup/pages",
          subject: "editor",
        });
      });

      test("a page's versions", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, `/pages/${PAGE_ID}`);

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("admin.pages.workspace.versions_title")),
          page: "console/setup/pages",
          subject: "versions",
        });
      });

      // The dialog is left with the slug typed and never submitted, so the
      // draft page stays.
      test("the dialog that deletes a page, with its slug typed", async ({
        consoleSessions,
        page,
      }) => {
        await openModerationTenant(
          page,
          consoleSessions,
          locale,
          `/pages/${DRAFT_PAGE.id}`
        );
        await page
          .getByRole("button", { name: t("admin.pages.delete.action") })
          .click();

        const dialog = page.getByRole("dialog");

        await fillField(dialog.getByRole("textbox"), DRAFT_PAGE.slug);
        await expect(
          dialog.getByRole("button", {
            name: t("admin.pages.delete.confirm_action"),
          })
        ).toBeEnabled();

        await expectDocsScreenshot(page, {
          locale,
          element: dialog,
          page: "console/setup/pages",
          subject: "delete",
        });
      });
    });

    test.describe("announcements", () => {
      test("the announcement list, with its Banner column", async ({
        consoleSessions,
        page,
      }) => {
        await openBannerTenant(page, consoleSessions, locale, "/announcements");

        await expectDocsScreenshot(page, {
          locale,
          element: [docsScreenHeader(page), page.getByRole("row").last()],
          page: "console/setup/announcements",
          subject: "list",
        });
      });

      test("the form that creates an announcement", async ({
        consoleSessions,
        page,
      }) => {
        await openBannerTenant(
          page,
          consoleSessions,
          locale,
          "/announcements/new"
        );

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("button", {
              name: t("admin.announcements.form.submit"),
            }),
          ],
          page: "console/setup/announcements",
          subject: "create-form",
        });
      });
    });

    test.describe("campaign banners", () => {
      test("the banner list, with a row in each standing", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/campaign-banners");

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("main").getByRole("listitem").last(),
          ],
          page: "console/setup/campaign-banners",
          subject: "list",
        });
      });

      test("the form that creates a banner", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          "/campaign-banners/new"
        );

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("button", {
              name: t("admin.campaign_banners.form.create"),
            }),
          ],
          page: "console/setup/campaign-banners",
          subject: "create-form",
        });
      });
    });

    test.describe("members", () => {
      for (const [subject, title] of [
        ["invite", "admin.members.invite_title"],
        ["list", "admin.members.list_title"],
        ["invitations", "admin.members.invitations_title"],
      ] as const) {
        test(`the ${subject} section`, async ({ consoleSessions, page }) => {
          await openScreen(page, consoleSessions, locale, "/members");

          await expectDocsScreenshot(page, {
            element: docsSection(page, t(title)),
            page: "console/setup/members",
            locale,
            subject,
          });
        });
      }
    });

    test.describe("email", () => {
      test("the tenant's own SMTP server, turned on", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/integrations/email");
        await page
          .getByRole("checkbox", {
            name: t("admin.settings.email.override"),
          })
          .check();

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("admin.settings.email.title")),
          page: "console/setup/email",
          subject: "outgoing",
        });
      });

      test("the connection test", async ({ consoleSessions, page }) => {
        // Tall enough for the dialog and the form behind it.
        await page.setViewportSize({ height: 1400, width: 1280 });
        await openScreen(page, consoleSessions, locale, "/integrations/email");
        await page
          .getByRole("checkbox", {
            name: t("admin.settings.email.override"),
          })
          .check();
        await page
          .getByRole("button", { name: t("admin.settings.email.test") })
          .click();

        await expectDocsScreenshot(page, {
          locale,
          element: page.getByRole("dialog"),
          page: "console/setup/email",
          subject: "test-connection",
        });
      });

      test("bounce and complaint reports, turned on", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/integrations/email");

        const events = docsSection(page, t("admin.settings.mail_events.title"));

        await events
          .getByRole("checkbox", {
            name: t("admin.settings.mail_events.enabled"),
          })
          .check();

        await expectDocsScreenshot(page, {
          locale,
          element: events,
          page: "console/setup/email",
          subject: "bounces",
        });
      });

      test("receiving replies, turned on", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/integrations/email");

        const inbound = docsSection(
          page,
          t("admin.settings.inbound_email.title")
        );

        await inbound
          .getByRole("checkbox", {
            name: t("admin.settings.inbound_email.enabled"),
          })
          .check();

        await expectDocsScreenshot(page, {
          locale,
          element: inbound,
          page: "console/setup/email",
          subject: "inbound",
        });
      });
    });

    test("the audit log, with its filters", async ({
      consoleSessions,
      page,
    }) => {
      // The seeded entries alone: the spec that turns on multi-factor
      // authentication adds entries of its own, dated today.
      await openScreen(
        page,
        consoleSessions,
        locale,
        "/audit-logs?from=2026-04-01&to=2026-04-30"
      );

      await expectDocsScreenshot(page, {
        locale,
        element: [docsScreenHeader(page), page.getByRole("row").nth(5)],
        page: "console/setup/audit-log",
        subject: "list",
      });
    });

    test.describe("your account", () => {
      test("the account menu", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/");

        const trigger = page.getByRole("button", {
          name: docsTextPattern(locale, "admin.shell.account_menu"),
        });

        await trigger.click();

        await expectDocsScreenshot(page, {
          locale,
          element: [trigger, page.getByRole("menu")],
          page: "console/setup/your-account",
          subject: "menu",
        });
      });

      test("changing your email address", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/settings/account");

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("admin.settings.email_change.title")),
          page: "console/setup/your-account",
          subject: "email-address",
        });
      });

      test("changing your password", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/settings/account");

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("admin.settings.password_change.title")),
          page: "console/setup/your-account",
          subject: "password",
        });
      });

      test("confirming it's you", async ({ consoleSessions, page }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          "/integrations/api-keys-and-webhooks"
        );
        // The dialog is what the image shows, so it is left unanswered, and
        // the key it stands in front of is never created.
        await page.removeLocatorHandler(reauthenticationDialog(page));

        const keys = docsSection(page, t("admin.settings.api_keys.title"));
        await fillField(
          keys.getByLabel(
            docsLabelPattern(locale, "admin.settings.api_keys.name")
          ),
          "Data warehouse"
        );
        await keys
          .getByRole("checkbox", {
            exact: true,
            name: t("admin.settings.api_keys.scopes.catalog_label"),
          })
          .check();
        await keys
          .getByRole("button", { name: t("admin.settings.api_keys.create") })
          .click();

        const dialog = page.getByRole("dialog", {
          name: t("admin.reauthentication.title"),
        });

        await expect(dialog).toBeVisible();

        await expectDocsScreenshot(page, {
          locale,
          element: dialog,
          page: "console/setup/your-account",
          subject: "confirm-its-you",
        });
      });
    });
  });
}

/**
 * Turning multi-factor authentication on enrolls the account
 * `370_admin_mfa_settings.sql` keeps for it, the same account in every locale,
 * so every locale's copy of the test runs in order on one worker rather than
 * beside the others.
 */
test.describe("web-admin multi-factor authentication documentation screenshots", () => {
  test.describe.configure({ mode: "default" });

  for (const locale of DOCS_LOCALES) {
    const t = (key: string): string => docsText(locale, key);

    test(`turning multi-factor authentication on, and signing in with it, in ${locale}`, async ({
      page,
    }) => {
      // Every attempt starts with multi-factor authentication off: one that got
      // as far as turning it on leaves the account stopping at the code,
      // and its retry would never reach the settings. Applying the file
      // again changes nothing another shot shows, only this account's
      // enrollment.
      applyScenarioSql(ADMIN_MFA_SETTINGS_SCENARIO);
      await signInAsAdmin(page, ADMIN_MFA_SETTINGS_ADMIN, "/settings/account");
      await setDocsLocale(page, WEB_ADMIN_BASE_URL, locale);
      await page.goto("/settings/account");
      const card = docsSection(page, t("admin.settings.mfa.title"));

      await expectDocsScreenshot(page, {
        locale,
        element: card,
        page: "console/setup/your-account",
        subject: "multi-factor",
      });

      await card
        .getByRole("button", {
          exact: true,
          name: t("admin.settings.mfa.enable_submit"),
        })
        .click();

      const qrCode = page.getByRole("img", {
        name: t("admin.auth.mfa.enroll_qr_label"),
      });

      const setupKey = page.getByText(/^[A-Z2-7]{16,}$/u);
      await expect(setupKey).toBeVisible();
      const setupKeyText = await setupKey.textContent();
      const secret = setupKeyText?.trim() ?? "";

      // The QR code and the key are drawn for this setup alone, so they are
      // covered over: no other run shows the same ones.
      await expectDocsScreenshot(page, {
        locale,
        element: card,
        mask: [qrCode, setupKey],
        page: "console/setup/your-account",
        subject: "multi-factor-setup",
      });

      await fillField(
        page.getByLabel(t("admin.auth.mfa.code_label")),
        totpCode(secret)
      );
      await page
        .getByRole("button", {
          name: t("admin.auth.mfa.enroll_confirm_submit"),
        })
        .click();
      const recoveryCodes = page.getByRole("listitem").getByRole("code");
      await expect(recoveryCodes).toHaveCount(10);
      // The codes arrive with the submission's answer, ahead of the
      // refreshed card that swaps the setup form for the two forms of a
      // factor that is on, which is the card the image shows.
      await expect(
        card.getByRole("button", {
          exact: true,
          name: t("admin.settings.mfa.disable_submit"),
        })
      ).toBeVisible();

      await expectDocsScreenshot(page, {
        locale,
        element: card,
        // The list is covered whole rather than code by code: a glyph of a
        // code can reach past its own box, and the codes differ every run.
        mask: [page.getByRole("list").filter({ has: recoveryCodes })],
        page: "console/setup/your-account",
        subject: "recovery-codes",
      });

      // Signed out, signing in again stops at the code. The sign-in helpers
      // find the form by its English copy, so the language waits until then.
      await page.context().clearCookies();
      await signInAsAdmin(page, ADMIN_MFA_SETTINGS_ADMIN, "/");
      await expect(page).toHaveURL(/\/mfa/u);
      await setDocsLocale(page, WEB_ADMIN_BASE_URL, locale);
      await page.reload();

      await expectDocsScreenshot(page, {
        locale,
        element: page.getByRole("main"),
        page: "console",
        subject: "multi-factor-code",
      });
    });
  }
});
