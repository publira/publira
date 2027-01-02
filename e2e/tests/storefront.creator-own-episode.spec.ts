import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { applyScenarioSql } from "../src/db";
import {
  CREATOR_READER,
  CREATOR_READER_SCENARIO,
} from "../src/scenarios/creator-reader";
import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import { SEED_MEMBER } from "../src/scenarios/seed-users";
import { VIEWER_EPISODE_PATH } from "../src/scenarios/viewer-pages";
import { signInAsMember } from "../src/storefront";
import { WEB_STOREFRONT_BASE_URL } from "../src/urls";
import { episodePageImage, turnToEndPage } from "../src/viewer";

const paidEpisodePath = `/series/${SEED_TENANT.series.publicId}/episodes/${SEED_TENANT.series.paidEpisodeId}`;

const CREATOR_ACCESS = "Open to you as its author";

/** The image the viewer lays out for the paid episode's first page. */
const paidFirstPage = (page: Page) =>
  episodePageImage(page, SEED_TENANT.series.paidEpisodeTitle, 1);

const endPage = (page: Page) =>
  page.getByRole("region", { exact: true, name: "The end" });

/**
 * What the storefront shows the author of `Seed Series 001` on their own
 * episodes. The account holds no purchase or ticket, so the credit is the only
 * thing that opens the priced episode to it.
 */
test.describe("web-storefront creator's own episode", () => {
  test.beforeAll(() => {
    applyScenarioSql(CREATOR_READER_SCENARIO);
  });

  test("the author reads their own paid episode as its author, without buying it", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      CREATOR_READER,
      paidEpisodePath,
      WEB_STOREFRONT_BASE_URL
    );

    await expect(paidFirstPage(page)).toBeVisible();
    await expect(page.getByText(CREATOR_ACCESS)).toBeVisible();
    await expect(
      page
        .locator("header", { has: page.getByRole("heading", { level: 1 }) })
        .getByText(/^¥/u)
    ).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Buy\b/u })).toHaveCount(0);
  });

  test("the series page marks the author's own paid episode, and quotes them no price for it", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      CREATOR_READER,
      `/series/${SEED_TENANT.series.publicId}`,
      WEB_STOREFRONT_BASE_URL
    );

    const row = page
      .getByRole("listitem")
      .filter({ hasText: SEED_TENANT.series.paidEpisodeTitle });

    await expect(row.getByText(CREATOR_ACCESS)).toBeVisible();
    await expect(row.getByText(/^¥/u)).toHaveCount(0);
  });

  test("a reader who bought the episode is not told they are its author", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      SEED_MEMBER,
      paidEpisodePath,
      WEB_STOREFRONT_BASE_URL
    );

    await expect(paidFirstPage(page)).toBeVisible();
    // The page says why the episode is open in one place, which streams in
    // apart from the viewer. Once it says how long, it has given its answer.
    await expect(page.getByText("Purchased", { exact: true })).toBeVisible();
    await expect(page.getByText("Readable with no expiry")).toBeVisible();
    await expect(page.getByText(CREATOR_ACCESS)).toHaveCount(0);
  });

  test("the author is not offered a reaction to their own free episode", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      CREATOR_READER,
      VIEWER_EPISODE_PATH,
      WEB_STOREFRONT_BASE_URL
    );

    const nextEpisode = endPage(page).getByRole("link", {
      exact: true,
      name: "Next episode",
    });

    expect(
      await turnToEndPage(page, nextEpisode),
      "the page after the last one was reached"
    ).toBe(true);
    // Every island on the end page streams behind a skeleton, so the page has
    // settled once none is left, and an absent control is then an answer.
    await expect(endPage(page).locator('[class*="animate-pulse"]')).toHaveCount(
      0
    );
    await expect(
      endPage(page).getByRole("button", { name: /React to this episode/u })
    ).toHaveCount(0);
    await expect(page.getByText(CREATOR_ACCESS)).toHaveCount(0);
  });
});
