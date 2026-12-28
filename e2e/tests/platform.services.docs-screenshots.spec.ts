import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

import type { ConsoleSessions } from "../src/console-sessions";
import { test } from "../src/console-sessions";
import {
  querySql,
  quoteSqlLiteral,
  restorePlatformSettingsRow,
  runSql,
  snapshotPlatformSettingsRow,
} from "../src/db";
import {
  DOCS_LOCALES,
  docsField,
  docsLabelPattern,
  docsScreenHeader,
  docsSection,
  docsText,
  docsTextPattern,
  expectDocsScreenshot,
  setDocsLocale,
} from "../src/docs-screenshots";
import { fillField } from "../src/forms";
import { SAVED_SMTP_PASSWORD } from "../src/known-secrets";
import {
  platformEmailSettingsTag,
  platformSearchSettingsTag,
  platformStorageSettingsTag,
  revalidatePlatformTags,
} from "../src/revalidate";
import { SEED_PLATFORM_SUPER_ADMIN } from "../src/scenarios/platform-tenants";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

/**
 * The services the Platform Console configures, as
 * `docs/<locale>/3-operations/` shows them on the pages about object storage,
 * email, search, Web Push, and securing an install.
 *
 * Three states these pages explain are not the stack's own: an access key and
 * an SMTP password that are saved, and a search engine whose index failed to
 * build. The key a test saves is the one the stack already signs with, so the
 * images keep loading meanwhile. Each of the three is on a screen of its own,
 * and every test of that screen, in every locale, is in one group that runs in
 * order on one worker, so no other shot photographs the screen while a test
 * has changed it.
 */
test.use({ baseURL: WEB_PLATFORM_BASE_URL });

const ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID?.trim() || "publira";

const SECRET_ACCESS_KEY =
  process.env.AWS_SECRET_ACCESS_KEY?.trim() || "publirapass";

/**
 * Where the search build is pointed when it has to fail: a port nothing on
 * the stack listens on, so the worker's every attempt fails the same way.
 */
const UNREACHABLE_ENGINE_URL = "http://127.0.0.1:9";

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

test.describe("web-platform object storage documentation screenshots", () => {
  test.describe.configure({ mode: "default" });

  for (const locale of DOCS_LOCALES) {
    const t = (key: string): string => docsText(locale, key);

    /** The two kinds of credential on the storage screen, and what each holds. */
    const credentials = (page: Page) =>
      page.getByRole("group", {
        name: t("platform.storage.credentials.legend"),
      });

    test.describe(`in ${locale}`, () => {
      test("the bucket's settings", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/services/storage");

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsField(
              page.getByRole("textbox", {
                name: docsLabelPattern(locale, "platform.storage.form.bucket"),
              })
            ),
            docsField(
              page.getByRole("checkbox", {
                name: t("platform.storage.form.force_path_style"),
              })
            ),
          ],
          page: "operations/object-storage",
          subject: "bucket",
        });
      });

      test("the two kinds of credential", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/services/storage");

        await expectDocsScreenshot(page, {
          locale,
          element: credentials(page),
          page: "operations/object-storage",
          subject: "credentials",
        });
      });

      test("a Cloud Storage bucket", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/services/storage");

        await page.getByRole("radio", { name: "Google Cloud Storage" }).check();
        await page
          .getByRole("radio", {
            name: t("platform.storage.credentials.service_account_key"),
          })
          .check();

        await expectDocsScreenshot(page, {
          locale,
          element: [
            page.getByRole("group", {
              name: t("platform.storage.form.backend_legend"),
            }),
            credentials(page),
          ],
          page: "operations/object-storage",
          subject: "cloud-storage",
        });
      });

      test("a connection test that fails", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/services/storage");

        await fillField(
          page.getByRole("textbox", {
            name: docsLabelPattern(locale, "platform.storage.form.bucket"),
          }),
          "publira-missing"
        );
        await page
          .getByRole("button", { name: t("platform.storage.test.submit") })
          .click();
        const failed = page.getByText(t("platform.storage.test.failed_checks"));
        await expect(failed).toBeVisible();

        await expectDocsScreenshot(page, {
          locale,
          // The innermost box that holds both the test's title and its steps.
          element: page
            .getByRole("main")
            .locator("div")
            .filter({
              has: page.getByText(t("platform.storage.test.title"), {
                exact: true,
              }),
            })
            .filter({
              has: page.getByRole("list", {
                name: t("platform.storage.test.steps"),
              }),
            })
            .last(),
          page: "operations/object-storage",
          subject: "connection-test",
        });
      });

      test("a saved access key", async ({ consoleSessions, page }) => {
        const saved = snapshotPlatformSettingsRow("platform_storage_config");

        try {
          await openScreen(page, consoleSessions, locale, "/services/storage");
          await page
            .getByRole("radio", {
              name: t("platform.storage.credentials.access_key"),
            })
            .check();
          await fillField(
            page.getByRole("textbox", {
              name: docsLabelPattern(
                locale,
                "platform.storage.credentials.access_key_id"
              ),
            }),
            ACCESS_KEY_ID
          );
          await fillField(
            page.getByLabel(
              docsLabelPattern(
                locale,
                "platform.storage.credentials.secret_access_key"
              )
            ),
            SECRET_ACCESS_KEY
          );
          await page
            .getByRole("button", { name: t("platform.storage.save") })
            .click();
          await expect(
            page.getByText(t("platform.storage.saved"))
          ).toBeVisible();

          await page.reload();
          await expect(
            page.getByText(t("platform.storage.credentials.secret_stored"))
          ).toBeVisible();

          await expectDocsScreenshot(page, {
            locale,
            element: [
              credentials(page),
              page.getByRole("button", { name: t("platform.storage.save") }),
            ],
            page: "operations/object-storage",
            subject: "saved-access-key",
          });
          await expectDocsScreenshot(page, {
            locale,
            element: credentials(page),
            page: "operations/security/rotating-secrets",
            subject: "replace-access-key",
          });
        } finally {
          restorePlatformSettingsRow("platform_storage_config", saved);
          await revalidatePlatformTags([platformStorageSettingsTag]);
        }
      });
    });
  }
});

