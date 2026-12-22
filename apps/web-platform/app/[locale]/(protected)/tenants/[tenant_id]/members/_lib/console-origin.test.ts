import { afterEach, describe, expect, it, vi } from "vitest";

import { tenantConsoleOrigin } from "./console-origin";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("tenantConsoleOrigin", () => {
  it("uses the saved admin domain", () => {
    vi.stubEnv("PUBLIRA_TENANT_URL_SCHEME", "");

    expect(
      tenantConsoleOrigin({
        adminDomain: "console.example.net",
        domain: "comics.example.com",
      })
    ).toBe("https://console.example.net");
  });

  it("falls back to the admin host under the tenant's domain", () => {
    vi.stubEnv("PUBLIRA_TENANT_URL_SCHEME", "");

    expect(
      tenantConsoleOrigin({ adminDomain: " ", domain: "comics.example.com" })
    ).toBe("https://admin.comics.example.com");
  });

  it("follows the configured scheme and keeps a saved port", () => {
    vi.stubEnv("PUBLIRA_TENANT_URL_SCHEME", "http");

    expect(
      tenantConsoleOrigin({ adminDomain: "", domain: "comics.localhost:3180" })
    ).toBe("http://admin.comics.localhost:3180");
  });

  it("answers null for a tenant with no host", () => {
    expect(tenantConsoleOrigin({ adminDomain: "", domain: "" })).toBeNull();
  });
});
