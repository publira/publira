import { expect } from "@playwright/test";

import { test } from "../src/console-sessions";
import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import { SEED_ADMIN } from "../src/scenarios/seed-users";
import { expectScreenshot, SCREENSHOT_VIEWPORTS } from "../src/screenshots";
import { WEB_ADMIN_BASE_URL } from "../src/urls";

/**
 * What the tenant console looks like, at a phone width, a tablet width, and a desktop width.
 *
 * These record the screens rather than assert anything about them; the
 * assertions before each shot only establish that the page finished arriving,
 * since a skeleton photographs as readily as the content that replaces it.
 *
 * The project runs before the publishing suites, so the console's lists hold
 * exactly what `pnpm setup:e2e:db` seeded, and the dates on them are the fixed ones
 * of `db/seeds/scenarios/160_screenshot_baseline.sql`.
 */
/**
 * The screen before the console has anyone signed in, which is the one screen
 * here that has to be photographed without the `beforeEach` below.
 */
test.describe("web-admin signed-out screenshots", () => {
  for (const viewport of SCREENSHOT_VIEWPORTS) {
    test.describe(`at ${viewport.label}px`, () => {
      test("the sign-in screen", async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto("/login");

        await expect(
          page.getByRole("heading", { level: 1, name: SEED_TENANT.name })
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

test.describe("web-admin screenshots", () => {
  for (const viewport of SCREENSHOT_VIEWPORTS) {
    test.describe(`at ${viewport.label}px`, () => {
      test.beforeEach(async ({ consoleSessions, page }) => {
        await page.setViewportSize(viewport);
        await consoleSessions.signIn(page, SEED_ADMIN, WEB_ADMIN_BASE_URL);
      });

      test("the dashboard", async ({ page }) => {
        await page.goto("/");

        await expect(
          page.getByRole("heading", { level: 1, name: "Dashboard" })
        ).toBeVisible();
        await expect(page.getByText("Published series")).toBeVisible();
        await expect(
          page.getByText("Publishing queue", { exact: true })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "dashboard");
      });

      test("the series list", async ({ page }) => {
        await page.goto("/series");

        await expect(
          page.getByRole("heading", { level: 1, name: "Series" })
        ).toBeVisible();
        await expect(
          page.getByRole("navigation", { name: "Series list pagination" })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "series-list");
      });

      test("the series edit form", async ({ page }) => {
        await page.goto(`/series/${SEED_TENANT.series.publicId}`);

        await expect(
          page.getByRole("heading", { name: "Edit series" })
        ).toBeVisible();
        await expect(page.getByRole("textbox", { name: /Title/u })).toHaveValue(
          SEED_TENANT.series.title
        );

        await expectScreenshot(page, viewport, "series-edit");
      });

      test("the branding screen", async ({ page }) => {
        await page.goto("/branding");

        await expect(
          page.getByRole("tab", { name: "Light", selected: true })
        ).toBeVisible();
        await expect(page.getByLabel(/Primary color/u).first()).toBeVisible();

        await expectScreenshot(page, viewport, "branding");
      });

      test("the public site preview behind the branding screen's theme tab", async ({
        page,
      }) => {
        await page.goto("/branding");

        await page.getByRole("tab", { name: "Preview" }).click();

        await expect(page.getByText("Public site preview")).toBeVisible();

        // Clicking scrolls the tab into view, and the console's sticky header
        // photographs wherever the page was left, so the shot is taken from the
        // top the other screens are recorded at.
        await page.evaluate(() => {
          window.scrollTo(0, 0);
        });

        await expectScreenshot(page, viewport, "branding-preview");
      });
    });
  }
});
