import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  querySql,
  restorePlatformSettingsRow,
  runSql,
  snapshotPlatformSettingsRow,
} from "../src/db";
import { fillField } from "../src/forms";
import { signInAsSeedPlatformSuperAdmin } from "../src/platform";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

const WEBPUSH_PATH = "/services/webpush";

const SUBJECT = "mailto:operator@publira.test";
const AUDITED_SUBJECT = "mailto:audited@publira.test";
const INVALID_SUBJECT = "operator@publira.test";

const SAVED_MESSAGE = "Web Push settings saved.";
const CONFIGURED_MESSAGE = /^Web Push is configured\./u;
const UNCONFIGURED_MESSAGE = /^Web Push isn't configured yet\./u;

const INVALID_SUBJECT_MESSAGE =
  "Enter a mailto: URI with one email address, such as mailto:push@example.com, or an https:// URL, such as https://example.com/contact.";

const storedSubject = (): string =>
  querySql(`SELECT COALESCE(subject, '') FROM platform_webpush_config;`);

/**
 * The subject saves the platform audit log holds. Counted around a save
 * because an entry does not name the subject it saved, so one an earlier run
 * left behind reads the same.
 */
const recordedSubjectSaves = (): number =>
  Number(
    querySql(`
      SELECT COUNT(*)::text
      FROM platform_audit_logs
      WHERE action = 'platform_webpush_subject_updated'
        AND outcome = 'success';
    `)
  );

const subjectField = (page: Page) =>
  page.getByRole("textbox", { name: /^Contact \(VAPID subject\)/u });

const openWebPushSettings = async (page: Page): Promise<void> => {
  await signInAsSeedPlatformSuperAdmin(page, WEBPUSH_PATH);
  await expect(
    page.getByRole("heading", { exact: true, name: "Web Push" })
  ).toBeVisible();
};

const save = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Save Web Push settings" }).click();
};

/**
 * The Platform Console's Web Push settings: the subject that turns browser
 * notifications on for the whole installation.
 *
 * It snapshots the row `pnpm setup:e2e:db` saved and puts it back afterwards.
 */
test.describe("web-platform Web Push settings", () => {
  test.describe.configure({ mode: "serial" });

  let snapshot = "";

  test.beforeAll(() => {
    snapshot = snapshotPlatformSettingsRow("platform_webpush_config");
    runSql(`
      UPDATE platform_webpush_config
      SET subject = NULL, revision = revision + 1, updated_at = NOW();
    `);
  });

  test.afterAll(() => {
    if (snapshot) {
      restorePlatformSettingsRow("platform_webpush_config", snapshot);
    }
  });

  test("an unconfigured platform refuses a subject that is neither form", async ({
    page,
  }) => {
    await openWebPushSettings(page);
    await expect(page.getByText(UNCONFIGURED_MESSAGE)).toBeVisible();
    await expect(subjectField(page)).toHaveValue("");

    await fillField(subjectField(page), INVALID_SUBJECT);
    await save(page);

    await expect(page.getByText(INVALID_SUBJECT_MESSAGE)).toBeVisible();
    expect(storedSubject()).toBe("");
  });

  test("a saved subject is read back and turns Web Push on", async ({
    page,
  }) => {
    await openWebPushSettings(page);
    await fillField(subjectField(page), SUBJECT);
    await save(page);

    await expect(page.getByText(SAVED_MESSAGE)).toBeVisible();
    await expect(page.getByText(CONFIGURED_MESSAGE)).toBeVisible();
    await expect(page.getByText(UNCONFIGURED_MESSAGE)).toHaveCount(0);
    expect(storedSubject()).toBe(SUBJECT);

    await page.reload();
    await expect(subjectField(page)).toHaveValue(SUBJECT);
    await expect(page.getByText(CONFIGURED_MESSAGE)).toBeVisible();
  });

  test("a save is recorded in the audit log in words", async ({ page }) => {
    const savesBefore = recordedSubjectSaves();

    await openWebPushSettings(page);
    // The server records no entry for a save that changes nothing.
    await fillField(subjectField(page), AUDITED_SUBJECT);
    await save(page);

    await expect(page.getByText(SAVED_MESSAGE)).toBeVisible();
    expect(recordedSubjectSaves()).toBe(savesBefore + 1);

    await page.goto(
      `${WEB_PLATFORM_BASE_URL}/audit-logs?action=platform_webpush_subject_updated`
    );
    await expect(
      page
        .getByRole("row")
        .filter({ hasText: "Updated the Web Push contact" })
        .first()
    ).toBeVisible();
  });
});
