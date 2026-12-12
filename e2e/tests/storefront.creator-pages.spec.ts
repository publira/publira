import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { applyScenarioSql, runSql } from "../src/db";
import { revalidateStorefrontTags, tenantSiteTag } from "../src/revalidate";
import { SEED_TENANT_ID } from "../src/scenarios/auth";
import {
  CREATOR_PAGES_AUTHORS,
  CREATOR_PAGES_COMMENTS,
  CREATOR_PAGES_DECEMBER,
  CREATOR_PAGES_OTHER_AUTHORS_COMMENT,
  CREATOR_PAGES_OTHER_AUTHORS_SERIES,
  CREATOR_PAGES_SCENARIO,
  CREATOR_PAGES_UNLINKED_AUTHOR,
} from "../src/scenarios/creator-pages";
import { CREATOR_READER } from "../src/scenarios/creator-reader";
import { SEED_MEMBER } from "../src/scenarios/member-announcements";
import { signInAsMember } from "../src/storefront";
import { WEB_STOREFRONT_BASE_URL } from "../src/urls";

const [FIRST_AUTHOR, SECOND_AUTHOR] = CREATOR_PAGES_AUTHORS;

const AUTHOR_PAGES_LINK = "Your author pages";

const authorPath = (id: string) => `/my/creators/${id}`;

const statementPathOf = (id: string) =>
  `${authorPath(id)}/statements/${CREATOR_PAGES_DECEMBER.period}`;

const statementPath = statementPathOf(FIRST_AUTHOR.id);

/** The Route Handler the statement's **Download CSV** link points at. */
const statementCsvUrl = (id: string) =>
  `${WEB_STOREFRONT_BASE_URL}/api/v1/my/creators/${id}/statements/${CREATOR_PAGES_DECEMBER.period}/csv?locale=en`;

/**
 * The status the statement CSV answers the signed-in browser with, without
 * following a redirect: a refusal has to be the 404 itself, not a sign-in
 * screen the request was sent on to.
 */
const statementCsvStatus = async (page: Page, id: string) => {
  const response = await page.request.get(statementCsvUrl(id), {
    maxRedirects: 0,
  });

  return response.status();
};

