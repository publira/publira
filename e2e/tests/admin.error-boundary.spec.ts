import { expect, test } from "@playwright/test";

import { signInAsSeedAdmin } from "../src/admin";
import { expectDocumentLocale } from "../src/locale";
import { startServer, stopServer } from "../src/server";
import { WEB_ADMIN_BASE_URL } from "../src/urls";

/**
 * Route-level error boundary for the console.
 *
 * The reach rule the web-storefront spec measures is a framework one, so this
 * app gets the same coverage rather than an assumption that it inherits it: a
 * failure raised after the static shell has been flushed reaches the boundary
 * on a **direct hit**, not only on a client navigation.
 *
 * Which boundary catches it differs from web-storefront, and that is the point
 * of asserting it here. The console chrome `(protected)/layout.tsx` renders
 * reads the session and tenant, so an admin API outage fails that layout —
 * above `(protected)/error.tsx` — and `app/[tenant_id]/[locale]/error.tsx` takes over
 * with no console chrome around it. A failure inside a page instead is caught
 * by the `SectionErrorBoundary` around that section, which
 * `admin.publish-flow.spec.ts` exercises as part of the normal flows.
 */
test.describe("web-admin console error boundary", () => {
  // Isolated project `admin-error-boundary` (see playwright.config.ts).
  // Filename `.error-boundary.` is what keeps this file off the parallel
  // web-admin project, and the project chain keeps it off the other specs
  // that stop the API: one process serves all three namespaces.
  test.describe.configure({ mode: "serial" });

  // The browser asks for Japanese for this whole file, while the screens are
  // asserted in English, the language this tenant saved
  // (`db/seeds/dev/001_tenant_users.sql`). The two differ so that a screen
  // rendered from `Accept-Language` instead of the saved language fails here.
  //
  // The error screen reads `AdminLocaleProvider`. The provider follows the
  // `[locale]` segment `proxy.ts` rewrote the request onto, and that read needs
  // nothing from the admin API, so the catalog is in the response and the
  // browser does not fetch one. While the API is down the proxy keeps the
  // language it already resolved for the tenant, which is the language the
  // screen renders in.
  test.use({ locale: "ja-JP" });

  test.afterAll(() => {
    startServer();
  });

  test("a direct visit while the admin API is down shows the error screen, and retry recovers", async ({
    page,
  }) => {
    // Sign in while the API is up: the outage below must be the thing that
    // fails the layout, not a missing session that would redirect to /login.
    await signInAsSeedAdmin(page, "/");
    await expect(
      page.getByRole("heading", { level: 1, name: "Dashboard" })
    ).toBeVisible();

    // This operator has chosen no display language, so the document names one
    // only because the proxy published what the tenant saved.
    await expectDocumentLocale(page, "English");

    try {
      stopServer();

      const response = await page.goto(`${WEB_ADMIN_BASE_URL}/`);

      // Not a bare 500: the console answers with its own error screen.
      expect(response?.status(), await page.content()).toBe(200);
      // The proxy rewrote this request onto the language the tenant saved.
      // The error screen reads that segment through the provider, so the copy
      // stays in that language while the API is down.
      await expect(
        page.getByRole("heading", {
          name: "Could not display the admin console",
        })
      ).toBeVisible();
      await expectDocumentLocale(page, "English");
    } finally {
      // Restore the API even if an assertion above threw, so the rest of the
      // suite does not inherit the outage.
      startServer();
    }

    // "can retry" means the retry recovers, not that a button exists.
    await page.getByRole("button", { name: "Retry" }).click();

    await expect(
      page.getByRole("heading", { level: 1, name: "Dashboard" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "Could not display the admin console",
      })
    ).toHaveCount(0);
  });
});
