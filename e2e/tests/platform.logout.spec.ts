import { expect, test } from "@playwright/test";

import { requestOnEdge } from "../src/edge-request";
import { signInAsSeedPlatformSuperAdmin } from "../src/platform";
import { currentSession, PLATFORM_SESSION_COOKIE_NAME } from "../src/session";
import { platformUrl } from "../src/urls";

/**
 * GET /logout must not be a logout (forced-logout CSRF): proxy answers 404
 * and leaves the session cookie alone.
 */
test.describe("platform GET /logout", () => {
  test("an authenticated GET is a 404 and keeps the session", async ({
    page,
  }) => {
    await signInAsSeedPlatformSuperAdmin(page, "/tenants");

    const before = await currentSession(page, PLATFORM_SESSION_COOKIE_NAME);
    expect(before).toBeTruthy();

    const response = await page.goto(platformUrl("/logout"));
    expect(response?.status()).toBe(404);
    expect((await response?.headerValue("set-cookie")) ?? "").not.toContain(
      PLATFORM_SESSION_COOKIE_NAME
    );

    expect(await currentSession(page, PLATFORM_SESSION_COOKIE_NAME)).toBe(
      before
    );

    await page.goto(platformUrl("/tenants"));
    await expect(
      page.getByRole("heading", { exact: true, name: "Tenants" }).first()
    ).toBeVisible();
  });

  test("an unauthenticated GET is a 404 and issues no cookie", async ({
    request,
  }) => {
    const response = await requestOnEdge(request, platformUrl("/logout"));
    expect(response.status()).toBe(404);
    expect(response.headers()["set-cookie"] ?? "").not.toContain(
      PLATFORM_SESSION_COOKIE_NAME
    );
  });

  test("a cross-site GET does not clear the session either", async ({
    page,
  }) => {
    await signInAsSeedPlatformSuperAdmin(page, "/tenants");

    const before = await currentSession(page, PLATFORM_SESSION_COOKIE_NAME);
    expect(before).toBeTruthy();

    await page.setExtraHTTPHeaders({ Origin: "https://evil.example" });

    const response = await page.goto(platformUrl("/logout"), {
      referer: "https://evil.example/attack",
    });

    await page.setExtraHTTPHeaders({});

    expect(response?.status()).toBe(404);
    expect((await response?.headerValue("set-cookie")) ?? "").not.toContain(
      PLATFORM_SESSION_COOKIE_NAME
    );

    expect(await currentSession(page, PLATFORM_SESSION_COOKIE_NAME)).toBe(
      before
    );

    await page.goto(platformUrl("/tenants"));
    await expect(
      page.getByRole("heading", { exact: true, name: "Tenants" }).first()
    ).toBeVisible();
  });
});
