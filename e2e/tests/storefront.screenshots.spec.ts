import { expect, test } from "@playwright/test";

import { freezeClock } from "../src/clock";
import { MISSING_PUBLIC_ID, SEED_TENANT } from "../src/scenarios/multi-tenant";
import { RANKING_ENTRY_COUNT } from "../src/scenarios/ranking";
import { VIEWER_EPISODE_PATH } from "../src/scenarios/viewer-pages";
import {
  expectElementScreenshot,
  expectScreenshot,
  SCREENSHOT_VIEWPORTS,
  waitForScreenToSettle,
} from "../src/screenshots";
import { storefrontPath } from "../src/urls";
import { viewerPageCanvas } from "../src/viewer";

/**
 * What the public site looks like, at a phone width, a tablet width, and a desktop width.
 *
 * The assertions before each shot are only there to be sure the page finished
 * arriving — every section streams in behind Suspense, and a skeleton
 * photographs as readily as the content that replaces it.
 */

/**
 * The moment the browser believes it is while the top page is recorded.
 *
 * That page words a publication date as how long ago it was, and it does so in
 * the browser against its own clock, so the phrase moves on without the page
 * changing. `freezeClock` pins it.
 *
 * Three days after the last date `160_screenshot_baseline.sql` writes
 * (2026-04-17): late enough that every episode reads as published in the past,
 * and close enough that the rows show the day-scale wording the design is
 * about rather than a column of identical months.
 */
const SCREENSHOT_CLOCK = "2026-04-20T00:00:00.000Z";

/**
 * What the newest row says under {@link SCREENSHOT_CLOCK}.
 *
 * Asserted before the shot because the clock has one way of going quiet: it is
 * pinned in two places, `Date` and `Temporal.Now`, and which of them the phrase
 * comes from is the browser's choice. A page that slipped back to the real
 * clock would still photograph cleanly, and the baseline would then drift with
 * the calendar until some unrelated pull request failed on it.
 */
const NEWEST_ROW_RELATIVE_TIME = "3 days ago";

/** What the ranking page's update line says while that page is recorded. */
const SCREENSHOT_RANKING_UPDATED = "Updated Apr 20, 2026, 6:00 AM";

/** The weekday module, whose open day the shot below settles for itself. */
const SCREENSHOT_WEEKDAY_SECTION = "Browse by weekday";

/** The day that shot opens it on: the first of the strip, whatever today is. */
const SCREENSHOT_WEEKDAY = "Sun";

/**
 * The streamed sections of the top page, each with a link it only holds once
 * its read has come back.
 *
 * Every one of them has a `Suspense` boundary of its own and they resolve in
 * whatever order their reads return, so the shot waits for each of them by
 * name. Waiting for the last one on the page would only say that one arrived.
 *
 * The weekday module is not one of them: which shelf it shows is the day it is
 * where the tenant publishes, and a day whose series are all rated holds no
 * cover a reader who has confirmed nothing can see. It is waited for below, on
 * the day the shot opens it on.
 */
const TOP_PAGE_SECTIONS = [
  { href: "/series/", name: "Campaigns" },
  { href: "/genres/", name: "Browse by genre" },
  { href: "/series/", name: "New episodes" },
  { href: "/series/", name: "Top 10 this week" },
  { href: "/series/", name: "Recently updated" },
  { href: "/labels/", name: "Featured labels" },
  { href: "/creators/", name: "Featured authors" },
] as const;

/** The width the drawer below is recorded at: the narrower of the two. */
const [PHONE_VIEWPORT] = SCREENSHOT_VIEWPORTS;

