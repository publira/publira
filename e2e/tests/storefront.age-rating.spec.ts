import { expect, test } from "@playwright/test";

import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import { storefrontMarkup } from "../src/storefront";
import { storefrontPath } from "../src/urls";

/**
 * Public site age rating confirmation.
 *
 * Rated series and episodes stand behind a client-side gate until the
 * browser confirms the age rating in localStorage. The server renders the
 * gate in the body's place, so the body of a rated series or episode is
 * neither in the markup a first-time visitor is sent nor in their DOM. It is
 * still in the RSC payload the page hydrates from: the gate is a
 * self-declaration, not a way of keeping the body from the browser.
 * Confirming R15 opens R15 only; confirming R18 opens both R15 and R18.
 */
test.describe("web-storefront age rating confirmation", () => {
  test("a first-time visitor sees the R15 confirmation gate and not the series body", async ({
    page,
  }) => {
    await page.goto(
      storefrontPath(`/series/${SEED_TENANT.r15Series.publicId}`)
    );

    await expect(
      page.getByText(`“${SEED_TENANT.r15Series.title}” is rated R15`)
    ).toBeVisible();
    await expect(
      page.getByText("Confirm that you are 15 or older to open this series.")
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "I am 15 or older" })
    ).toBeVisible();

    // Series body is hidden behind the gate.
    await expect(
      page.getByRole("heading", { level: 2, name: "Episodes" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Follow series" })
    ).toHaveCount(0);

    // Confirming R15 opens the series body.
    await page.getByRole("button", { name: "I am 15 or older" }).click();

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: SEED_TENANT.r15Series.title,
      })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "Episodes" })
    ).toBeVisible();
  });

  test("the markup a first-time visitor is sent holds the gate in place of a rated series' body", async ({
    request,
  }) => {
    const series = await storefrontMarkup(
      request,
      `/series/${SEED_TENANT.r15Series.publicId}`
    );

    expect(series).toContain("I am 15 or older");
    expect(series).not.toContain(SEED_TENANT.r15Series.freeEpisodeTitle);

    const episode = await storefrontMarkup(
      request,
      `/series/${SEED_TENANT.r15Series.publicId}/episodes/${SEED_TENANT.r15Series.freeEpisodeId}`
    );

    expect(episode).toContain("I am 15 or older");
    expect(episode).not.toContain('aria-label="Episode body"');
  });

  test("a first-time visitor sees the R15 confirmation gate on an episode and confirming opens it", async ({
    page,
  }) => {
    const episodePath = `/series/${SEED_TENANT.r15Series.publicId}/episodes/${SEED_TENANT.r15Series.freeEpisodeId}`;
    await page.goto(storefrontPath(episodePath));

    await expect(
      page.getByText(`“${SEED_TENANT.r15Series.title}” is rated R15`)
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "I am 15 or older" })
    ).toBeVisible();

    // Episode body and title are hidden behind the gate.
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: new RegExp(SEED_TENANT.r15Series.freeEpisodeTitle, "u"),
      })
    ).toHaveCount(0);

    await page.getByRole("button", { name: "I am 15 or older" }).click();

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: new RegExp(SEED_TENANT.r15Series.freeEpisodeTitle, "u"),
      })
    ).toBeVisible();
  });

  test("confirming R15 opens R15 series but leaves R18 series behind the R18 gate", async ({
    page,
  }) => {
    // Confirm R15 first.
    await page.goto(
      storefrontPath(`/series/${SEED_TENANT.r15Series.publicId}`)
    );
    await page.getByRole("button", { name: "I am 15 or older" }).click();
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: SEED_TENANT.r15Series.title,
      })
    ).toBeVisible();

    // R15 episode is accessible without another prompt.
    await page.goto(
      storefrontPath(
        `/series/${SEED_TENANT.r15Series.publicId}/episodes/${SEED_TENANT.r15Series.freeEpisodeId}`
      )
    );
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: new RegExp(SEED_TENANT.r15Series.freeEpisodeTitle, "u"),
      })
    ).toBeVisible();

    // R18 series still shows the R18 confirmation gate.
    await page.goto(
      storefrontPath(`/series/${SEED_TENANT.r18Series.publicId}`)
    );
    await expect(
      page.getByText(`“${SEED_TENANT.r18Series.title}” is rated R18`)
    ).toBeVisible();
    await expect(
      page.getByText("Confirm that you are 18 or older to open this series.")
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "I am 18 or older" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "Episodes" })
    ).toHaveCount(0);
  });

  test("confirming R18 opens both R18 and R15 series", async ({ page }) => {
    await page.goto(
      storefrontPath(`/series/${SEED_TENANT.r18Series.publicId}`)
    );

    await expect(
      page.getByText(`“${SEED_TENANT.r18Series.title}” is rated R18`)
    ).toBeVisible();
    await page.getByRole("button", { name: "I am 18 or older" }).click();

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: SEED_TENANT.r18Series.title,
      })
    ).toBeVisible();

    // R18 episode is open.
    await page.goto(
      storefrontPath(
        `/series/${SEED_TENANT.r18Series.publicId}/episodes/${SEED_TENANT.r18Series.freeEpisodeId}`
      )
    );
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: new RegExp(SEED_TENANT.r18Series.freeEpisodeTitle, "u"),
      })
    ).toBeVisible();

    // R15 series is also open because R18 confirmation satisfies R15.
    await page.goto(
      storefrontPath(`/series/${SEED_TENANT.r15Series.publicId}`)
    );
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: SEED_TENANT.r15Series.title,
      })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "Episodes" })
    ).toBeVisible();
  });
});
