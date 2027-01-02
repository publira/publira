import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { quoteSqlLiteral, runSql } from "../src/db";
import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import {
  VIEWER_EPISODE_ID,
  VIEWER_EPISODE_TITLE,
} from "../src/scenarios/viewer-pages";
import { openStorefrontUserMenu, signInAsMember } from "../src/storefront";
import { storefrontPath } from "../src/urls";

/**
 * A reader of this suite's own, because clearing a history takes the reads
 * every other suite signed in as the same reader would be asserting.
 */
const READER = {
  email: "reading-history@example.com",
  password: "memberpass",
  publicId: "RdhsMMBRAAA1",
} as const;

const FINISHED_SERIES_PATH = `/series/${SEED_TENANT.series.publicId}`;

/** An episode of another series, which the reader stopped partway through. */
const STARTED_EPISODE_ID = "SeedEPSDAA11";
const STARTED_EPISODE_TITLE = "Seed Episode 002-01";
const STARTED_SERIES_PATH = "/series/SeedSERSAAA2";

const deleteReader = (): void => {
  runSql(`
    DELETE FROM users WHERE public_id = ${quoteSqlLiteral(READER.publicId)};
  `);
};

/** The reader, with one episode finished and another left partway. */
const createReader = (): void => {
  deleteReader();
  runSql(`
    BEGIN;
    INSERT INTO users (
      id, tenant_id, public_id, email, password_hash, name, status, email_verified_at
    )
    SELECT
      '018f11a0-0002-7000-8000-0000000000a1'::uuid,
      t.id,
      ${quoteSqlLiteral(READER.publicId)},
      ${quoteSqlLiteral(READER.email)},
      '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
      'History Reader',
      'active',
      NOW()
    FROM tenants t
    WHERE t.public_id = ${quoteSqlLiteral(SEED_TENANT.publicId)};
    INSERT INTO episode_reads (id, tenant_id, user_id, episode_id, read_at)
    SELECT
      '018f11a0-0002-7000-8000-0000000000a2'::uuid, u.tenant_id, u.id, e.id, NOW()
    FROM users u
      JOIN episodes e ON e.tenant_id = u.tenant_id
    WHERE u.public_id = ${quoteSqlLiteral(READER.publicId)}
      AND e.public_id = ${quoteSqlLiteral(VIEWER_EPISODE_ID)};
    INSERT INTO episode_reading_positions (
      tenant_id, user_id, episode_id, page_index, page_count
    )
    SELECT u.tenant_id, u.id, e.id, 1, 6
    FROM users u
      JOIN episodes e ON e.tenant_id = u.tenant_id
    WHERE u.public_id = ${quoteSqlLiteral(READER.publicId)}
      AND e.public_id = ${quoteSqlLiteral(STARTED_EPISODE_ID)};
    COMMIT;
  `);
};

const readingHistory = (page: Page) =>
  page.getByRole("region", { name: "Reading history" });

const historyEntry = (page: Page, title: string) =>
  readingHistory(page).getByRole("link", { name: title });

const removeButton = (page: Page, title: string) =>
  readingHistory(page).getByRole("button", {
    name: new RegExp(`^Remove #\\d+ ${title} from your reading history$`, "u"),
  });

const continueReadingEntry = (page: Page) =>
  page
    .getByRole("region", { name: "Continue reading" })
    .locator(`a[href^="${storefrontPath(STARTED_SERIES_PATH)}/"]`);

const finishedMark = (page: Page) =>
  page
    .getByRole("listitem")
    .filter({ hasText: VIEWER_EPISODE_TITLE })
    .getByText("Finished");

test.describe("web-storefront reading history", () => {
  test.beforeEach(createReader);

  test.afterAll(deleteReader);

  test("an episode removed from the history leaves My Page, Home, and its series page", async ({
    page,
  }) => {
    await signInAsMember(page, READER, "/");
    await expect(continueReadingEntry(page)).toBeVisible();

    // A client-side navigation there and back, so that Home would show what
    // the browser kept if the removal had not dropped it.
    await openStorefrontUserMenu(page);
    await page.getByRole("menuitem", { name: "My Page" }).click();
    await removeButton(page, STARTED_EPISODE_TITLE).press("Enter");
    await expect(historyEntry(page, STARTED_EPISODE_TITLE)).toHaveCount(0);
    await expect(historyEntry(page, VIEWER_EPISODE_TITLE)).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("main")).toBeVisible();
    await expect(continueReadingEntry(page)).toHaveCount(0);

    await page.goto(storefrontPath(FINISHED_SERIES_PATH));
    await expect(finishedMark(page)).toBeVisible();
    await page.goto(storefrontPath("/my"));
    await removeButton(page, VIEWER_EPISODE_TITLE).press("Enter");
    await expect(
      readingHistory(page).getByText("No reading history yet")
    ).toBeVisible();

    await page.goto(storefrontPath(FINISHED_SERIES_PATH));
    await expect(
      page.getByRole("link", { name: "Read from episode 1" })
    ).toBeVisible();
    await expect(finishedMark(page)).toHaveCount(0);
  });

  test("clearing the history asks first, and leaves it empty", async ({
    page,
  }) => {
    await signInAsMember(page, READER, "/my");
    await expect(historyEntry(page, STARTED_EPISODE_TITLE)).toBeVisible();
    await expect(historyEntry(page, VIEWER_EPISODE_TITLE)).toBeVisible();

    const clear = readingHistory(page).getByRole("button", {
      name: "Clear history",
    });

    const dialog = page.getByRole("alertdialog", {
      name: "Clear your reading history?",
    });

    await clear.press("Enter");
    await dialog.getByRole("button", { name: "Cancel" }).press("Enter");
    await expect(dialog).toBeHidden();
    await expect(historyEntry(page, VIEWER_EPISODE_TITLE)).toBeVisible();

    await clear.press("Enter");
    await dialog.getByRole("button", { name: "Clear history" }).press("Enter");

    await expect(
      readingHistory(page).getByText("No reading history yet")
    ).toBeVisible();
    await expect(readingHistory(page).getByRole("listitem")).toHaveCount(0);
    await expect(clear).toHaveCount(0);
  });
});