test.describe("web-storefront screenshots", () => {
  for (const viewport of SCREENSHOT_VIEWPORTS) {
    test.describe(`at ${viewport.label}px`, () => {
      test.beforeEach(async ({ page }) => {
        await page.setViewportSize(viewport);
      });

      test("the catalog top page", async ({ page }) => {
        await freezeClock(page, SCREENSHOT_CLOCK);
        await page.goto(storefrontPath("/"));

        // The featured work is the page's own heading.
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await Promise.all(
          TOP_PAGE_SECTIONS.map(({ href, name }) =>
            expect(
              page
                .getByRole("region", { name })
                .locator(`a[href^="${storefrontPath(href)}"]`)
                .first()
            ).toBeVisible()
          )
        );
        await expect(
          page.getByText(NEWEST_ROW_RELATIVE_TIME).first()
        ).toBeVisible();

        // The weekday module opens on the day it is where the tenant
        // publishes, and the server decides that — `freezeClock` reaches the
        // browser's clock, not the one behind this module. Left alone it would
        // photograph a different day every morning, so the shot picks one: a
        // reader's own click settles both the underline and the shelf under
        // it, and the module is then recorded as designed rather than masked.
        // Which day it opens on by default is `catalog.filters.spec.ts`.
        // The tabs are a Client Component the server already drew, so a click
        // that lands before hydration is dropped; a visible tab cannot tell.
        // oxlint-disable-next-line sonarjs/no-networkidle-wait
        await page.waitForLoadState("networkidle");

        const schedule = page.getByRole("region", {
          name: SCREENSHOT_WEEKDAY_SECTION,
        });

        await schedule.getByRole("tab", { name: SCREENSHOT_WEEKDAY }).click();
        await expect(
          schedule.getByRole("tab", { name: SCREENSHOT_WEEKDAY })
        ).toHaveAttribute("aria-selected", "true");
        await expect(
          schedule
            .getByRole("tabpanel")
            .locator(`a[href^="${storefrontPath("/series/")}"]`)
            .first()
        ).toBeVisible();

        await expectScreenshot(page, viewport, "top-page");
      });

      test("a published page", async ({ page }) => {
        await page.goto(storefrontPath("/privacy"));

        await expect(
          page.getByRole("heading", { level: 1, name: "Privacy policy" })
        ).toBeVisible();
        await expect(
          page.getByRole("heading", { level: 2, name: "What we collect" })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "published-page");
      });

      test("the series list", async ({ page }) => {
        await page.goto(storefrontPath("/series"));

        await expect(
          page.getByRole("heading", { level: 1, name: "Series" })
        ).toBeVisible();
        await expect(
          page.getByRole("navigation", { name: "Series list pagination" })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "series-list");
      });

      /**
       * The daily chart, which is what `/ranking` shows without a period in
       * the URL. Its positions come from `db/seeds/scenarios/170_ranking.sql`,
       * which `pnpm setup:e2e:db` applies, so the page draws the same chart on
       * every run. The update time it prints is the midnight that began the day
       * that file was applied on, so the shot writes a fixed time over it.
       */
      test("the ranking page", async ({ page }) => {
        await page.goto(storefrontPath("/ranking"));

        await expect(
          page.getByRole("heading", { exact: true, level: 1, name: "Ranking" })
        ).toBeVisible();
        await expect(page.locator("main ol > li")).toHaveCount(
          RANKING_ENTRY_COUNT
        );

        // Hydration would put the time the server sent back.
        await waitForScreenToSettle(page);
        await page
          .getByText(/^Updated \w{3} \d{1,2}, \d{4}, 12:00 AM$/u)
          .evaluate((line, updated) => {
            line.textContent = updated;
          }, SCREENSHOT_RANKING_UPDATED);

        await expectScreenshot(page, viewport, "ranking");
      });

      /**
       * The genre browse page, a tile per genre in the tenant's own order: its
       * leading covers, its name, and its published count, so a genre with no
       * series still photographs as a flat tile reading zero.
       */
      test("the genre list", async ({ page }) => {
        await page.goto(storefrontPath("/genres"));

        await expect(
          page.getByRole("heading", { level: 1, name: "Genres" })
        ).toBeVisible();
        await expect(
          page.locator(`main a[href^="${storefrontPath("/genres/")}"]`).first()
        ).toBeVisible();

        await expectScreenshot(page, viewport, "genre-list");
      });

      test("the label list", async ({ page }) => {
        await page.goto(storefrontPath("/labels"));

        await expect(
          page.getByRole("heading", { level: 1, name: "Labels" })
        ).toBeVisible();
        await expect(
          page.getByRole("navigation", { name: "Label list pagination" })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "label-list");
      });

      test("the creator list", async ({ page }) => {
        await page.goto(storefrontPath("/creators"));

        await expect(
          page.getByRole("heading", { level: 1, name: "Authors" })
        ).toBeVisible();
        await expect(
          page.getByRole("navigation", { name: "Author list pagination" })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "creator-list");
      });

      test("a series detail page", async ({ page }) => {
        await page.goto(
          storefrontPath(`/series/${SEED_TENANT.series.publicId}`)
        );

        await expect(
          page.getByRole("heading", {
            level: 1,
            name: SEED_TENANT.series.title,
          })
        ).toBeVisible();
        await expect(
          page.getByRole("heading", { level: 2, name: "Episodes" })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "series-detail");
      });

      test("a label detail page", async ({ page }) => {
        await page.goto(storefrontPath(`/labels/${SEED_TENANT.labelId}`));

        await expect(
          page.getByRole("heading", {
            level: 1,
            name: SEED_TENANT.labelName,
          })
        ).toBeVisible();
        await expect(
          page.getByRole("navigation", { name: "Label series pagination" })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "label-detail");
      });

      test("a creator detail page", async ({ page }) => {
        await page.goto(storefrontPath(`/creators/${SEED_TENANT.creatorId}`));

        await expect(
          page.getByRole("heading", {
            level: 1,
            name: SEED_TENANT.creatorName,
          })
        ).toBeVisible();
        await expect(
          page.getByRole("navigation", { name: "Related series pagination" })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "creator-detail");
      });

      // An episode carries images and nothing else today. The novel text
      // viewer the redesign will also have to cover is #445, and this suite
      // grows a screen for it when that one lands.
      test("an episode with a comic body", async ({ page }) => {
        await page.goto(storefrontPath(VIEWER_EPISODE_PATH));

        // The canvas reports the page it has drawn, so the shot waits for
        // pixels rather than for the element that will hold them.
        await expect(viewerPageCanvas(page, 1)).toHaveAttribute(
          "data-page-status",
          "loaded"
        );

        await expectScreenshot(page, viewport, "episode-comic");
      });

      test("search results", async ({ page }) => {
        // A prefix every seeded series, creator, and label carries, so the shot
        // is of all three groups answering one keyword. Each group's link into
        // its own view is the last thing it renders, so waiting for the three
        // of them is waiting for the whole screen.
        await page.goto(storefrontPath("/search?q=Seed"));

        await expect(
          page.getByRole("heading", { level: 1, name: "Search" })
        ).toBeVisible();
        await expect(
          page.getByRole("link", { name: "Show all series" })
        ).toBeVisible();
        await expect(
          page.getByRole("link", { name: "Show all authors" })
        ).toBeVisible();
        await expect(
          page.getByRole("link", { name: "Show all labels" })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "search-results");
      });

      test("the search dialog", async ({ page }) => {
        await page.goto(storefrontPath("/series"));

        await expect(
          page.getByRole("heading", { level: 1, name: "Series" })
        ).toBeVisible();

        // A phone band hands the search to the drawer, and the dialog opens
        // over it from there; a wider band draws the control itself.
        if (viewport === PHONE_VIEWPORT) {
          await page.getByRole("button", { name: "Open navigation" }).click();
          await page
            .getByRole("dialog", { name: "Menu" })
            .getByRole("button", { name: "Search works" })
            .click();
        } else {
          await page
            .getByRole("banner")
            .getByRole("button", { name: "Search works" })
            .click();
        }

        const dialog = page.getByRole("dialog", { name: "Search" });
        // The genres are the one read the form waits on, so the dialog is
        // settled once their control is there.
        await expect(
          dialog.getByRole("combobox", { name: "Genre" })
        ).toBeVisible();
        await expect(
          dialog.getByRole("searchbox", { name: "Search works" })
        ).toBeFocused();

        await expectElementScreenshot(page, viewport, dialog, "search-dialog");
      });

      test("the sign-in screen", async ({ page }) => {
        await page.goto(storefrontPath("/login"));

        await expect(page.getByLabel(/Email address/u)).toBeVisible();
        await expect(
          page.getByRole("button", { exact: true, name: "Sign in" })
        ).toBeVisible();
        await expect(
          page.getByRole("button", { name: "Sign in with a passkey" })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "login");
      });

      test("the not-found screen", async ({ page }) => {
        await page.goto(storefrontPath(`/series/${MISSING_PUBLIC_ID}`));

        await expect(
          page.getByRole("heading", { level: 1, name: "Page not found" })
        ).toBeVisible();

        await expectScreenshot(page, viewport, "not-found");
      });
    });
  }
});

