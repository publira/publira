import { expect, test } from "@playwright/test";

import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import { storefrontDocument } from "../src/storefront";
import { storefrontPath } from "../src/urls";

/**
 * Public site age rating confirmation.
 *
 * Rated series and episodes stand behind a gate until the browser confirms
 * the age rating, which it keeps in a cookie the server reads. The server
 * renders the gate in the body's place, so a first-time visitor is sent
 * neither the body's markup nor its RSC payload, and confirming re-renders
 * the page with the body. Confirming R15 opens R15 only; confirming R18 opens
 * both R15 and R18.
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

  test("a first-time visitor is sent the gate in place of a rated series' body, and none of the body", async ({
    request,
  }) => {
    const html = await storefrontDocument(
      request,
      `/series/${SEED_TENANT.r15Series.publicId}`
    );

    expect(html).toContain("I am 15 or older");
    expect(html).not.toContain(SEED_TENANT.r15Series.freeEpisodeTitle);
  });

  test("a first-time visitor is sent none of a rated episode's pages until they confirm", async ({
    page,
    request,
  }) => {
    const episodePath = `/series/${SEED_TENANT.r15Series.publicId}/episodes/${SEED_TENANT.r15Series.freeEpisodeId}`;

    // The viewer names each page after the episode. The pages travel in the
    // payload with the addresses and the tokens that open them, so the name
    // marks whether they were sent at all.
    const firstPageName = `${SEED_TENANT.r15Series.freeEpisodeTitle}, page 1`;

    const unconfirmed = await storefrontDocument(request, episodePath);

    expect(unconfirmed).toContain("I am 15 or older");
    expect(unconfirmed).not.toContain(firstPageName);

    await page.goto(storefrontPath(episodePath));
    await page.getByRole("button", { name: "I am 15 or older" }).click();

    await expect(
      page.locator('canvas[data-page-status="loaded"]').first()
    ).toBeVisible();

    // `page.request` carries the browser's cookies, the confirmation included.
    const confirmed = await page.request.get(page.url());

    expect(confirmed.status()).toBe(200);
    expect(await confirmed.text()).toContain(firstPageName);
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
