import { expect } from "@playwright/test";

import { test } from "../src/console-sessions";
import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import { SEED_PLATFORM_SUPER_ADMIN } from "../src/scenarios/platform-tenants";
import { expectScreenshot, SCREENSHOT_VIEWPORTS } from "../src/screenshots";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

/**
 * What the operator console looks like, at a phone width, a tablet width, and a desktop width.
 *
 * The assertions before each shot only establish that the page finished
 * arriving, since a skeleton photographs as readily as the content that
 * replaces it.
 *
 * Both screens print when something was created — the tenant list in its own
 * column, the dashboard in the recent events it lists — and both list every
 * tenant the platform has. The project therefore runs before the suites that
 * create tenants, against the timestamps
 * `db/seeds/scenarios/160_screenshot_baseline.sql` pins.
 */
/**
 * The screen before the console has anyone signed in, which is the one screen
 * here that has to be photographed without the `beforeEach` below.
 */
test.describe("web-platform signed-out screenshots", () => {
  for (const viewport of SCREENSHOT_VIEWPORTS) {
    test.describe(`at ${viewport.label}px`, () => {
      test("the sign-in screen", async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto("/login");

        await expect(
          page.getByRole("heading", { level: 1, name: "Publira" })
        ).toBeVisible();
        await expect(
          page.getByRole("button", { exact: true, name: "Sign in" })
        ).toBeVisible();
        // Offered only once the page has hydrated.
        await expect(
          page.getByRole("button", { name: "Sign in with a passkey" })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "login");
      });
    });
  }
});

test.describe("web-platform screenshots", () => {
  for (const viewport of SCREENSHOT_VIEWPORTS) {
    test.describe(`at ${viewport.label}px`, () => {
      test.beforeEach(async ({ consoleSessions, page }) => {
        await page.setViewportSize(viewport);
        await consoleSessions.signIn(
          page,
          SEED_PLATFORM_SUPER_ADMIN,
          WEB_PLATFORM_BASE_URL
        );
      });

      test("the dashboard", async ({ page }) => {
        await page.goto("/");

        await expect(
          page.getByRole("heading", {
            level: 1,
            name: "Cross-tenant operations hub",
          })
        ).toBeVisible();
        await expect(page.getByText("Total tenants")).toBeVisible();
        await expect(
          page.getByText("Recent cross-tenant events")
        ).toBeVisible();

        await expectScreenshot(page, viewport, "dashboard");
      });

      test("the tenant list", async ({ page }) => {
        await page.goto("/tenants");

        await expect(
          page.getByRole("heading", { level: 1, name: "Tenants" })
        ).toBeVisible();
        await expect(page.getByText(SEED_TENANT.name).first()).toBeVisible();

        await expectScreenshot(page, viewport, "tenants-list");
      });
    });
  }
});
