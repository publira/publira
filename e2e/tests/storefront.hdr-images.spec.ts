import { expect, test } from "@playwright/test";

import { storefrontPath } from "../src/urls";

/** The images the storefront draws from a `srcset`, unlike a logo or an icon. */
const CATALOG_IMAGE_PATH =
  /^\/images\/(?:campaign-banners|episode-eye-catches|genres|labels|series|volume-covers)\//u;

/**
 * Whether a screen shows HDR belongs to the browser rather than to a page:
 * Playwright emulates no `dynamic-range`, and Chromium reports the color
 * profile it was launched with.
 */
const screens = [
  { hdr: null, launchArgs: ["--force-color-profile=srgb"], name: "an SDR" },
  {
    hdr: "1",
    launchArgs: ["--force-color-profile=scrgb-linear"],
    name: "an HDR",
  },
];

test.describe("web-storefront catalog images", () => {
  for (const { hdr, launchArgs, name } of screens) {
    test(`are asked for in one rendition alone on ${name} screen`, async ({
      baseURL,
      playwright,
    }) => {
      await using browser = await playwright.chromium.launch({
        args: launchArgs,
      });

      const page = await browser.newPage({ baseURL });
      const renditions: (string | null)[] = [];
      page.on("request", (request) => {
        const url = new URL(request.url());

        if (CATALOG_IMAGE_PATH.test(url.pathname)) {
          renditions.push(url.searchParams.get("hdr"));
        }
      });

      await page.goto(storefrontPath("/"));

      const cover = page.getByRole("main").locator("picture img").first();
      await expect(cover).toBeVisible();
      await expect
        .poll(() =>
          cover.evaluate((image: HTMLImageElement) => image.naturalWidth)
        )
        .toBeGreaterThan(0);

      expect(new Set(renditions)).toEqual(new Set([hdr]));
    });
  }
});