/**
 * The drawer the phone band opens, with its language row closed and then open.
 *
 * At 390px only: from `md` up the band draws these controls itself and the
 * drawer is never rendered, so a second width would record nothing. The shot
 * is of the drawer rather than of the page, because the drawer floats over the
 * document a full-page shot walks.
 */
test.describe("web-storefront screenshots of the navigation drawer", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(PHONE_VIEWPORT);
  });

  test("the navigation drawer, closed and opened onto the languages", async ({
    page,
  }) => {
    await page.goto(storefrontPath("/series"));

    await expect(
      page.getByRole("heading", { level: 1, name: "Series" })
    ).toBeVisible();
    await page.getByRole("button", { name: "Open navigation" }).click();

    const menu = page.getByRole("dialog", { name: "Menu" });
    const language = menu.getByRole("button", { name: "Language" });

    await expect(language).toHaveAttribute("aria-expanded", "false");

    await expectElementScreenshot(
      page,
      PHONE_VIEWPORT,
      menu,
      "navigation-drawer"
    );

    await language.click();

    await expect(menu.getByRole("link", { name: "English" })).toHaveAttribute(
      "aria-current",
      "true"
    );

    await expectElementScreenshot(
      page,
      PHONE_VIEWPORT,
      menu,
      "navigation-drawer-language"
    );
  });
});
