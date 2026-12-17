import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  createLabelViaUi,
  createSeriesViaUi,
  formMessage,
  labelFormFields,
  seriesFormFields,
  signInAsSeedAdmin,
} from "../src/admin";
import { deleteLabelsByPublicIds, deleteSeriesByPublicIds } from "../src/db";
import { fillField } from "../src/forms";
import { uniqueSuffix } from "../src/scenarios/admin-publish";
import { EYE_CATCH_SOURCE_FIXTURE } from "../src/scenarios/eye-catch";
import { WEB_ADMIN_BASE_URL } from "../src/urls";

const adminUrl = (pathname: string): string =>
  `${WEB_ADMIN_BASE_URL}${pathname}`;

/** Uploading a whole eye-catch crops and encodes twelve images. */
const EYE_CATCH_SAVE_TIMEOUT = 60_000;

/** Submit one image as the whole eye-catch from the tab `page` is on. */
const submitEyeCatch = async (page: Page): Promise<void> => {
  await page
    .locator('input[name="eye_catch_image"]')
    .setInputFiles(EYE_CATCH_SOURCE_FIXTURE);
  await page.getByRole("button", { name: "Update cover image" }).click();
};

/** Save the title on a series' basic tab, open in `page`. */
const saveSeriesTitle = async (page: Page, title: string): Promise<void> => {
  await fillField(seriesFormFields(page).title, title);
  await page.getByRole("button", { name: "Update series" }).click();
};

/**
 * Two editors — or one editor in two browser tabs — working on the same series
 * or label. A save from a screen opened before the other's save must not put
 * back what that screen was rendered with.
 */
test.describe("saves of the same record from two tabs", () => {
  let createdSeriesIds: string[] = [];
  let createdLabelIds: string[] = [];

  test.beforeEach(async ({ page }) => {
    createdSeriesIds = [];
    createdLabelIds = [];
    await signInAsSeedAdmin(page);
  });

  test.afterEach(() => {
    deleteSeriesByPublicIds(createdSeriesIds);
    deleteLabelsByPublicIds(createdLabelIds);
    createdSeriesIds = [];
    createdLabelIds = [];
  });

  test("a series' cover image saved from a tab opened earlier keeps the title saved since", async ({
    page,
  }) => {
    const title = `E2E Concurrent Series ${uniqueSuffix()}`;

    const publicId = await createSeriesViaUi(page, {
      synopsis: "A series two tabs edit at once.",
      title,
    });

    createdSeriesIds.push(publicId);

    await page.goto(adminUrl(`/series/${publicId}?tab=eye-catch`));

    const basics = await page.context().newPage();
    await basics.goto(adminUrl(`/series/${publicId}`));
    const renamed = `${title} (renamed)`;
    await saveSeriesTitle(basics, renamed);
    await expect(basics.getByText("Series updated.")).toBeVisible({
      timeout: 30_000,
    });

    await submitEyeCatch(page);
    await expect(
      page.getByRole("dialog", { name: "Cover image updated." })
    ).toBeVisible({ timeout: EYE_CATCH_SAVE_TIMEOUT });

    await basics.goto(adminUrl(`/series/${publicId}`));
    await expect(seriesFormFields(basics).title).toHaveValue(renamed);
  });

  test("a series' basics saved from a tab opened before another save are refused and change nothing", async ({
    page,
  }) => {
    const title = `E2E Stale Series ${uniqueSuffix()}`;

    const publicId = await createSeriesViaUi(page, {
      synopsis: "A series two tabs edit at once.",
      title,
    });

    createdSeriesIds.push(publicId);

    await page.goto(adminUrl(`/series/${publicId}`));
    await expect(seriesFormFields(page).title).toHaveValue(title);

    const other = await page.context().newPage();
    await other.goto(adminUrl(`/series/${publicId}`));
    const savedFirst = `${title} (saved first)`;
    await saveSeriesTitle(other, savedFirst);
    await expect(other.getByText("Series updated.")).toBeVisible({
      timeout: 30_000,
    });

    await saveSeriesTitle(page, `${title} (from the stale tab)`);
    await expect(formMessage(page)).toContainText(
      "This series changed elsewhere while this page was open",
      { timeout: 30_000 }
    );
    // The refusal reads the series again, and the form follows it rather
    // than keeping what was typed, which a second save would otherwise send
    // with the revision that passes.
    await expect(seriesFormFields(page).title).toHaveValue(savedFirst);

    await page.reload();
    await expect(seriesFormFields(page).title).toHaveValue(savedFirst);
  });

  test("a label's eye-catch saved from a tab opened earlier keeps the name saved since", async ({
    page,
  }) => {
    const name = `E2E Concurrent Label ${uniqueSuffix()}`;
    const publicId = await createLabelViaUi(page, name);
    createdLabelIds.push(publicId);

    await page.goto(adminUrl(`/labels/${publicId}?tab=eye-catch`));

    const basics = await page.context().newPage();
    await basics.goto(adminUrl(`/labels/${publicId}`));
    const renamed = `${name} (renamed)`;
    await fillField(labelFormFields(basics).name, renamed);
    await basics.getByRole("button", { name: "Update label" }).click();
    await expect(formMessage(basics)).toContainText("Label updated.");

    await submitEyeCatch(page);
    await expect(formMessage(page)).toContainText("Cover image updated.", {
      timeout: EYE_CATCH_SAVE_TIMEOUT,
    });

    await basics.goto(adminUrl(`/labels/${publicId}`));
    await expect(labelFormFields(basics).name).toHaveValue(renamed);
  });
});
