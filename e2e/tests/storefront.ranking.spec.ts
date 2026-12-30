import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { applyScenarioSql, querySql } from "../src/db";
import {
  MISSING_PUBLIC_ID,
  MULTI_TENANT_SCENARIO,
} from "../src/scenarios/multi-tenant";
import {
  RANKED_GENRE,
  RANKING_ENTRY_COUNT,
  R18_RANKED_SERIES,
  RANKING_SERIES,
  seedSeriesImageId,
} from "../src/scenarios/ranking";
import { storefrontDocument } from "../src/storefront";
import {
  storefrontPath,
  WEB_STOREFRONT_OTHER_TENANT_BASE_URL,
} from "../src/urls";

/**
 * The ranking a reader sees: the numbered module the top page opens with, the
 * chart behind it, the two periods and the age ratings that chart is kept in,
 * and the order a genre tile draws its covers in.
 *
 * The positions come from `db/seeds/scenarios/170_ranking.sql`, which
 * `pnpm setup:e2e:db` applies for the whole stack, so this suite seeds nothing of its
 * own. The last test is the other half of the module — a tenant the batch has
 * not ranked keeps the recommendation shelf — and that is the Boundary Tenant,
 * which nothing ranks.
 */

/**
 * The rows of the chart on screen. A page reached by a client navigation keeps
 * the one it came from in the document, hidden, so a count of every `ol > li`
 * would include the screen the reader has left.
 */
const visibleChartRows = (page: Page) =>
  page.locator("main ol > li").filter({ visible: true });

/** One row of the chart, found by the work it is about. */
const chartRow = (page: Page, title: string) =>
  page.locator("main ol > li").filter({ hasText: title });

/**
 * The midnight the seeded weekly period ends at, as the site prints it: the
 * earliest the batch could have ranked that week.
 */
const weeklyComputedAt = (): string =>
  querySql(`
    SELECT to_char(max(s.period_end) + 1, 'Mon FMDD, YYYY, HH12:MI AM')
    FROM content_ranking_snapshots s
    JOIN tenants t ON t.id = s.tenant_id
    WHERE t.public_id = 'SeedTNNTAAA1'
      AND s.ranking_key = 'weekly'
      AND s.genre_id IS NULL
      AND s.surface = 'web'
      AND s.age_rating = 'all'
  `);

