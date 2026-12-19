import { afterEach, describe, expect, it, vi } from "vitest";

import { TENANT_URL_SCHEME_ENV, tenantUrlScheme } from "./tenant-url-scheme";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("tenantUrlScheme", () => {
  it.each([
    ["is https when empty", "", "https"],
    ["takes https", "https", "https"],
    ["takes http", "http", "http"],
    ["reads the value case-insensitively", " HTTP ", "http"],
  ])("%s", (_name, value, want) => {
    vi.stubEnv(TENANT_URL_SCHEME_ENV, value);

    expect(tenantUrlScheme()).toBe(want);
  });

  it("is https when unset", () => {
    vi.stubEnv(TENANT_URL_SCHEME_ENV, undefined);

    expect(tenantUrlScheme()).toBe("https");
  });

  it("rejects a scheme other than http or https", () => {
    vi.stubEnv(TENANT_URL_SCHEME_ENV, "ftp");

    expect(() => tenantUrlScheme()).toThrow(TENANT_URL_SCHEME_ENV);
  });
});