test.describe("web-platform email documentation screenshots", () => {
  test.describe.configure({ mode: "default" });

  for (const locale of DOCS_LOCALES) {
    const t = (key: string): string => docsText(locale, key);

    test.describe(`in ${locale}`, () => {
      test("the platform's SMTP account", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/services/email");

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("platform.settings.smtp_card_title")),
          page: "operations/email",
          subject: "smtp-settings",
        });
      });

      test("the SMTP connection test", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/services/email");

        await page
          .getByRole("button", { name: t("platform.settings.smtp_test") })
          .click();
        const dialog = page.getByRole("dialog");
        await expect(
          dialog.getByText(t("platform.settings.smtp_test_title"))
        ).toBeVisible();

        await expectDocsScreenshot(page, {
          locale,
          element: dialog,
          page: "operations/email",
          subject: "connection-test",
        });
      });

      test("the bounce and complaint reports", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/services/email");

        const reports = docsSection(
          page,
          t("platform.settings.mail_events.title")
        );

        await reports.getByRole("combobox").click();
        await page
          .getByRole("option", { exact: true, name: "Amazon SES" })
          .click();
        await expect(
          reports.getByLabel(
            docsLabelPattern(
              locale,
              "platform.settings.mail_events.fields.ses.topic_arn"
            )
          )
        ).toBeVisible();

        await expectDocsScreenshot(page, {
          locale,
          element: reports,
          page: "operations/email",
          subject: "bounce-reports",
        });
      });

      test("a saved password", async ({ consoleSessions, page }) => {
        const saved = snapshotPlatformSettingsRow("platform_smtp_config");

        try {
          await openScreen(page, consoleSessions, locale, "/services/email");
          await fillField(
            page.getByRole("textbox", {
              name: t("platform.settings.username"),
            }),
            "mailer"
          );
          await fillField(
            page.getByLabel(t("platform.settings.password"), { exact: true }),
            SAVED_SMTP_PASSWORD
          );
          // The stack's Mailpit is saved without encryption, which a
          // username is refused beside.
          await page
            .getByRole("combobox", {
              name: docsLabelPattern(
                locale,
                "platform.settings.smtp_encryption"
              ),
            })
            .click();
          await page
            .getByRole("option", { exact: true, name: "STARTTLS" })
            .click();
          await docsSection(page, t("platform.settings.smtp_card_title"))
            .getByRole("button", {
              exact: true,
              name: t("platform.common.save"),
            })
            .click();
          await expect(
            page.getByText(t("platform.settings.smtp_saved"))
          ).toBeVisible();

          await page.reload();

          const change = page.getByRole("button", {
            name: t("platform.settings.password_change"),
          });

          await expect(change).toBeVisible();

          await expectDocsScreenshot(page, {
            locale,
            element: [
              docsField(
                page.getByRole("textbox", {
                  name: t("platform.settings.username"),
                })
              ),
              docsField(change),
            ],
            page: "operations/email",
            subject: "saved-password",
          });
          await expectDocsScreenshot(page, {
            locale,
            element: docsField(change),
            page: "operations/security/rotating-secrets",
            subject: "smtp-password",
          });
        } finally {
          restorePlatformSettingsRow("platform_smtp_config", saved);
          await revalidatePlatformTags([platformEmailSettingsTag]);
        }
      });
    });
  }
});