test.describe("web-storefront ranking", () => {
  test("the top page opens the week's chart with its positions", async ({
    page,
  }) => {
    const response = await page.goto(storefrontPath("/"));
    expect(response?.status(), await page.content()).toBe(200);

    const chart = page.getByRole("region", { name: "Top 10 this week" });
    await expect(chart.getByText("No. 1", { exact: true })).toBeVisible();
    await expect(
      chart.getByRole("link", { name: RANKING_SERIES.climbed.title })
    ).toBeVisible();

    await chart.getByRole("link", { name: "View all" }).click();

    // `exact`: Playwright matches an accessible name as a case-insensitive
    // substring, and this page's own copy talks about the ranking throughout.
    await expect(
      page.getByRole("heading", { exact: true, level: 1, name: "Ranking" })
    ).toBeVisible();
  });

  test("the weekly chart states every position and how it moved", async ({
    page,
  }) => {
    await page.goto(storefrontPath("/ranking?period=weekly"));

    await expect(
      page.getByText(`Updated ${weeklyComputedAt()}`, { exact: true })
    ).toBeVisible();
    await expect(page.locator("main ol > li")).toHaveCount(RANKING_ENTRY_COUNT);

    const climbed = chartRow(page, RANKING_SERIES.climbed.title);
    await expect(climbed).toContainText(
      `No. ${RANKING_SERIES.climbed.weeklyRank}`
    );
    await expect(climbed).toContainText(RANKING_SERIES.climbed.weeklyMovement);

    const entered = chartRow(page, RANKING_SERIES.held.title);
    await expect(entered).toContainText(
      `No. ${RANKING_SERIES.held.weeklyRank}`
    );
    await expect(entered).toContainText(RANKING_SERIES.held.weeklyMovement);

    const fell = chartRow(page, RANKING_SERIES.fell.title);
    await expect(fell).toContainText(`No. ${RANKING_SERIES.fell.weeklyRank}`);
    await expect(fell).toContainText(RANKING_SERIES.fell.weeklyMovement);
  });

  test("the daily tab is a chart of its own, and the URL says which", async ({
    page,
  }) => {
    await page.goto(storefrontPath("/ranking"));

    const held = chartRow(page, RANKING_SERIES.held.title);
    await expect(held).toContainText(`No. ${RANKING_SERIES.held.dailyRank}`);
    await expect(held).toContainText(RANKING_SERIES.held.dailyMovement);

    const entered = chartRow(page, RANKING_SERIES.entered.title);
    await expect(entered).toContainText(
      `No. ${RANKING_SERIES.entered.dailyRank}`
    );
    await expect(entered).toContainText(RANKING_SERIES.entered.dailyMovement);

    await page.getByRole("link", { name: "Weekly" }).click();

    await expect(page).toHaveURL(/period=weekly/u);
    await expect(chartRow(page, RANKING_SERIES.held.title)).toContainText(
      `No. ${RANKING_SERIES.held.weeklyRank}`
    );
  });

  test("a rated ranking is a chart of its own behind the rating confirmation, and keeps its rating across periods", async ({
    page,
  }) => {
    await page.goto(storefrontPath("/ranking?period=weekly"));

    await expect(page.locator("main ol > li")).not.toHaveCount(0);
    await expect(chartRow(page, R18_RANKED_SERIES.title)).toHaveCount(0);
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);

    await page
      .getByRole("navigation", { name: "Ranking age rating" })
      .getByRole("link", { name: "R18" })
      .click();

    await expect(page).toHaveURL(/period=weekly&rating=r18/u);
    // A rated chart is a page of its own, kept out of the index.
    await expect(page).toHaveTitle(/R18 ranking/u);
    await expect(
      page.getByRole("heading", {
        exact: true,
        level: 1,
        name: "R18 ranking",
      })
    ).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/u
    );
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      /\/ranking\?rating=r18$/u
    );
    await expect(chartRow(page, R18_RANKED_SERIES.title)).toHaveCount(0);
    await page.getByRole("button", { name: "I am 18 or older" }).click();

    await expect(chartRow(page, R18_RANKED_SERIES.title)).toContainText(
      `No. ${R18_RANKED_SERIES.weeklyRank}`
    );

    await page.getByRole("link", { name: "Daily" }).click();

    await expect(page).toHaveURL(/rating=r18/u);
    await expect(chartRow(page, R18_RANKED_SERIES.title)).toContainText(
      `No. ${R18_RANKED_SERIES.dailyRank}`
    );
  });

  test("a first-time visitor is sent the gate in place of a rated chart, and none of the chart", async ({
    request,
  }) => {
    const html = await storefrontDocument(
      request,
      "/ranking?period=weekly&rating=r18"
    );

    expect(html).toContain("I am 18 or older");
    expect(html).not.toContain(R18_RANKED_SERIES.title);
  });

  test("a genre tile keeps its leaderboard order and hides a rated cover until confirmation", async ({
    page,
  }) => {
    await page.goto(storefrontPath("/genres"));

    const tile = page
      .locator("main li")
      .filter({ has: page.getByRole("link", { name: RANKED_GENRE.name }) });

    const covers = tile.locator("img");

    const imageIds = () =>
      covers.evaluateAll((images) =>
        images.map(
          (image) =>
            /\/images\/series\/(?<id>[^/]+)\//u.exec(
              image.getAttribute("src") ?? ""
            )?.groups?.id
        )
      );

    await expect
      .poll(imageIds)
      .toEqual(RANKED_GENRE.allAgesCoverSeriesNumbers.map(seedSeriesImageId));

    const lastCoverId = seedSeriesImageId(RANKED_GENRE.coverSeriesNumbers[3]);

    const lastCover = tile.locator(
      `img[src*="/images/series/${lastCoverId}/"]`
    );

    await expect(lastCover).toBeVisible();

    const originalPosition = await lastCover.boundingBox();

    await page.goto(storefrontPath("/ranking?rating=r15"));
    await page.getByRole("button", { name: "I am 15 or older" }).click();
    await expect(
      page.getByRole("button", { name: "I am 15 or older" })
    ).toHaveCount(0);

    await page.goto(storefrontPath("/genres"));

    await expect
      .poll(imageIds)
      .toEqual(RANKED_GENRE.coverSeriesNumbers.map(seedSeriesImageId));
    await expect.poll(() => lastCover.boundingBox()).toEqual(originalPosition);
  });

  test("a genre page opens on its weekly leaders and leads to the genre's own chart", async ({
    page,
  }) => {
    await page.goto(storefrontPath("/genres"));
    await page
      .locator("main")
      .getByRole("link", { name: RANKED_GENRE.name })
      .first()
      .click();

    const leaders = page.getByRole("region", { name: "Popular this week" });
    await expect(leaders.getByRole("listitem")).toHaveCount(
      RANKED_GENRE.rankedSeriesTitles.length
    );
    await expect(leaders.getByRole("listitem")).toHaveText(
      RANKED_GENRE.rankedSeriesTitles.map(
        (title, index) => new RegExp(`No\\. ${index + 1}.*${title}`, "u")
      )
    );

    await leaders.getByRole("link", { name: "See the ranking" }).click();

    await expect(page).toHaveURL(/genre=[^&]+&period=weekly/u);
    await expect(page).toHaveTitle(
      new RegExp(`${RANKED_GENRE.name} ranking`, "u")
    );
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: `${RANKED_GENRE.name} ranking`,
      })
    ).toBeVisible();
    const genres = page.getByRole("navigation", { name: "Ranking genre" });
    await expect(
      genres.getByRole("link", { name: RANKED_GENRE.name })
    ).toHaveAttribute("aria-current", "page");
    await expect(visibleChartRows(page)).toHaveCount(
      RANKED_GENRE.rankedSeriesTitles.length
    );
    await expect(visibleChartRows(page)).toHaveText(
      RANKED_GENRE.rankedSeriesTitles.map(
        (title, index) => new RegExp(`No\\. ${index + 1}.*${title}`, "u")
      )
    );

    // The period tab keeps the genre: the seed ranks a genre's week alone, so
    // its day is a chart nobody has computed.
    await page.getByRole("link", { name: "Daily" }).click();
    await expect(page).toHaveURL(/genre=[^&]+$/u);
    await expect(
      page.getByText("No ranking has been computed yet.")
    ).toBeVisible();

    await genres.getByRole("link", { name: "All genres" }).click();
    await expect(page).not.toHaveURL(/genre=/u);
    await expect(visibleChartRows(page)).toHaveCount(RANKING_ENTRY_COUNT);
  });

  test("a ranking URL naming a genre the tenant does not curate is not found", async ({
    page,
  }) => {
    const response = await page.goto(
      storefrontPath(`/ranking?genre=${MISSING_PUBLIC_ID}`)
    );

    // 200 rather than 404: the genre is read from `searchParams`, so the
    // lookup runs at request time, after the shell has been committed.
    expect(response?.status(), await page.content()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();
  });

  test("a tenant the batch has not ranked keeps the recommendation shelf", async ({
    page,
  }) => {
    applyScenarioSql(MULTI_TENANT_SCENARIO);

    await page.goto(
      `${WEB_STOREFRONT_OTHER_TENANT_BASE_URL}${storefrontPath("/")}`
    );

    const shelf = page.getByRole("region", { name: "Recommended" });
    await expect(
      shelf.locator(`a[href^="${storefrontPath("/series/")}"]`).first()
    ).toBeVisible();
    await expect(shelf.getByRole("link", { name: "View all" })).toHaveAttribute(
      "href",
      storefrontPath("/series")
    );
    await expect(page.getByText("No. 1", { exact: true })).toHaveCount(0);
  });
});
