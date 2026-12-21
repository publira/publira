import { expect, test } from "@playwright/test";

import { applyScenarioSql, emptyPlatformOperators } from "../src/db";
import {
  DOCS_LOCALES,
  docsText,
  expectDocsScreenshot,
  setDocsLocale,
} from "../src/docs-screenshots";
import {
  platformAuditLogsTag,
  platformDashboardTag,
  platformNotificationsTag,
  platformOperatorsTag,
  platformSettingsTag,
  platformSetupStatusTag,
  revalidatePlatformTags,
} from "../src/revalidate";
import { PLATFORM_SETUP_SCENARIO } from "../src/scenarios/platform-setup";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

/**
 * The Platform Console's **Initial setup** screen, for **The first operator**
 * on `docs/<locale>/3-operations/1-platform-console.md`.
 *
 * The screen renders only while the platform has no operator at all, so this
 * file empties the operators the way `platform.setup.spec.ts` does,
 * photographs the form without submitting it, and puts back the development
 * seed's platform rows and the documentation's own operators however it ended.
 */
/**
 * The time zone field opens on the browser's own zone, so the browser is given
 * one: left to the pinned image's, the picture would show whatever that
 * container runs in rather than a choice the page can describe.
 */
test.use({ baseURL: WEB_PLATFORM_BASE_URL, timezoneId: "America/New_York" });

/**
 * Put back what the test emptied: the development seed's platform rows, and
 * the operators `470_docs_platform.sql` writes for the other documentation
 * screenshots.
 *
 * Emptying the operators also deletes the platform's audit log and its
 * settings, and the files above write back only some of those rows straight
 * to Postgres, so the Platform Console's shared reads of them are dropped as
 * well: `platform-setup`, which runs next, reads the operator list.
 */
const restoreOperators = async (): Promise<void> => {
  applyScenarioSql(PLATFORM_SETUP_SCENARIO);
  applyScenarioSql("470_docs_platform");
  await revalidatePlatformTags([
    platformAuditLogsTag,
    platformDashboardTag,
    platformNotificationsTag,
    platformOperatorsTag,
    platformSettingsTag,
    platformSetupStatusTag,
  ]);
};

for (const locale of DOCS_LOCALES) {
  test.describe(() => {
    // The screen's copy follows the `publira_locale` cookie, and the default
    // language selector, with nothing saved yet, opens on the browser's
    // `Accept-Language`, so the picture asks for the same language through both.
    test.use({ locale });

    test(`the initial setup screen in ${locale}`, async ({ page }) => {
      emptyPlatformOperators();

      try {
        // Emptying the operators undoes setup behind the console's back, and
        // the console's cached read of a set-up platform would put a Help link
        // on the screen.
        await revalidatePlatformTags([platformSetupStatusTag]);
        await setDocsLocale(page, WEB_PLATFORM_BASE_URL, locale);
        // The old read answers once more after revalidation, so the screen is
        // loaded again until it has no Help link, the screen's only link.
        await expect(async () => {
          await page.goto("/setup");
          await expect(page.getByRole("main").getByRole("link")).toHaveCount(0);
        }).toPass();

        await expect(
          page.getByRole("button", {
            name: docsText(locale, "platform.auth.setup.submit"),
          })
        ).toBeVisible();

        await expectDocsScreenshot(page, {
          locale,
          element: page.getByRole("main"),
          page: "operations/platform-console",
          subject: "initial-setup",
        });
      } finally {
        await restoreOperators();
      }
    });
  });
}
