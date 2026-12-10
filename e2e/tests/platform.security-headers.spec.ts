import { expect, test } from "@playwright/test";

import { WEB_PLATFORM_INTERNAL_URL } from "../src/urls";

/**
 * The headers the Platform Console sends with every response: no page of it is
 * shown inside another site, no response is read as a type it does not
 * declare, and a link out of it names neither the page nor the console.
 */
test.describe("Platform Console security headers", () => {
  for (const [name, pathname, status] of [
    ["a page", "/login", 200],
    ["a response the proxy answers itself", "/favicon.ico", 404],
  ] as const) {
    test(`${name} carries them`, async ({ request }) => {
      const response = await request.get(pathname, { maxRedirects: 0 });

      expect(response.status()).toBe(status);
      expect(response.headers()).toMatchObject({
        "content-security-policy": "frame-ancestors 'none'",
        "referrer-policy": "same-origin",
        "x-content-type-options": "nosniff",
      });
    });
  }

  // The suite's edge serves plain HTTP and says so in `X-Forwarded-Proto`, so
  // HTTPS is the header an edge that terminates TLS sends, given on the app's
  // own address.
  test("Strict-Transport-Security follows the scheme the edge names", async ({
    request,
  }) => {
    const overHttp = await request.get("/login", { maxRedirects: 0 });

    expect(overHttp.headers()["strict-transport-security"]).toBeUndefined();

    const overHttps = await request.get(`${WEB_PLATFORM_INTERNAL_URL}/livez`, {
      headers: { "X-Forwarded-Proto": "https" },
    });

    expect(overHttps.headers()["strict-transport-security"]).toBe(
      "max-age=31536000"
    );
  });
});
