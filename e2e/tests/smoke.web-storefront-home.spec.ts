import { expect, test } from "@playwright/test";

import { expectDocumentLocale } from "../src/locale";
import { storefrontPath } from "../src/urls";

/**
 * Minimal host-based routing sample:
 * Host `localhost:<edge>` resolves to the dev-seed tenant stored on that host
 * and renders the catalog top page under its prefix-less default locale.
 */
test.describe("web-storefront catalog top", () => {
  test("seed tenant home is reachable via Host localhost", async ({ page }) => {
    const response = await page.goto(storefrontPath("/"));
    const content = await page.content();
    expect(response, "navigation should produce a response").not.toBeNull();
    expect(response?.status(), content).toBe(200);

    await expect(
      page.getByRole("heading", { exact: true, name: "New episodes" })
    ).toBeVisible();
    // Seed tenant name (db/seeds/dev/001_tenant_users.sql → "Seed Tenant"),
    // read off the header brand: the top page itself opens with a work rather
    // than with the name of the site the reader is already on.
    await expect(
      page.getByRole("link", { exact: true, name: "Seed Tenant" })
    ).toBeVisible();
  });

  test("a URL without a locale is served as the default locale", async ({
    page,
  }) => {
    const response = await page.goto("/series");
    const content = await page.content();

    expect(response?.status(), content).toBe(200);
    await expect(page).toHaveURL(/\/series$/u);
    // The seed tenant's default (db/seeds/dev/001_tenant_users.sql → "en").
    await expectDocumentLocale(page, "English");
  });
});
