import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getRequestHost,
  getRequestScheme,
  getTenantDomainCandidates,
  FORWARDED_HEADER_ENABLED_ENV,
} from "./request-host";

afterEach(() => {
  vi.unstubAllEnvs();
});

const behindEdge = new Headers({
  Forwarded: 'for=192.0.2.1;host="forwarded.example";proto=https',
  Host: "web-storefront:3000",
  "X-Forwarded-Host": "x-forwarded.example",
});

describe("getRequestHost", () => {
  it.each([undefined, "", "true", "TRUE", "True", "1", "t", "T", " true "])(
    "takes the host= of Forwarded when the variable is %j",
    (value) => {
      if (value !== undefined) {
        vi.stubEnv(FORWARDED_HEADER_ENABLED_ENV, value);
      }

      expect(getRequestHost(behindEdge)).toBe("forwarded.example");
    }
  );

  it.each(["false", "FALSE", "False", "0", "f", "F"])(
    "takes X-Forwarded-Host and ignores Forwarded when the variable is %j",
    (value) => {
      vi.stubEnv(FORWARDED_HEADER_ENABLED_ENV, value);

      expect(getRequestHost(behindEdge)).toBe("x-forwarded.example");
    }
  );

  it("takes the rightmost host= across the elements of Forwarded", () => {
    expect(
      getRequestHost(
        new Headers({
          Forwarded:
            "for=192.0.2.9;host=first.example, for=192.0.2.1;host=store.example",
          Host: "web-storefront:3000",
        })
      )
    ).toBe("store.example");
  });

  it("takes X-Forwarded-Host when Forwarded carries no host=", () => {
    expect(
      getRequestHost(
        new Headers({
          Forwarded: "for=192.0.2.1",
          Host: "web-storefront:3000",
          "X-Forwarded-Host": "store.example",
        })
      )
    ).toBe("store.example");
  });

  it("does not split a quoted host= at a comma or a semicolon", () => {
    expect(
      getRequestHost(
        new Headers({
          Forwarded: 'for="[2001:db8::1]:443";HOST="store.example"',
          Host: "web-storefront:3000",
        })
      )
    ).toBe("store.example");
  });

  it("takes the X-Forwarded-Host value the nearest hop appended", () => {
    expect(
      getRequestHost(
        new Headers({
          Host: "web-storefront:3000",
          "X-Forwarded-Host": "caller.example, store.example",
        })
      )
    ).toBe("store.example");
  });

  it("falls back to Host when the edge described nothing", () => {
    expect(getRequestHost(new Headers({ Host: "store.example" }))).toBe(
      "store.example"
    );
  });

  it.each(["yes", "on", "tRuE", "fAlse"])(
    "refuses %j, which Go's strconv.ParseBool cannot read either",
    (value) => {
      vi.stubEnv(FORWARDED_HEADER_ENABLED_ENV, value);

      expect(() => getRequestHost(behindEdge)).toThrow(
        FORWARDED_HEADER_ENABLED_ENV
      );
    }
  );

  it("returns null when no header names a host", () => {
    expect(getRequestHost(new Headers())).toBeNull();
  });
});

describe("getRequestScheme", () => {
  const schemes = new Headers({
    Forwarded: "for=192.0.2.1;proto=https",
    "X-Forwarded-Proto": "http",
  });

  it("takes the proto= of Forwarded ahead of X-Forwarded-Proto", () => {
    expect(getRequestScheme(schemes)).toBe("https");
  });

  it("takes X-Forwarded-Proto and ignores Forwarded when the variable is false", () => {
    vi.stubEnv(FORWARDED_HEADER_ENABLED_ENV, "false");

    expect(getRequestScheme(schemes)).toBe("http");
  });

  it("falls back to X-Forwarded-Proto when Forwarded names no proto=", () => {
    expect(
      getRequestScheme(
        new Headers({
          Forwarded: "for=192.0.2.1",
          "X-Forwarded-Proto": "HTTPS",
        })
      )
    ).toBe("https");
  });

  it("takes the rightmost value of either header", () => {
    expect(
      getRequestScheme(
        new Headers({ Forwarded: "proto=http, for=192.0.2.1;proto=https" })
      )
    ).toBe("https");
    expect(
      getRequestScheme(new Headers({ "X-Forwarded-Proto": "https, http" }))
    ).toBe("http");
  });

  it("is null for a request no edge described", () => {
    expect(
      getRequestScheme(new Headers({ Host: "localhost:3000" }))
    ).toBeNull();
  });
});

describe("getTenantDomainCandidates", () => {
  it("lowercases the host and keeps its port", () => {
    expect(
      getTenantDomainCandidates(new Headers({ Host: "Store.Example.com:443" }))
    ).toEqual(["store.example.com:443"]);
  });

  it("keeps a non-default port instead of also matching the bare hostname", () => {
    expect(
      getTenantDomainCandidates(new Headers({ Host: "shop.example:8443" }))
    ).toEqual(["shop.example:8443"]);
  });

  it("normalizes the host the edge named", () => {
    expect(
      getTenantDomainCandidates(
        new Headers({
          Forwarded: "host=Store.Example:8443",
          Host: "web-storefront:3000",
        })
      )
    ).toEqual(["store.example:8443"]);
  });

  it("follows a dotted host with its undotted form", () => {
    expect(
      getTenantDomainCandidates(new Headers({ Host: "Shop.Example." }))
    ).toEqual(["shop.example.", "shop.example"]);
  });

  it("keeps the port in both forms of a dotted host", () => {
    expect(
      getTenantDomainCandidates(new Headers({ Host: "shop.example.:3080" }))
    ).toEqual(["shop.example.:3080", "shop.example:3080"]);
  });

  it("follows the dotted host the edge named, not the one it was sent to", () => {
    expect(
      getTenantDomainCandidates(
        new Headers({
          Forwarded: "host=Shop.Example.:8443",
          Host: "web-storefront:3000",
        })
      )
    ).toEqual(["shop.example.:8443", "shop.example:8443"]);
  });

  it("names no other host for a lone dot", () => {
    expect(getTenantDomainCandidates(new Headers({ Host: "." }))).toEqual([
      ".",
    ]);
  });

  it("does not read the colons of a bracketed IPv6 address as a port", () => {
    expect(getTenantDomainCandidates(new Headers({ Host: "[::1]" }))).toEqual([
      "[::1]",
    ]);
    expect(
      getTenantDomainCandidates(new Headers({ Host: "[::1]:3000" }))
    ).toEqual(["[::1]:3000"]);
  });

  it("returns an empty array when no header is present", () => {
    expect(getTenantDomainCandidates(new Headers())).toEqual([]);
  });
});
