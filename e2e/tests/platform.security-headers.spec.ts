import { expect, test } from "@playwright/test";

import { expectContentSecurityPolicy } from "../src/content-security-policy";
import { requestOnEdge } from "../src/edge-request";
import { platformUrl, WEB_PLATFORM_INTERNAL_URL } from "../src/urls";

const expectPolicy = (policy: string | undefined) =>
  expectContentSecurityPolicy(policy, 1);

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
      const response = await requestOnEdge(request, platformUrl(pathname), {
        maxRedirects: 0,
      });

      expect(response.status()).toBe(status);
      expect(response.headers()).toMatchObject({
        "referrer-policy": "same-origin",
        "x-content-type-options": "nosniff",
      });
      expectPolicy(response.headers()["content-security-policy"]);
    });
  }

  test("no Strict-Transport-Security over plain HTTP", async ({ request }) => {
    const response = await requestOnEdge(request, platformUrl("/login"), {
      maxRedirects: 0,
    });

    expect(response.headers()["strict-transport-security"]).toBeUndefined();
  });

  // The suite's edge serves plain HTTP and says so, so the scheme an edge that
  // terminates TLS names is given on the app's own address, in either header
  // the app reads it from.
  for (const [name, value] of [
    ["Forwarded", "for=192.0.2.1;proto=https"],
    ["X-Forwarded-Proto", "https"],
  ] as const) {
    test(`Strict-Transport-Security when ${name} names HTTPS`, async ({
      request,
    }) => {
      const response = await request.get(`${WEB_PLATFORM_INTERNAL_URL}/livez`, {
        headers: { [name]: value },
      });

      expect(response.headers()["strict-transport-security"]).toBe(
        "max-age=31536000"
      );
    });
  }
});
