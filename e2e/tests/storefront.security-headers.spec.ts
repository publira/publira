import { expect, test } from "@playwright/test";

import {
  localeStorefrontPath,
  storefrontPath,
  WEB_STOREFRONT_INTERNAL_URL,
} from "../src/urls";

/**
 * The headers the site sends: no page of it is shown inside another site and
 * no response is read as a type it does not declare, while only the pages a
 * mail links to with a token keep the URL they were opened at to the site.
 */
test.describe("storefront security headers", () => {
  for (const [name, pathname, status] of [
    ["a page", storefrontPath("/"), 200],
    ["a redirect the proxy answers itself", storefrontPath("/series/"), 308],
  ] as const) {
    test(`${name} cannot be framed and keeps the default referrer`, async ({
      request,
    }) => {
      const response = await request.get(pathname, { maxRedirects: 0 });
      const headers = response.headers();

      expect(response.status()).toBe(status);
      expect(headers).toMatchObject({
        "content-security-policy": "frame-ancestors 'none'",
        "x-content-type-options": "nosniff",
      });
      expect(headers["referrer-policy"]).toBeUndefined();
    });
  }

  for (const pathname of [
    storefrontPath("/verify?token=e2e-unused"),
    storefrontPath("/confirm-email?token=e2e-unused"),
    storefrontPath("/confirm-password?token=e2e-unused"),
    localeStorefrontPath("en", "/verify?token=e2e-unused"),
  ]) {
    test(`${pathname} keeps its URL to the site`, async ({ request }) => {
      const response = await request.get(pathname, { maxRedirects: 0 });

      expect(response.headers()).toMatchObject({
        "content-security-policy": "frame-ancestors 'none'",
        "referrer-policy": "same-origin",
      });
    });
  }

  // The suite's edge serves plain HTTP and says so in `X-Forwarded-Proto`, so
  // HTTPS is the header an edge that terminates TLS sends, given on the app's
  // own address.
  test("Strict-Transport-Security follows the scheme the edge names", async ({
    request,
  }) => {
    const overHttp = await request.get(storefrontPath("/"), {
      maxRedirects: 0,
    });

    expect(overHttp.headers()["strict-transport-security"]).toBeUndefined();

    const overHttps = await request.get(
      `${WEB_STOREFRONT_INTERNAL_URL}/livez`,
      {
        headers: { "X-Forwarded-Proto": "https" },
      }
    );

    expect(overHttps.headers()["strict-transport-security"]).toBe(
      "max-age=31536000"
    );
  });
});
