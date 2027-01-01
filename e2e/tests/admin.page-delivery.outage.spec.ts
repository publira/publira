import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import { applyScenarioSql, quoteSqlLiteral, runSql } from "../src/db";
import { revalidateConsoleTenant } from "../src/revalidate";
import {
  PAGE_DELIVERY_ADMIN,
  PAGE_DELIVERY_SCENARIO,
  PAGE_DELIVERY_TENANT,
} from "../src/scenarios/page-delivery";
import {
  restartServerWithoutImageProcessor,
  startServer,
  stopServer,
} from "../src/server";
import { WEB_ADMIN_PAGE_DELIVERY_BASE_URL } from "../src/urls";

/**
 * The setting of `admin.page-delivery.spec.ts` on an install without the image
 * processing service, which is what shuffles a page.
 */

// Isolated project `admin-page-delivery-outage` (see playwright.config.ts).
test.describe.configure({ mode: "serial" });

const SAVE = "Save the page delivery setting";

const shuffledBox = (page: Page) =>
  page.getByRole("checkbox", {
    name: "Deliver episode pages as shuffled tiles",
  });

/**
 * Opens the settings until they show `notice`, since the first read after the
 * cache is cleared can still answer what was there before.
 */
const openSettingsSaying = async (page: Page, notice: string) => {
  await signInAsAdmin(
    page,
    PAGE_DELIVERY_ADMIN,
    "/settings",
    WEB_ADMIN_PAGE_DELIVERY_BASE_URL
  );
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(notice)).toBeVisible({ timeout: 3000 });
  }).toPass();
};

test.describe("web-admin episode page delivery without the image processing service", () => {
  test.beforeAll(async () => {
    applyScenarioSql(PAGE_DELIVERY_SCENARIO);
    restartServerWithoutImageProcessor();
    await revalidateConsoleTenant(PAGE_DELIVERY_TENANT);
  });

  test.afterAll(async () => {
    stopServer();
    startServer();
    applyScenarioSql(PAGE_DELIVERY_SCENARIO);
    await revalidateConsoleTenant(PAGE_DELIVERY_TENANT);
  });

  test("it cannot be turned on, and the card says why", async ({ page }) => {
    await openSettingsSaying(
      page,
      "Episode pages cannot be delivered as shuffled tiles, because the platform has no image processing service set up."
    );

    await expect(shuffledBox(page)).toHaveAttribute("aria-checked", "false");
    await expect(shuffledBox(page)).toBeDisabled();
    await expect(page.getByRole("button", { name: SAVE })).toBeDisabled();
  });

  test("a setting left on can be turned off", async ({ page }) => {
    runSql(`
      INSERT INTO tenant_episode_image_settings (tenant_id, pages_shuffled)
      SELECT t.id, true
      FROM tenants t
      WHERE t.public_id = ${quoteSqlLiteral(PAGE_DELIVERY_TENANT)};
    `);
    await revalidateConsoleTenant(PAGE_DELIVERY_TENANT);

    await openSettingsSaying(page, "This is on, but pages are delivered whole");

    await expect(shuffledBox(page)).toHaveAttribute("aria-checked", "true");

    await shuffledBox(page).click();
    await page.getByRole("button", { name: SAVE }).click();

    await expect(
      page.getByText("The page delivery setting was saved.")
    ).toBeVisible();
    await expect(shuffledBox(page)).toBeDisabled();
  });
});
