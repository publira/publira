import type { SessionAudience } from "@publira/web-session";
import { encryptSessionPayload } from "@publira/web-session";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildLoginPath,
  buildLoginUrl,
  hasActivePublicSessionCookie,
  loginHref,
  sanitizeRedirectPath,
  withReturnTo,
} from "./auth-shared";

const PUBLIRA_AUTH_SECRET = "test-secret-value-that-is-long-enough-000000";

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const STOREFRONT_SESSION: SessionAudience = {
  purpose: "storefront-session",
  tenantId: TENANT_ID,
};

const sealedCookie = (
  expiresAt: string,
  audience: SessionAudience = STOREFRONT_SESSION
): Promise<string> =>
  encryptSessionPayload(
    { accessToken: "header.payload.signature", expiresAt },
    PUBLIRA_AUTH_SECRET,
    audience
  );

describe("web-storefront auth-shared", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIRA_AUTH_SECRET", PUBLIRA_AUTH_SECRET);
  });

  it("names the session cookie without a suffix outside a development profile", async () => {
    // The name is built when the module is evaluated, so the variable a
    // profile's shell sets has to be gone before the import.
    vi.stubEnv("PUBLIRA_COOKIE_SUFFIX", undefined);
    vi.resetModules();

    const { PUBLIC_SESSION_COOKIE_NAME } = await import("./auth-shared");

    expect(PUBLIC_SESSION_COOKIE_NAME).toBe("publira_web_storefront_auth");
  });

  it("buildLoginUrl carries the path and query to return to, without the locale prefix", () => {
    const url = buildLoginUrl(
      new URL("https://example.com/ja/me?from=settings"),
      "ja",
      "ja"
    );

    expect(url.pathname).toBe("/login");
    // `returnTo` is stored with the locale prefix removed.
    expect(url.searchParams.get("returnTo")).toBe("/me?from=settings");
  });

  it("withReturnTo carries a page of the site and leaves out the home page", () => {
    expect(withReturnTo("/signup", "/series/abc?page=2")).toBe(
      "/signup?returnTo=%2Fseries%2Fabc%3Fpage%3D2"
    );
    expect(withReturnTo("/signup", "/")).toBe("/signup");
    expect(withReturnTo("/signup", "https://evil.example")).toBe("/signup");
  });

  it("sanitizeRedirectPath drops the locale prefix and refuses other origins and login paths", () => {
    expect(sanitizeRedirectPath("/dashboard")).toBe("/dashboard");
    expect(sanitizeRedirectPath("/en/dashboard")).toBe("/dashboard");
    expect(sanitizeRedirectPath("https://example.com")).toBe("/");
    expect(sanitizeRedirectPath("/login?returnTo=/dashboard")).toBe("/");
    // A locale-prefixed /login must not create a sign-in loop either.
    expect(sanitizeRedirectPath("/ja/login?returnTo=/dashboard")).toBe("/");
    expect(sanitizeRedirectPath(null)).toBe("/");
    expect(sanitizeRedirectPath("//evil.example.com")).toBe("/");
    expect(sanitizeRedirectPath("/\\evil.example.com")).toBe("/");
  });

  it("sanitizeRedirectPath refuses another origin uncovered by dropping the locale", () => {
    expect(sanitizeRedirectPath("/en/\\evil.example")).toBe("/");
    expect(sanitizeRedirectPath("/en/en/\\evil.example")).toBe("/");
    // The login page and its Action each sanitize the value once.
    expect(
      sanitizeRedirectPath(sanitizeRedirectPath("/en/en/\\evil.example"))
    ).toBe("/");
  });

  it("buildLoginPath sanitizes returnTo and adds a reason only for a revoked session", () => {
    expect(buildLoginPath("ja", "ja", "/settings")).toBe(
      "/login?returnTo=%2Fsettings"
    );
    expect(buildLoginPath("en", "ja", "/settings")).toBe(
      "/en/login?returnTo=%2Fsettings"
    );
    expect(buildLoginPath("ja", "ja", "https://evil.example.com")).toBe(
      "/login?returnTo=%2F"
    );
    expect(buildLoginPath("ja", "ja", "/settings", { revoked: true })).toBe(
      "/login?returnTo=%2Fsettings&reason=session_revoked"
    );
  });

  it("loginHref answers a locale-less link with a sanitized returnTo", () => {
    expect(loginHref("/en/ranking?rating=r18")).toBe(
      "/login?returnTo=%2Franking%3Frating%3Dr18"
    );
    expect(loginHref("https://evil.example.com")).toBe("/login?returnTo=%2F");
  });

  describe("hasActivePublicSessionCookie", () => {
    it("accepts a session issued on this tenant's site", async () => {
      const active = await sealedCookie(
        Temporal.Now.instant().add({ minutes: 1 }).toString()
      );

      await expect(
        hasActivePublicSessionCookie(active, TENANT_ID)
      ).resolves.toBe(true);
    });

    it("rejects a session issued on another tenant's site", async () => {
      const active = await sealedCookie(
        Temporal.Now.instant().add({ minutes: 1 }).toString()
      );

      await expect(
        hasActivePublicSessionCookie(
          active,
          "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
        )
      ).resolves.toBe(false);
    });

    it("rejects a session the console sealed under the same secret", async () => {
      const active = await sealedCookie(
        Temporal.Now.instant().add({ minutes: 1 }).toString(),
        { purpose: "admin-session", tenantId: TENANT_ID }
      );

      await expect(
        hasActivePublicSessionCookie(active, TENANT_ID)
      ).resolves.toBe(false);
    });
  });
});
