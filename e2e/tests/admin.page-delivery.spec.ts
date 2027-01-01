import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import { applyScenarioSql, querySql, quoteSqlLiteral } from "../src/db";
import { uploadEpisodePages } from "../src/episode-pages";
import { revalidateConsoleTenant } from "../src/revalidate";
import {
  PAGE_DELIVERY_ADMIN,
  PAGE_DELIVERY_EDITOR,
  PAGE_DELIVERY_EPISODE,
  PAGE_DELIVERY_SCENARIO,
  PAGE_DELIVERY_TENANT,
} from "../src/scenarios/page-delivery";
import {
  adminUrl,
  storefrontUrl,
  WEB_ADMIN_PAGE_DELIVERY_BASE_URL,
  WEB_STOREFRONT_PAGE_DELIVERY_BASE_URL,
} from "../src/urls";
import { drawnPageImage } from "../src/viewer";

/**
 * A tenant administrator turns the delivery of episode pages as shuffled tiles
 * on and off from `/settings`. What the viewer composes of the tiles is
 * `storefront.shuffled-pages.spec.ts`.
 */

const SAVE = "Save the page delivery setting";
const SAVED = "The page delivery setting was saved.";

const ADMIN_ONLY =
  "Only a tenant administrator can change this setting. You have read-only access.";

const CHANGED_ELSEWHERE =
  "The page delivery setting changed elsewhere while this page was open. Reload the page and try again.";

const shuffledBox = (page: Page) =>
  page.getByRole("checkbox", {
    name: "Deliver episode pages as shuffled tiles",
  });

/** `t`, `f`, or empty while the tenant has saved nothing. */
const storedSetting = (): string =>
  querySql(`
    SELECT s.pages_shuffled
    FROM tenant_episode_image_settings s
    JOIN tenants t ON t.id = s.tenant_id
    WHERE t.public_id = ${quoteSqlLiteral(PAGE_DELIVERY_TENANT)};
  `);

const openSettings = (
  page: Page,
  account: { email: string; password: string } = PAGE_DELIVERY_ADMIN
) =>
  signInAsAdmin(page, account, "/settings", WEB_ADMIN_PAGE_DELIVERY_BASE_URL);

// One setting for one tenant, so the tests run in order rather than beside
// each other, and each starts from what the one before it saved.
test.describe.configure({ mode: "serial" });

test.describe("web-admin episode page delivery", () => {
  test.beforeAll(async () => {
    applyScenarioSql(PAGE_DELIVERY_SCENARIO);
    uploadEpisodePages(PAGE_DELIVERY_EPISODE.publicId);
    await revalidateConsoleTenant(PAGE_DELIVERY_TENANT);
  });

  test.afterAll(() => {
    applyScenarioSql(PAGE_DELIVERY_SCENARIO);
  });

  test("an administrator is warned about older apps, turns it on, and sees it on after a reload", async ({
    page,
  }) => {
    await openSettings(page);
    // A retry starts over on the tenant, and the first read after the cache is
    // cleared can still answer what the attempt before it saved.
    await expect(async () => {
      await page.reload();
      await expect(shuffledBox(page)).toHaveAttribute("aria-checked", "false", {
        timeout: 3000,
      });
    }).toPass();

    await shuffledBox(page).click();
    await page.getByRole("button", { name: SAVE }).click();

    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("installed app is too old");
    expect(storedSetting()).toBe("");

    await dialog
      .getByRole("button", { name: "Save and shuffle pages" })
      .click();

    await expect(page.getByText(SAVED)).toBeVisible();
    expect(storedSetting()).toBe("t");

    await page.reload();

    await expect(shuffledBox(page)).toHaveAttribute("aria-checked", "true");
  });

  test("the episode reads on the site and in the console's preview, out of tiles", async ({
    page,
  }) => {
    await page.goto(
      storefrontUrl(
        PAGE_DELIVERY_EPISODE.path,
        WEB_STOREFRONT_PAGE_DELIVERY_BASE_URL
      )
    );
    await expect(drawnPageImage(page)).toBeVisible();
    await expect(drawnPageImage(page).locator("image").first()).toBeAttached();

    await signInAsAdmin(
      page,
      PAGE_DELIVERY_ADMIN,
      PAGE_DELIVERY_EPISODE.path,
      WEB_ADMIN_PAGE_DELIVERY_BASE_URL
    );
    await page.goto(
      adminUrl(PAGE_DELIVERY_EPISODE.path, WEB_ADMIN_PAGE_DELIVERY_BASE_URL)
    );
    await expect(drawnPageImage(page)).toBeVisible();
    await expect(drawnPageImage(page).locator("image").first()).toBeAttached();
  });

  // What a role is refused when it sends a write it is not offered is
  // `admin.tenant-roles.spec.ts`.
  test("an editor sees the saved setting read-only", async ({ page }) => {
    await openSettings(page, PAGE_DELIVERY_EDITOR);

    await expect(page.getByText(ADMIN_ONLY).first()).toBeVisible();
    await expect(shuffledBox(page)).toHaveAttribute("aria-checked", "true");
    await expect(shuffledBox(page)).toBeDisabled();
    await expect(page.getByRole("button", { name: SAVE })).toBeDisabled();
  });

  test("turning it off asks nothing, and refuses a save from a page opened before it", async ({
    page,
  }) => {
    await openSettings(page);
    await expect(shuffledBox(page)).toHaveAttribute("aria-checked", "true");

    const openedBefore = await page.context().newPage();
    await openedBefore.goto(page.url());
    await expect(shuffledBox(openedBefore)).toHaveAttribute(
      "aria-checked",
      "true"
    );

    await shuffledBox(page).click();
    await page.getByRole("button", { name: SAVE }).click();

    await expect(page.getByText(SAVED)).toBeVisible();
    expect(storedSetting()).toBe("f");

    await shuffledBox(openedBefore).click();
    await openedBefore.getByRole("button", { name: SAVE }).click();

    await expect(openedBefore.getByText(CHANGED_ELSEWHERE)).toBeVisible();

    await openedBefore.reload();

    await expect(shuffledBox(openedBefore)).toHaveAttribute(
      "aria-checked",
      "false"
    );
  });
});
