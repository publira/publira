import { TENANT_URL_SCHEME_ENV } from "@publira/web-session/tenant-url-scheme";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getTenantDomainCandidates } from "./request-host";
import { tenantOrigin } from "./tenant-origin";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("tenantOrigin", () => {
  it.each([
    [
      "defaults to https with no port",
      "",
      "store.example",
      "https://store.example",
    ],
    [
      "drops a saved scheme and trailing slash",
      "",
      " https://store.example/ ",
      "https://store.example",
    ],
    [
      "drops a saved scheme in any letter case",
      "",
      "HTTPS://Store.example",
      "https://store.example",
    ],
    ["drops a saved path", "", "store.example/path", "https://store.example"],
    [
      "takes the scheme from the environment",
      "http",
      "comics.localhost",
      "http://comics.localhost",
    ],
    [
      "reads the scheme case-insensitively",
      "HTTP",
      "comics.localhost",
      "http://comics.localhost",
    ],
    [
      "keeps a port saved on the domain",
      "http",
      "comics.localhost:3180",
      "http://comics.localhost:3180",
    ],
    [
      "keeps a saved https port under an http scheme",
      "http",
      "store.example:443",
      "http://store.example:443",
    ],
  ])("%s", (_name, scheme, domain, want) => {
    vi.stubEnv(TENANT_URL_SCHEME_ENV, scheme);
    expect(tenantOrigin(domain)).toBe(want);
  });

  it.each([
    "store.example",
    "Store.Example:8443",
    " https://store.example/ ",
    "HTTPS://Store.example",
    "store.example/path",
    "http://store.example:3180/path/",
    "store.example.",
    "[::1]:3000",
  ])("names the host a request for %j is matched on", (domain) => {
    vi.stubEnv(TENANT_URL_SCHEME_ENV, "");

    const [host] = getTenantDomainCandidates(new Headers({ Host: domain }));

    expect(tenantOrigin(domain)).toBe(`https://${host}`);
  });

  it("treats an unset scheme the same as an empty one", () => {
    const previous = process.env.PUBLIRA_TENANT_URL_SCHEME;
    delete process.env.PUBLIRA_TENANT_URL_SCHEME;

    try {
      expect(tenantOrigin("store.example")).toBe("https://store.example");
    } finally {
      if (previous === undefined) {
        delete process.env.PUBLIRA_TENANT_URL_SCHEME;
      } else {
        process.env.PUBLIRA_TENANT_URL_SCHEME = previous;
      }
    }
  });

  it("returns null for a blank domain without reading the environment", () => {
    vi.stubEnv(TENANT_URL_SCHEME_ENV, "ftp");

    expect(tenantOrigin(" / ")).toBeNull();
  });

  it("rejects a scheme other than http or https", () => {
    vi.stubEnv(TENANT_URL_SCHEME_ENV, "ftp");

    expect(() => tenantOrigin("store.example")).toThrow(TENANT_URL_SCHEME_ENV);
  });
});
