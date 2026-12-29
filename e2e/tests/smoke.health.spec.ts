import { expect, test } from "@playwright/test";

import { requestTenantUrl } from "../src/tenant-request";
import {
  WEB_STOREFRONT_BASE_URL,
  WEB_STOREFRONT_UNKNOWN_TENANT_BASE_URL,
} from "../src/urls";

/** The JSON `/readyz` answers. */
interface Readiness {
  status?: string;
}

/**
 * Health probes must not depend on tenant Host resolution, so a Host no tenant
 * holds, whose every other path is a 404, gets the same answers as the seed
 * tenant's.
 * Failures here usually mean the stack is not ready (or died mid-run).
 */
test.describe("web-storefront health probes", () => {
  for (const [host, baseUrl] of [
    ["the seed tenant's Host", WEB_STOREFRONT_BASE_URL],
    ["a Host bound to no tenant", WEB_STOREFRONT_UNKNOWN_TENANT_BASE_URL],
  ] as const) {
    test(`GET /livez returns plain ok on ${host}`, async ({ request }) => {
      const response = await requestTenantUrl(
        request,
        new URL("/livez", baseUrl)
      );

      const body = await response.text();

      expect(response.status(), body).toBe(200);
      expect(body.trim()).toBe("ok");
    });

    test(`GET /readyz reports ok on ${host}`, async ({ request }) => {
      const response = await requestTenantUrl(
        request,
        new URL("/readyz", baseUrl)
      );

      const body = await response.text();
      const trimmed = body.trim();

      expect(response.status(), trimmed).toBe(200);

      // SAFETY: the JSON web-storefront's `/readyz` Route Handler answers.
      const json = JSON.parse(trimmed) as Readiness;
      expect(json.status).toBe("ok");
    });
  }
});
