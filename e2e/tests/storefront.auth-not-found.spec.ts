import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { localeStorefrontPath, storefrontPath } from "../src/urls";

/**
 * Missing content on a screen under `(auth)`, which renders
 * `app/[tenant_id]/[locale]/(auth)/not-found.tsx`: the storefront's own 404
 * copy in the reader's language, in the frame the sign-in screens use.
 */
test.describe("web-storefront auth screens not found", () => {
  const missingCheckoutPath = `/pay/paidy/${randomUUID()}`;

  test("a checkout the tenant does not hold shows the storefront's not-found screen", async ({
    page,
  }) => {
    await page.goto(storefrontPath(missingCheckoutPath));

    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();
    await expect(
      page.getByText(
        "The page may have been removed, or its URL may have changed. Open the home page."
      )
    ).toBeVisible();
    await expect(
      page.getByRole("link", { exact: true, name: "Back to home" })
    ).toHaveAttribute("href", "/");
  });

  // The Japanese copy is what proves the screen follows the reader's locale
  // rather than the tenant's default.
  test("the not-found screen speaks the locale in the URL", async ({
    page,
  }) => {
    await page.goto(localeStorefrontPath("ja", missingCheckoutPath));

    await expect(
      page.getByRole("heading", { level: 1, name: "ページが見つかりません" })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { exact: true, name: "トップへ戻る" })
    ).toHaveAttribute("href", "/ja");
  });
});
