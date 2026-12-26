import { expect, test } from "@playwright/test";

import { MISSING_PUBLIC_ID, SEED_TENANT } from "../src/scenarios/multi-tenant";
import { storefrontPath } from "../src/urls";

/**
 * Missing content inside a resolved tenant. Every route renders
 * `app/[tenant_id]/(site)/not-found.tsx`, so the tenant header and footer stay
 * usable and the copy never says which of "absent", "unpublished" or "another
 * tenant's" applies.
 *
 * Every route finds its record from the path alone, before it reads
 * `searchParams`, so `notFound()` runs while the route is prerendered and the
 * response carries HTTP 404 for crawlers and link checkers.
 */
test.describe("web-storefront catalog not found", () => {
  test("a missing series shows the not-found page with the site UI intact", async ({
    page,
  }) => {
    const response = await page.goto(
      storefrontPath(`/series/${MISSING_PUBLIC_ID}`)
    );

    expect(response?.status(), await page.content()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();
    // Site chrome survives the 404: the header nav is still there.
    await expect(
      page.getByRole("link", { exact: true, name: "Labels" })
    ).toBeVisible();
    // And the screen itself offers the one way on.
    await expect(
      page.getByRole("link", { exact: true, name: "Back to home" })
    ).toBeVisible();
  });

  test("a missing episode shows the not-found page", async ({ page }) => {
    const response = await page.goto(
      storefrontPath(
        `/series/${SEED_TENANT.series.publicId}/episodes/${MISSING_PUBLIC_ID}`
      )
    );

    expect(response?.status(), await page.content()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();
  });

  test("an episode id from another series is not found", async ({ page }) => {
    const response = await page.goto(
      storefrontPath(
        `/series/${MISSING_PUBLIC_ID}/episodes/${SEED_TENANT.series.freeEpisodeId}`
      )
    );

    expect(response?.status(), await page.content()).toBe(404);
    await expect(
      page.getByText(SEED_TENANT.series.freeEpisodeTitle)
    ).toHaveCount(0);
  });

  test("public_id is case-sensitive", async ({ page }) => {
    // Base58 uses both cases, so a case-folded lookup would resolve two
    // different IDs to the same record.
    const response = await page.goto(
      storefrontPath(`/series/${SEED_TENANT.series.publicId.toUpperCase()}`)
    );

    expect(response?.status(), await page.content()).toBe(404);
    await expect(page.getByText(SEED_TENANT.series.title)).toHaveCount(0);
  });

  test("a missing label shows the not-found page", async ({ page }) => {
    const response = await page.goto(
      storefrontPath(`/labels/${MISSING_PUBLIC_ID}`)
    );

    expect(response?.status(), await page.content()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();
  });

  test("a missing genre shows the not-found page", async ({ page }) => {
    const response = await page.goto(
      storefrontPath(`/genres/${MISSING_PUBLIC_ID}`)
    );

    expect(response?.status(), await page.content()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();
  });

  /**
   * A tag is addressed by a slug rather than a public ID, and one no published
   * series carries has no page: the storefront answers a slug the tenant never
   * coined and one nothing carries any more the same way.
   */
  test("a tag no published series carries shows the not-found page", async ({
    page,
  }) => {
    const response = await page.goto(storefrontPath("/tags/no-such-tag"));

    expect(response?.status(), await page.content()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();
  });

  test("a tag slug with a malformed escape sequence shows the not-found page", async ({
    page,
  }) => {
    // The first two bytes of a three-byte letter.
    const response = await page.goto(storefrontPath("/tags/%E6%81"));

    expect(response?.status(), await page.content()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();
  });

  test("a missing creator shows the not-found page", async ({ page }) => {
    const response = await page.goto(
      storefrontPath(`/creators/${MISSING_PUBLIC_ID}`)
    );

    expect(response?.status(), await page.content()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();
  });

  /** An ID no record can have: a public ID is twelve Base58 characters. */
  for (const path of [
    "/creators/not-a-public-id",
    "/genres/not-a-public-id",
    "/labels/not-a-public-id",
    "/series/not-a-public-id",
    `/series/${SEED_TENANT.series.publicId}/episodes/not-a-public-id`,
  ]) {
    test(`a malformed ID shows the not-found page at ${path}`, async ({
      page,
    }) => {
      const response = await page.goto(storefrontPath(path));

      expect(response?.status(), await page.content()).toBe(404);
      await expect(
        page.getByRole("heading", { level: 1, name: "Page not found" })
      ).toBeVisible();
    });
  }

  test("a missing published page shows the not-found page", async ({
    page,
  }) => {
    const response = await page.goto(
      storefrontPath("/page/no-such-published-page")
    );

    expect(response?.status(), await page.content()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();
  });
});
