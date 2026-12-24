import { describe, expect, it } from "vitest";

import { createLoginPaths } from "./login-path";

const {
  buildLoginPath,
  buildLoginUrl,
  buildReturnToPath,
  sanitizeRedirectPath,
} = createLoginPaths({ returnToParamName: "next" });

describe("sanitizeRedirectPath", () => {
  it("keeps a path on this site, with its query", () => {
    expect(sanitizeRedirectPath("/tenants?token=abc")).toBe(
      "/tenants?token=abc"
    );
    // A backslash after the path is literal to every parser.
    expect(sanitizeRedirectPath("/search?q=a\\b")).toBe("/search?q=a\\b");
  });

  it("replaces an empty path and another origin with the root", () => {
    expect(sanitizeRedirectPath(null)).toBe("/");
    expect(sanitizeRedirectPath("")).toBe("/");
    expect(sanitizeRedirectPath("https://evil.example")).toBe("/");
    expect(sanitizeRedirectPath("//evil.example")).toBe("/");
    // Browsers read `/\evil.example` as the protocol-relative form.
    expect(sanitizeRedirectPath("/\\evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/tenants\\evil.example")).toBe("/");
  });

  it("replaces a path a browser resolves to another origin", () => {
    // URL parsers drop a tab or a line break, so each of these becomes
    // `//evil.example`.
    expect(sanitizeRedirectPath("/\t/evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/\n/evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/\r/evil.example")).toBe("/");
  });

  it("does not return to the login page itself", () => {
    expect(sanitizeRedirectPath("/login")).toBe("/");
    expect(sanitizeRedirectPath("/login?next=/series")).toBe("/");
  });

  it("checks what toBarePathname leaves, not only what it was given", () => {
    const localized = createLoginPaths({
      returnToParamName: "returnTo",
      toBarePathname: (pathname) => pathname.replace(/^\/en(?=\/)/u, ""),
    });

    expect(localized.sanitizeRedirectPath("/en/my?tab=a#b")).toBe(
      "/my?tab=a#b"
    );
    expect(localized.sanitizeRedirectPath("/en/login?returnTo=/my")).toBe("/");
    expect(localized.sanitizeRedirectPath("/en//evil.example")).toBe("/");
  });
});

describe("buildLoginPath", () => {
  it("carries the sanitized return path", () => {
    expect(buildLoginPath("/tenants?token=abc")).toBe(
      "/login?next=%2Ftenants%3Ftoken%3Dabc"
    );
    expect(buildLoginPath("https://evil.example")).toBe("/login?next=%2F");
  });

  it("goes to the login pathname it is given", () => {
    expect(buildLoginPath("/my", { loginPathname: "/en/login" })).toBe(
      "/en/login?next=%2Fmy"
    );
  });

  it("marks a redirect a rejected session produced", () => {
    expect(buildLoginPath("/tenants", { revoked: true })).toBe(
      "/login?next=%2Ftenants&reason=session_revoked"
    );
  });

  it("carries the rejection proof only beside the marker", () => {
    expect(
      buildLoginPath("/tenants", {
        revoked: true,
        sessionRejectionProof: "mac",
      })
    ).toBe("/login?next=%2Ftenants&reason=session_revoked&proof=mac");
    expect(buildLoginPath("/tenants", { sessionRejectionProof: "mac" })).toBe(
      "/login?next=%2Ftenants"
    );
  });
});

describe("buildLoginUrl and buildReturnToPath", () => {
  it("come back to the requested path with its query", () => {
    const requestUrl = new URL("https://console.example.com/users?status=x");

    expect(buildReturnToPath(requestUrl)).toBe("/users?status=x");
    expect(buildLoginUrl(requestUrl).toString()).toBe(
      "https://console.example.com/login?next=%2Fusers%3Fstatus%3Dx"
    );
  });

  it("never come back to another origin or to the login page", () => {
    const external = buildLoginUrl(
      new URL("https://console.example.com//evil.example")
    );

    expect(external.origin).toBe("https://console.example.com");
    expect(external.pathname).toBe("/login");
    expect(external.searchParams.get("next")).toBe("/");
    expect(
      buildReturnToPath(new URL("https://console.example.com/login?next=%2Fa"))
    ).toBe("/");
  });
});