const expectNotFound = async (page: Page, path: string) => {
  await page.goto(`${WEB_STOREFRONT_BASE_URL}${path}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Page not found" })
  ).toBeVisible();
};

const commentsPath = `${authorPath(FIRST_AUTHOR.id)}/comments`;

/** Whether the tenant shows its Authors their sales, written straight to Postgres. */
const showSales = (shown: boolean) => {
  runSql(
    `UPDATE tenant_config SET creator_pages_show_sales = ${shown} WHERE tenant_id = '${SEED_TENANT_ID}'`
  );
};

const statementsSection = (page: Page) =>
  page.getByRole("region", { name: "Closed statements" });

/**
 * The text of every body row of the statement's lines, which is all the page
 * says about the month beyond its totals.
 */
const lineRows = (page: Page) =>
  page
    .getByRole("table")
    .getByRole("row")
    .filter({ hasNot: page.getByRole("columnheader") });

/**
 * What a reader linked to Authors reads of them from My Page: each Author's
 * figures, the closed months with the lines that name them, the download of
 * those lines, and the comments on their episodes. Another Author's page,
 * statement, and download are not found, for a linked reader and an unlinked
 * one alike. The pages and the sales are tenant settings, so the suite
 * applies them itself and runs in order.
 */
test.describe.configure({ mode: "serial" });

test.describe("web-storefront Author pages", () => {
  test.beforeAll(async () => {
    applyScenarioSql(CREATOR_PAGES_SCENARIO);
    // The scenario turns the pages on with a write no app saw, and My Page
    // reads the setting from the tenant read the storefront keeps.
    await revalidateStorefrontTags([tenantSiteTag(SEED_TENANT_ID)]);
  });

  test.afterAll(() => {
    showSales(true);
  });

  test("My Page leads a linked reader to the first Author, with a tab for the second", async ({
    page,
  }) => {
    await signInAsMember(page, CREATOR_READER, "/my", WEB_STOREFRONT_BASE_URL);

    // Revalidation marks the tenant read stale rather than dropping it, so
    // the link may take another load to appear.
    await expect(async () => {
      await page.reload();
      await expect(
        page.getByRole("link", { name: AUTHOR_PAGES_LINK })
      ).toBeVisible({ timeout: 2000 });
    }).toPass();

    await page.getByRole("link", { name: AUTHOR_PAGES_LINK }).click();
    await page.waitForURL(`**${authorPath(FIRST_AUTHOR.id)}`);

    await expect(
      page.getByRole("heading", { level: 1, name: FIRST_AUTHOR.name })
    ).toBeVisible();
    const tabs = page.getByRole("navigation", { name: "Your authors" });
    await expect(
      tabs.getByRole("link", { name: FIRST_AUTHOR.name })
    ).toHaveAttribute("aria-current", "page");

    await expect(page.getByRole("term")).toHaveText([
      "Followers",
      "Member views",
      "Completions",
      "Read-through rate",
    ]);
    await expect(
      page.getByRole("region", { name: "Episodes" }).getByRole("link", {
        name: "Seed Episode 001-10",
      })
    ).toBeVisible();

    await tabs.getByRole("link", { name: SECOND_AUTHOR.name }).click();
    await page.waitForURL(`**${authorPath(SECOND_AUTHOR.id)}`);
    await expect(
      page.getByRole("heading", { level: 1, name: SECOND_AUTHOR.name })
    ).toBeVisible();
  });

  test("a closed month lists only the lines naming the Author, and downloads them", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      CREATOR_READER,
      authorPath(FIRST_AUTHOR.id),
      WEB_STOREFRONT_BASE_URL
    );

    const months = statementsSection(page);
    await expect(
      months.getByRole("link", { name: "November 2025" })
    ).toBeVisible();
    await months
      .getByRole("link", { name: CREATOR_PAGES_DECEMBER.label })
      .click();
    await page.waitForURL(`**${statementPath}`);

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: `${CREATOR_PAGES_DECEMBER.label} statement`,
      })
    ).toBeVisible();
    await expect(page.getByRole("definition")).toHaveText([
      CREATOR_PAGES_DECEMBER.sales,
      CREATOR_PAGES_DECEMBER.gross,
      "¥0",
      CREATOR_PAGES_DECEMBER.payout,
    ]);

    const rows = lineRows(page);
    await expect(rows).toHaveCount(3);

    const tipLabel = (row: number) =>
      rows.nth(row).getByText(CREATOR_PAGES_DECEMBER.tip, { exact: true });

    await expect(tipLabel(0)).toHaveCount(0);
    await expect(tipLabel(1)).toBeVisible();
    await expect(rows.nth(2)).toContainText(CREATOR_PAGES_DECEMBER.adjustment);

    await expect(page.getByRole("table")).not.toContainText(
      new RegExp(CREATOR_PAGES_OTHER_AUTHORS_SERIES.join("|"), "u")
    );

    const downloading = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download CSV" }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe(CREATOR_PAGES_DECEMBER.fileName);
    const csv = await readFile(await download.path(), "utf-8");
    const [header, ...body] = csv.split("\r\n").filter((row) => row !== "");
    expect(header).toBe(
      "\uFEFFperiod,role_name,series_id,series_title,episode_id,episode_title,sale_count,gross_amount,refunded_amount,share_percent,payout_amount,currency,adjusted_period,source"
    );
    expect(body).toEqual(CREATOR_PAGES_DECEMBER.csvRows);
  });

  test("the comments on the Author's episodes read newest first, the reader's own badged, and open their episode", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      CREATOR_READER,
      authorPath(FIRST_AUTHOR.id),
      WEB_STOREFRONT_BASE_URL
    );

    await page.getByRole("link", { exact: true, name: "Comments" }).click();
    await page.waitForURL(`**${commentsPath}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Comments" })
    ).toBeVisible();

    const [own, members] = CREATOR_PAGES_COMMENTS;
    const rows = page.getByRole("main").getByRole("listitem");
    await expect(rows).toHaveCount(CREATOR_PAGES_COMMENTS.length);

    await expect(rows.nth(0)).toContainText(own.body);
    await expect(
      rows.nth(0).getByRole("link", { name: own.author })
    ).toBeVisible();
    await expect(
      rows.nth(0).getByText("Author", { exact: true })
    ).toBeVisible();

    await expect(rows.nth(1)).toContainText(members.body);
    await expect(rows.nth(1)).toContainText(members.author);
    await expect(rows.nth(1).getByText("Author", { exact: true })).toHaveCount(
      0
    );

    await expect(page.getByRole("main")).not.toContainText(
      CREATOR_PAGES_OTHER_AUTHORS_COMMENT
    );

    await rows.nth(1).getByRole("link", { name: members.episodeTitle }).click();
    await page.waitForURL(`**${members.episodePath}`);
  });

  test("a linked reader finds the page, the statement, and the CSV of an Author they are not linked to not found", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      CREATOR_READER,
      authorPath(FIRST_AUTHOR.id),
      WEB_STOREFRONT_BASE_URL
    );
    await expect(
      page.getByRole("navigation", { name: "Your authors" })
    ).not.toContainText(CREATOR_PAGES_UNLINKED_AUTHOR.name);

    // December credits the unlinked Author too, so the month exists for them,
    // and the same request for the reader's own Author is answered.
    expect(await statementCsvStatus(page, FIRST_AUTHOR.id)).toBe(200);
    expect(
      await statementCsvStatus(page, CREATOR_PAGES_UNLINKED_AUTHOR.id)
    ).toBe(404);

    await expectNotFound(page, authorPath(CREATOR_PAGES_UNLINKED_AUTHOR.id));
    await expectNotFound(
      page,
      statementPathOf(CREATOR_PAGES_UNLINKED_AUTHOR.id)
    );
  });

  test("with sales hidden, the pages show no amount and no statement", async ({
    page,
  }) => {
    showSales(false);

    try {
      await signInAsMember(
        page,
        CREATOR_READER,
        authorPath(FIRST_AUTHOR.id),
        WEB_STOREFRONT_BASE_URL
      );

      await expect(
        page.getByRole("heading", { level: 1, name: FIRST_AUTHOR.name })
      ).toBeVisible();
      await expect(
        page.getByRole("region", { name: "Episodes" }).getByRole("link", {
          name: "Seed Episode 001-10",
        })
      ).toBeVisible();
      await expect(
        page.getByRole("columnheader", { name: "Net amount" })
      ).toHaveCount(0);
      await expect(statementsSection(page)).toHaveCount(0);
      await expect(page.getByText("¥")).toHaveCount(0);

      await expectNotFound(page, statementPath);
    } finally {
      showSales(true);
    }
  });

  test("a reader linked to no Author sees no entry, and the pages send them to My Page", async ({
    page,
  }) => {
    await signInAsMember(page, SEED_MEMBER, "/my", WEB_STOREFRONT_BASE_URL);

    await expect(
      page.getByRole("heading", { level: 1, name: "My Page" })
    ).toBeVisible();
    // Every island of the header streams in, so the header has settled once
    // the link beside the one to settings is there.
    await expect(
      page.getByRole("link", { name: "Open settings" })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: AUTHOR_PAGES_LINK })
    ).toHaveCount(0);

    await page.goto(`${WEB_STOREFRONT_BASE_URL}/my/creators`);
    await page.waitForURL((url) => url.pathname.endsWith("/my"));

    await expectNotFound(page, commentsPath);
    await expectNotFound(page, statementPath);
    expect(await statementCsvStatus(page, FIRST_AUTHOR.id)).toBe(404);
  });
});
