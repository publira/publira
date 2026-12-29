import path from "node:path";

import { expect, test } from "@playwright/test";

import {
  createEpisodeViaUi,
  createSeriesViaUi,
  episodeFormFields,
  signInAsSeedAdmin,
} from "../src/admin";
import { deleteSeriesByPublicIds } from "../src/db";
import { attachFiles, fillField } from "../src/forms";
import { noisePng } from "../src/page-archive";
import { uniqueSuffix } from "../src/unique-suffix";
import { WEB_ADMIN_BASE_URL } from "../src/urls";

/** Pages in the formats the image processing service reads. */
const SERVICE_FORMAT_PAGES = [
  "pq-10bit.heic",
  "hlg-10bit.avif",
  "pq-10bit.jxl",
].map((name) =>
  path.join(import.meta.dirname, "../../crates/image-codec/fixtures/hdr", name)
);

/** An image `src` naming the image at `imagePath`, whatever media token follows. */
const showing = (imagePath: string) => new RegExp(`^${imagePath}\\?`, "u");

/**
 * What an editor changes on an episode after it was created: its title, its
 * price, reading period, rental, and preview pages, and one page at a time. The replacing image is larger than a Server Action body
 * is allowed to be, so it going through shows the page travels outside one.
 */
test.describe("admin episode editing", () => {
  let createdSeriesIds: string[] = [];

  test.beforeEach(async ({ page }) => {
    createdSeriesIds = [];
    await signInAsSeedAdmin(page);
  });

  test.afterEach(() => {
    deleteSeriesByPublicIds(createdSeriesIds);
    createdSeriesIds = [];
  });

  test("renames the episode, and replaces and deletes its pages", async ({
    page,
  }) => {
    // Storing the pages and their variants takes a while.
    test.setTimeout(180_000);

    const suffix = uniqueSuffix();

    const seriesId = await createSeriesViaUi(page, {
      synopsis: `E2E episode editing synopsis ${suffix}`,
      title: `E2E Episode Editing Series ${suffix}`,
    });

    createdSeriesIds.push(seriesId);

    const episodeId = await createEpisodeViaUi(page, {
      seriesPublicId: seriesId,
      title: `E2E Episode Editing ${suffix}`,
    });

    const editPath = `${WEB_ADMIN_BASE_URL}/series/${seriesId}/episodes/${episodeId}`;

    await page.goto(editPath);
    // Above the heading, and as the target of the page upload form.
    await expect(
      page.getByText(
        `E2E Episode Editing Series ${suffix} › E2E Episode Editing ${suffix}`
      )
    ).toHaveCount(2);
    await attachFiles(
      page.locator('input[name="pages"]'),
      [1, 2, 3].map((number) => ({
        buffer: noisePng(240, 320),
        mimeType: "image/png",
        name: `page-${number}.png`,
      })),
      page.getByText("page-3.png")
    );
    await page.getByRole("button", { name: "Add page images" }).click();
    await expect(page.getByText("Page images added.")).toBeVisible({
      timeout: 60_000,
    });

    const pages = page.getByRole("list", {
      exact: true,
      name: "Registered page images",
    });

    const pageImage = (position: number) =>
      pages.getByRole("img", { exact: true, name: `Page ${position}` });

    await expect(pages.getByRole("listitem")).toHaveCount(3);

    /**
     * The image a page shows, by its path: the query carries a media token
     * that is signed again on every read.
     */
    const imagePath = async (position: number): Promise<string> => {
      const src = (await pageImage(position).getAttribute("src")) ?? "";

      return src.split("?")[0] ?? "";
    };

    // The title.
    const renamed = `E2E Episode Editing Renamed ${suffix}`;
    await fillField(page.getByRole("textbox", { name: "Title" }), renamed);
    await page.getByRole("button", { name: "Update title" }).click();
    await expect(page.getByText("Title updated.")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(
      renamed
    );

    // A title typed and not saved survives a reload, and discarding it puts
    // the saved one back.
    await fillField(
      page.getByRole("textbox", { name: "Title" }),
      `E2E Episode Editing Unsaved ${suffix}`
    );
    await expect(
      page.getByText(
        "Not saved. Kept in this browser until you update the title or discard the changes."
      )
    ).toBeVisible();
    await page.reload();
    await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(
      `E2E Episode Editing Unsaved ${suffix}`
    );
    await expect(
      page.getByText(
        "Restored the title you had not saved. It is not saved until you update the title."
      )
    ).toBeVisible();
    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(
      renamed
    );
    await expect(page.getByText("Saved.", { exact: true })).toBeVisible();

    // Replacing the second page leaves the first and the third where they
    // were. 2000x1900 RGB noise is about 11 MB, which no compression shrinks.
    const [firstBefore, secondBefore, thirdBefore] = await Promise.all(
      [1, 2, 3].map(imagePath)
    );

    await page.getByRole("button", { name: "Replace page 2" }).click();
    const replaceDialog = page.getByRole("dialog", { name: "Replace page 2" });
    await replaceDialog.getByLabel(/New page image/u).setInputFiles({
      buffer: noisePng(2000, 1900),
      mimeType: "image/png",
      name: "page-2-fixed.png",
    });
    await replaceDialog.getByRole("button", { name: "Replace page" }).click();
    await expect(page.getByText("Page replaced.")).toBeVisible({
      timeout: 60_000,
    });
    await expect(replaceDialog).toBeHidden();
    await expect(pages.getByRole("listitem")).toHaveCount(3);
    await expect(pageImage(2)).not.toHaveAttribute(
      "src",
      showing(secondBefore)
    );
    await expect(pageImage(1)).toHaveAttribute("src", showing(firstBefore));
    await expect(pageImage(3)).toHaveAttribute("src", showing(thirdBefore));
    const secondAfter = await imagePath(2);

    // Deleting the first page moves the others up one place.
    await page.getByRole("button", { name: "Delete page 1" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { exact: true, name: "Delete page" })
      .click();
    await expect(page.getByText("Page deleted.")).toBeVisible();
    await expect(pages.getByRole("listitem")).toHaveCount(2);
    await expect(pageImage(1)).toHaveAttribute("src", showing(secondAfter));
    await expect(pageImage(2)).toHaveAttribute("src", showing(thirdBefore));

    // The episode list names the episode by its new title.
    await page.goto(`${WEB_ADMIN_BASE_URL}/series/${seriesId}/episodes`);
    await expect(
      page.getByRole("checkbox", { exact: true, name: `Select ${renamed}` })
    ).toBeVisible();
  });

  test("takes a HEIC, an AVIF, and a JPEG XL as pages and as a page's replacement", async ({
    page,
  }) => {
    test.setTimeout(180_000);

    const suffix = uniqueSuffix();

    const seriesId = await createSeriesViaUi(page, {
      synopsis: `E2E page formats synopsis ${suffix}`,
      title: `E2E Page Formats Series ${suffix}`,
    });

    createdSeriesIds.push(seriesId);

    const episodeId = await createEpisodeViaUi(page, {
      seriesPublicId: seriesId,
      title: `E2E Page Formats ${suffix}`,
    });

    await page.goto(
      `${WEB_ADMIN_BASE_URL}/series/${seriesId}/episodes/${episodeId}`
    );
    await attachFiles(
      page.locator('input[name="pages"]'),
      SERVICE_FORMAT_PAGES,
      page.getByText("pq-10bit.jxl")
    );
    await page.getByRole("button", { name: "Add page images" }).click();
    await expect(page.getByText("Page images added.")).toBeVisible({
      timeout: 60_000,
    });

    const pages = page.getByRole("list", {
      exact: true,
      name: "Registered page images",
    });

    await expect(pages.getByRole("listitem")).toHaveCount(3);

    const first = pages.getByRole("img", { exact: true, name: "Page 1" });
    const src = (await first.getAttribute("src")) ?? "";
    const [before = ""] = src.split("?");

    await page.getByRole("button", { name: "Replace page 1" }).click();
    const dialog = page.getByRole("dialog", { name: "Replace page 1" });
    await dialog
      .getByLabel(/New page image/u)
      .setInputFiles(SERVICE_FORMAT_PAGES.slice(2));
    await dialog.getByRole("button", { name: "Replace page" }).click();
    await expect(page.getByText("Page replaced.")).toBeVisible({
      timeout: 60_000,
    });
    await expect(first).not.toHaveAttribute("src", showing(before));
  });

  test("changes the price, reading period, and rental the episode is sold on", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();

    const seriesId = await createSeriesViaUi(page, {
      synopsis: `E2E episode pricing synopsis ${suffix}`,
      title: `E2E Episode Pricing Series ${suffix}`,
    });

    createdSeriesIds.push(seriesId);

    const episodeId = await createEpisodeViaUi(page, {
      price: 100,
      readingPeriodHours: 72,
      seriesPublicId: seriesId,
      title: `E2E Episode Pricing ${suffix}`,
    });

    const fields = episodeFormFields(page);

    const save = page.getByRole("button", {
      name: "Update price and reading period",
    });

    await expect(fields.price).toHaveValue("100");
    await expect(fields.readingPeriodHours).toHaveValue("72");
    await expect(fields.rentalPrice).toHaveValue("");

    // A rental that costs as much as the permanent copy is refused on the
    // form, and nothing is saved.
    await fillField(fields.price, "120");
    await fillField(fields.readingPeriodHours, "0");
    await fillField(fields.rentalPrice, "120");
    await fillField(fields.rentalPeriodHours, "48");
    await save.click();
    await expect(
      page.getByText(
        "Rental price must be lower than the price. A free episode cannot be rented."
      )
    ).toBeVisible();

    await fillField(fields.rentalPrice, "80");
    await save.click();
    await expect(
      page.getByText("Price and reading period updated.")
    ).toBeVisible();
    // The redirect carries `?pricing_updated=1`, but the toast that query
    // raises also removes it, so by the time the toast is visible the query
    // may be gone: only the path says where the save landed.
    await expect(page).toHaveURL(
      (url) => url.pathname === `/series/${seriesId}/episodes/${episodeId}`
    );

    // A reload reads both prices back from the server.
    await page.reload();
    await expect(fields.price).toHaveValue("120");
    await expect(fields.readingPeriodHours).toHaveValue("0");
    await expect(fields.rentalPrice).toHaveValue("80");
    await expect(fields.rentalPeriodHours).toHaveValue("48");

    // The episode list prices the episode at what it was changed to.
    await page.goto(`${WEB_ADMIN_BASE_URL}/series/${seriesId}/episodes`);
    await expect(page.getByText("Status: Draft / Price: ¥120")).toBeVisible();
  });

  test("opens the first pages of a priced episode as a preview", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();

    const seriesId = await createSeriesViaUi(page, {
      synopsis: `E2E episode preview pages synopsis ${suffix}`,
      title: `E2E Episode Preview Pages Series ${suffix}`,
    });

    createdSeriesIds.push(seriesId);

    const episodeId = await createEpisodeViaUi(page, {
      price: 100,
      seriesPublicId: seriesId,
      title: `E2E Episode Preview Pages ${suffix}`,
    });

    const fields = episodeFormFields(page);

    const save = page.getByRole("button", {
      name: "Update price and reading period",
    });

    await expect(fields.previewPageCount).toHaveValue("0");

    // A negative count is refused on the field before anything is sent.
    await fillField(fields.previewPageCount, "-1");
    await expect(fields.previewPageCount).toHaveJSProperty(
      "validationMessage",
      "Preview pages must be a whole number, 0 or more."
    );

    // The episode has no pages yet, which the count is allowed to run ahead of.
    await fillField(fields.previewPageCount, "3");
    await expect(
      page.getByText(
        "The episode has no pages yet. Pages open as they are added, up to this number."
      )
    ).toBeVisible();
    await save.click();
    await expect(
      page.getByText("Price and reading period updated.")
    ).toBeVisible();
    await expect(page).toHaveURL(
      (url) => url.pathname === `/series/${seriesId}/episodes/${episodeId}`
    );

    // A reload reads the count back from GetEpisode.
    await page.reload();
    await expect(fields.previewPageCount).toHaveValue("3");

    await page.goto(`${WEB_ADMIN_BASE_URL}/series/${seriesId}/episodes`);
    await expect(page.getByText("Preview: 3")).toBeVisible();

    // Making the episode free takes the field away and stores no preview.
    await page.goto(
      `${WEB_ADMIN_BASE_URL}/series/${seriesId}/episodes/${episodeId}`
    );
    await fillField(fields.price, "0");
    await expect(fields.previewPageCount).toBeHidden();
    await expect(
      page.getByText(
        "A free episode opens all its pages, so it needs no preview pages."
      )
    ).toBeVisible();
    await save.click();
    await expect(
      page.getByText("Price and reading period updated.")
    ).toBeVisible();

    // The form starts again from what was stored, so pricing the episode once
    // more offers the field at the count the free save left: none.
    await fillField(fields.price, "100");
    await expect(fields.previewPageCount).toHaveValue("0");
  });
});
