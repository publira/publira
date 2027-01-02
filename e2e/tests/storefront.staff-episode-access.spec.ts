import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { applyScenarioSql } from "../src/db";
import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import { SEED_MEMBER } from "../src/scenarios/seed-users";
import {
  STAFF_READER_EDITOR,
  STAFF_READER_MEMBER,
  STAFF_READER_SCENARIO,
} from "../src/scenarios/staff-reader";
import { signInAsMember } from "../src/storefront";
import { WEB_STOREFRONT_BASE_URL } from "../src/urls";
import { episodePageImage, lockedMessage } from "../src/viewer";

const paidEpisodePath = `/series/${SEED_TENANT.series.publicId}/episodes/${SEED_TENANT.series.paidEpisodeId}`;

const STAFF_ACCESS =
  "Open to you through your staff role. Readers see a purchase prompt here.";

/** What buying the episode gives, under its title. */
const READING_PERIOD = "If purchased, readable for 72 hours";

/** The image the viewer lays out for the paid episode's first page. */
const paidFirstPage = (page: Page) =>
  episodePageImage(page, SEED_TENANT.series.paidEpisodeTitle, 1);

/**
 * What the storefront shows on the priced `Seed Episode 001-10` to a member of
 * the tenant's staff, who holds no purchase or ticket, beside a reader who
 * bought it and one who holds nothing.
 */
test.describe("web-storefront staff episode access", () => {
  test.beforeAll(() => {
    applyScenarioSql(STAFF_READER_SCENARIO);
  });

  test("a member of staff reads the paid episode and is told it is open through their role", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      STAFF_READER_EDITOR,
      paidEpisodePath,
      WEB_STOREFRONT_BASE_URL
    );

    await expect(paidFirstPage(page)).toBeVisible();
    await expect(page.getByText(STAFF_ACCESS)).toBeVisible();
    await expect(lockedMessage(page)).toHaveCount(0);
  });

  test("a reader who bought the episode reads it without the staff notice", async ({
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
    await expect(page.getByText(STAFF_ACCESS)).toHaveCount(0);
    await expect(page.getByText(READING_PERIOD)).toHaveCount(0);
  });

  test("a reader with no grant meets the gate", async ({ page }) => {
    await signInAsMember(
      page,
      STAFF_READER_MEMBER,
      paidEpisodePath,
      WEB_STOREFRONT_BASE_URL
    );
    // Nothing takes the staff notice's place for this reader, so no element
    // says its boundary has resolved. A document's `load` event does: it waits
    // for the whole streamed response, which a navigation in the app does not.
    await page.reload();

    await expect(lockedMessage(page)).toBeVisible();
    await expect(page.getByText(READING_PERIOD)).toBeVisible();
    await expect(paidFirstPage(page)).toHaveCount(0);
    await expect(page.getByText(STAFF_ACCESS)).toHaveCount(0);
  });
});