test.describe("web-platform search documentation screenshots", () => {
  test.describe.configure({ mode: "default" });

  for (const locale of DOCS_LOCALES) {
    const t = (key: string): string => docsText(locale, key);

    test.describe(`in ${locale}`, () => {
      test("moving to OpenSearch", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/services/search");

        await page.getByRole("radio", { name: /^OpenSearch/u }).check();
        await expect(
          page.getByRole("textbox", {
            name: docsLabelPattern(locale, "platform.search.form.url"),
          })
        ).toBeVisible();

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("platform.search.title")),
          page: "operations/search",
          subject: "engine",
        });
      });

      test("an index that failed to build, and the text analysis", async ({
        consoleSessions,
        page,
      }) => {
        // An install that never left PostgreSQL has no row at all, which is
        // what `pnpm setup:e2e:db` leaves.
        const saved = snapshotPlatformSettingsRow("platform_search_config");

        try {
          runSql(`
            INSERT INTO platform_search_config (engine, url, index_alias)
            VALUES ('opensearch', ${quoteSqlLiteral(UNREACHABLE_ENGINE_URL)}, 'publira-catalog')
            ON CONFLICT (singleton) DO UPDATE
            SET engine = EXCLUDED.engine,
                url = EXCLUDED.url,
                index_alias = EXCLUDED.index_alias,
                revision = platform_search_config.revision + 1,
                updated_at = NOW();
          `);
          // The worker looks for an index to build every 30 seconds, and its
          // first attempt is what writes the error the screen shows.
          await expect
            .poll(
              () =>
                querySql(
                  "SELECT COALESCE(build_error, '') FROM platform_search_config;"
                ),
              { timeout: 90_000 }
            )
            .not.toBe("");
          await revalidatePlatformTags([platformSearchSettingsTag]);

          await openScreen(page, consoleSessions, locale, "/services/search");

          const failedAt = page.getByText(
            docsTextPattern(locale, "platform.search.status.failed_at")
          );

          // A revalidated tag is served stale once while it refreshes, and the
          // run in the locale before this one left the screen read without
          // the row, so the first load can still show no failure.
          await expect(async () => {
            await page.reload();
            await expect(failedAt).toBeVisible({ timeout: 2000 });
          }).toPass({ timeout: 30_000 });

          await expectDocsScreenshot(page, {
            locale,
            element: docsSection(page, t("platform.search.status.title")),
            // Every later attempt of the worker writes its own time.
            mask: [failedAt],
            page: "operations/search",
            subject: "build-failed",
          });
          await expectDocsScreenshot(page, {
            locale,
            element: docsSection(page, t("platform.search.analysis.title")),
            page: "operations/search",
            subject: "text-analysis",
          });
        } finally {
          if (saved) {
            restorePlatformSettingsRow("platform_search_config", saved);
          } else {
            runSql("DELETE FROM platform_search_config;");
          }

          await revalidatePlatformTags([platformSearchSettingsTag]);
        }
      });
    });
  }
});

for (const locale of DOCS_LOCALES) {
  const t = (key: string): string => docsText(locale, key);

  test.describe(`web-platform service documentation screenshots in ${locale}`, () => {
    test("Web Push", async ({ consoleSessions, page }) => {
      await openScreen(page, consoleSessions, locale, "/services/webpush");

      await expectDocsScreenshot(page, {
        locale,
        element: [
          docsScreenHeader(page),
          page.getByRole("button", { name: t("platform.webpush.save") }),
        ],
        page: "operations/web-push",
        subject: "settings",
      });
    });
  });
}
