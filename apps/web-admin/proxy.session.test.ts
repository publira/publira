import {
  encryptSessionPayload,
  proveSessionRejection,
} from "@publira/web-session";
import { NextRequest } from "next/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { mockResolveTenantRouting } = vi.hoisted(() => ({
  mockResolveTenantRouting: vi.fn(),
}));

vi.mock("./lib/tenant", () => ({
  SUSPENDED_TENANT: "suspended",
  resolveTenantRouting: mockResolveTenantRouting,
}));

const PUBLIRA_AUTH_SECRET = "test-secret-value-that-is-long-enough-000000";
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COOKIE_NAME = "publira_web_admin_auth";
const RETURN_TO_HEADER_NAME = "x-publira-return-to";

const sealedCookie = (
  expiresAt: string,
  tenantId: string = TENANT_ID
): Promise<string> =>
  encryptSessionPayload(
    { expiresAt, accessToken: "header.payload.signature" },
    PUBLIRA_AUTH_SECRET,
    { purpose: "admin-session", tenantId }
  );

const activeCookie = (): Promise<string> =>
  sealedCookie(Temporal.Now.instant().add({ minutes: 5 }).toString());

const request = (url: string, cookie?: string): NextRequest => {
  const headers = new Headers({ host: new URL(url).host });

  if (cookie !== undefined) {
    headers.set("cookie", `${COOKIE_NAME}=${cookie}`);
  }

  return new NextRequest(url, { headers });
};

const deletedCookieNames = (response: { headers: Headers }): string[] =>
  response.headers
    .getSetCookie()
    .filter((value) => /Max-Age=0|Expires=Thu, 01 Jan 1970/u.test(value))
    .map((value) => value.split("=")[0]);

describe("web-admin proxy session handling", () => {
  beforeAll(() => {
    process.env.PUBLIRA_AUTH_SECRET = PUBLIRA_AUTH_SECRET;
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveTenantRouting.mockResolvedValue({
      defaultLocale: "en",
      tenantId: TENANT_ID,
    });
  });

  it("deletes a cookie it cannot decrypt instead of letting it into a protected route", async () => {
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://admin.example.com/series", "not-a-session")
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
    expect(deletedCookieNames(response)).toContain(COOKIE_NAME);
  });

  it("deletes an expired cookie instead of letting it into a protected route", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().subtract({ minutes: 1 }).toString()
    );

    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://admin.example.com/series", cookie)
    );

    expect(response.status).toBe(307);
    expect(deletedCookieNames(response)).toContain(COOKIE_NAME);
  });

  it("sends a session issued on another tenant's console to the login page and deletes it", async () => {
    const cookie = await sealedCookie(
      Temporal.Now.instant().add({ minutes: 5 }).toString(),
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    );

    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://admin.example.com/series", cookie)
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
    expect(deletedCookieNames(response)).toContain(COOKIE_NAME);
  });

  it("rewrites a protected route with the path to return to for a valid cookie", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://admin.example.com/series?token=abc", cookie)
    );

    expect(response.headers.get("x-middleware-rewrite")).toBe(
      `https://admin.example.com/${TENANT_ID}/en/series?token=abc`
    );
    expect(
      response.headers.get(`x-middleware-request-${RETURN_TO_HEADER_NAME}`)
    ).toBe("/series?token=abc");
  });

  it("rewrites /.well-known/change-password onto the tenant for a valid cookie, as it does without one", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://admin.example.com/.well-known/change-password", cookie)
    );

    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toBe(
      `https://admin.example.com/${TENANT_ID}/.well-known/change-password`
    );
    expect(deletedCookieNames(response)).not.toContain(COOKIE_NAME);
  });

  it.each([
    { path: "/", rewrite: `/${TENANT_ID}/en` },
    // The path never selects the language: a locale in front of it is part of
    // the path, which then matches no route.
    { path: "/ja/series", rewrite: `/${TENANT_ID}/en/ja/series` },
  ])(
    "rewrites $path onto the tenant's default locale",
    async ({ path, rewrite }) => {
      const cookie = await activeCookie();
      const { proxy } = await import("./proxy");

      const response = await proxy(
        request(`https://admin.example.com${path}`, cookie)
      );

      expect(response.headers.get("x-middleware-rewrite")).toBe(
        `https://admin.example.com${rewrite}`
      );
    }
  );

  // A Route Handler cannot read `next/root-params`, so it lives outside the
  // `[locale]` segment.
  it("rewrites a protected Route Handler onto the tenant alone", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://admin.example.com/api/v1/purchases/csv", cookie)
    );

    expect(response.headers.get("x-middleware-rewrite")).toBe(
      `https://admin.example.com/${TENANT_ID}/api/v1/purchases/csv`
    );
  });

  it("keeps a signed-in session through a suspension, answering the page that says the console is unavailable", async () => {
    mockResolveTenantRouting.mockResolvedValueOnce("suspended");
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://admin.example.com/series", cookie)
    );

    expect(response.status).toBe(503);
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  /**
   * Without the marker the console keeps handing the same dead cookie back to
   * the API: it still decrypts and has not reached its local expiry, so the
   * proxy waves every protected route through to a page that redirects here
   * again, forever. The proxy is the only place that can drop
   * it, because a page cannot write cookies while it renders.
   */
  it("deletes the cookie on a /login that came from an expired session", async () => {
    const cookie = await activeCookie();
    const proof = await proveSessionRejection(cookie, PUBLIRA_AUTH_SECRET);
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(
        `https://admin.example.com/login?next=%2Fseries&reason=session_revoked&proof=${proof}`,
        cookie
      )
    );

    expect(response.headers.get("location")).toBeNull();
    expect(deletedCookieNames(response)).toContain(COOKIE_NAME);
  });

  // A link from another site reaches `/login` with whatever query it likes,
  // and the browser sends the cookie on that navigation: the marker alone must
  // not end a session that still stands.
  it("keeps the cookie on a /login that carries the marker without a proof", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(
        "https://admin.example.com/login?next=%2Fseries&reason=session_revoked",
        cookie
      )
    );

    expect(deletedCookieNames(response)).toEqual([]);
  });

  it("keeps a cookie a later sign-in wrote over the one the proof was for", async () => {
    const rejected = await activeCookie();
    const proof = await proveSessionRejection(rejected, PUBLIRA_AUTH_SECRET);
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request(
        `https://admin.example.com/login?next=%2Fseries&reason=session_revoked&proof=${proof}`,
        cookie
      )
    );

    expect(deletedCookieNames(response)).toEqual([]);
  });

  it("keeps the cookie on a /login with no marker", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://admin.example.com/login", cookie)
    );

    expect(deletedCookieNames(response)).toEqual([]);
  });

  it("ignores the expiry marker on a protected route", async () => {
    const cookie = await activeCookie();
    const { proxy } = await import("./proxy");

    const response = await proxy(
      request("https://admin.example.com/series?reason=session_revoked", cookie)
    );

    expect(response.headers.get("location")).toBeNull();
    expect(deletedCookieNames(response)).toEqual([]);
  });
});
