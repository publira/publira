import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  restorePlatformSettingsRow,
  runSql,
  snapshotPlatformSettingsRow,
} from "../src/db";
import { fillField } from "../src/forms";
import { STACK_STORAGE, signInAsSeedPlatformSuperAdmin } from "../src/platform";
import {
  platformStorageSettingsTag,
  revalidatePlatformTags,
} from "../src/revalidate";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

const NEEDS_SETUP_SUMMARY =
  "Some settings the platform needs aren't set up yet. Open each item marked Needs setup to finish it.";

const READY_SUMMARY =
  "Everything the platform needs is set up. Optional features can stay off until you want them.";

const STORAGE_UNCONFIGURED =
  "No storage is saved, so images can't be uploaded or shown.";

const WEBPUSH_UNCONFIGURED =
  "Readers aren't offered browser notifications. Set this up only if you want to send them.";

/** One area's row of the setup status, found by the name in its first cell. */
const areaRow = (page: Page, name: string) =>
  page.getByRole("row").filter({ hasText: name });

/**
 * The setup status on the Platform Console's Dashboard: which areas of the
 * installation are ready, which the platform cannot work without, and which
 * are optional integrations it can run without indefinitely.
 *
 * It empties the storage row and the Web Push subject, both one for the whole
 * installation, which is why this suite has a project of its own after the
 * parallel ones. Both rows are put back afterwards.
 */
test.describe("web-platform setup status", () => {
  test.describe.configure({ mode: "serial" });

  let storageSnapshot = "";
  let webPushSnapshot = "";

  test.beforeAll(async () => {
    storageSnapshot = snapshotPlatformSettingsRow("platform_storage_config");
    webPushSnapshot = snapshotPlatformSettingsRow("platform_webpush_config");
    runSql(`
      DELETE FROM platform_storage_config;
      UPDATE platform_webpush_config
      SET subject = NULL, revision = revision + 1, updated_at = NOW();
    `);
    // The storage settings are a shared `"use cache"` read, which a write
    // straight to Postgres does not clear. The Web Push settings are private.
    await revalidatePlatformTags([platformStorageSettingsTag]);
  });

  test.afterAll(async () => {
    if (storageSnapshot) {
      restorePlatformSettingsRow("platform_storage_config", storageSnapshot);
      await revalidatePlatformTags([platformStorageSettingsTag]);
    }

    if (webPushSnapshot) {
      restorePlatformSettingsRow("platform_webpush_config", webPushSnapshot);
    }
  });

  test("a missing required setting is pointed out and fixed from the Dashboard", async ({
    page,
  }) => {
    await signInAsSeedPlatformSuperAdmin(page, "/");
    const storage = areaRow(page, "Image storage");
    // Revalidation serves the stale entry once while the refresh runs behind
    // it, so the Dashboard is read again until it has the emptied row.
    await expect
      .poll(
        async () => {
          await page.goto(`${WEB_PLATFORM_BASE_URL}/`);
          await expect(storage).toBeVisible();

          return await storage.textContent();
        },
        {
          message: "the Dashboard never caught up with the emptied row",
          timeout: 30_000,
        }
      )
      .toContain("Needs setup");
    await expect(
      page.getByRole("heading", { level: 2, name: "Setup status" })
    ).toBeVisible();

    await expect(page.getByText(NEEDS_SETUP_SUMMARY)).toBeVisible();
    await expect(storage).toContainText("Required");
    await expect(storage).toContainText("Needs setup");
    await expect(storage).toContainText(STORAGE_UNCONFIGURED);

    // An optional integration left off is a state, not a problem to fix.
    const webPush = areaRow(page, "Browser notifications");
    await expect(webPush).toContainText("Optional");
    await expect(webPush).toContainText("Not set up");
    await expect(webPush).toContainText(WEBPUSH_UNCONFIGURED);
    await expect(webPush).not.toContainText("Needs setup");

    await expect(areaRow(page, "Email delivery")).toContainText("Configured");

    await storage.getByRole("link", { name: "Set up" }).click();
    await expect(page).toHaveURL(/\/services\/storage$/u);
    await fillField(
      page.getByRole("textbox", { name: /^Bucket/u }),
      STACK_STORAGE.bucket
    );
    await fillField(
      page.getByRole("textbox", { name: /^Region/u }),
      STACK_STORAGE.region
    );
    await fillField(
      page.getByRole("textbox", { name: /^Endpoint/u }),
      STACK_STORAGE.endpoint
    );
    await page
      .getByRole("checkbox", { name: "Use path-style addressing" })
      .check();
    await page.getByRole("button", { name: "Save storage settings" }).click();
    await expect(page.getByText("Storage settings saved.")).toBeVisible();

    // A client navigation, so the Dashboard is read after the save cleared it.
    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Cross-tenant operations hub",
      })
    ).toBeVisible();
    await expect(page.getByText(READY_SUMMARY)).toBeVisible();
    await expect(storage).toContainText("Configured");
    await expect(storage).toContainText(
      `Uploaded images are stored in the ${STACK_STORAGE.bucket} bucket.`
    );
    await expect(webPush).toContainText("Not set up");
    await expect(page.getByText("Needs setup")).toHaveCount(0);
  });
});
