import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { verifySessionRejection } from "@publira/web-session";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PUBLIC_SESSION_COOKIE_NAME } from "./auth-shared";

const {
  mockCookies,
  mockGetTenantDefaultLocale,
  mockRedirect,
  mockResolveAccessToken,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockCookies: vi.fn(() =>
    Promise.resolve({
      get: (_name: string): { value: string } | undefined => undefined,
    })
  ),
  mockGetTenantDefaultLocale: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockResolveAccessToken: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("./tenant", () => ({
  getTenantDefaultLocale: mockGetTenantDefaultLocale,
}));

const importAuthSession = () => import("./auth-session");
const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("web-storefront auth-session", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetTenantDefaultLocale.mockResolvedValue("ja");
    mockResolveAccessToken.mockResolvedValue("session-token");
  });

  it("clearPublicSessionCookie deletes the session cookie and drops the reads cached under it", async () => {
    const cookieStore = { delete: vi.fn(), get: vi.fn() };
    mockCookies.mockResolvedValueOnce(cookieStore);
    const { clearPublicSessionCookie } = await importAuthSession();

    await clearPublicSessionCookie();

    expect(cookieStore.delete).toHaveBeenCalledWith({
      name: "publira_web_storefront_auth",
      path: "/",
      secure: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      "public-session-cookie-publira_web_storefront_auth"
    );
  });

  it("redirectToLogin proves the rejection of the cookie the request came with", async () => {
    vi.stubEnv(
      "PUBLIRA_AUTH_SECRET",
      "test-secret-value-that-is-long-enough-000000"
    );
    mockCookies.mockResolvedValueOnce({
      get: (name: string) =>
        name === PUBLIC_SESSION_COOKIE_NAME
          ? { value: "sealed-session-cookie" }
          : undefined,
    });
    const { redirectToLogin } = await importAuthSession();

    await expect(redirectToLogin("ja", "/settings", tenantId)).rejects.toThrow(
      /NEXT_REDIRECT/u
    );

    const location = new URL(
      String(mockRedirect.mock.calls[0]?.[0]),
      "https://shop.example.com"
    );

    expect(location.searchParams.get("reason")).toBe("session_revoked");
    await expect(
      verifySessionRejection(
        location.searchParams.get("proof") ?? "",
        "sealed-session-cookie",
        "test-secret-value-that-is-long-enough-000000"
      )
    ).resolves.toBe(true);
  });

  it("redirectToLogin sends sanitized returnTo and revocation reason to /login", async () => {
    const { redirectToLogin } = await importAuthSession();

    await expect(redirectToLogin("ja", "/settings", tenantId)).rejects.toThrow(
      /NEXT_REDIRECT/u
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/login?returnTo=%2Fsettings&reason=session_revoked"
    );
  });

  it("redirectToLogin does not return to external URL", async () => {
    const { redirectToLogin } = await importAuthSession();

    await expect(
      redirectToLogin("en", "https://evil.example.com", tenantId)
    ).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/en/login?returnTo=%2F&reason=session_revoked"
    );
  });

  it("withPublicSessionReauth sends a reader whose session was rejected to login", async () => {
    const { withPublicSessionReauth } = await importAuthSession();

    await expect(
      withPublicSessionReauth(
        "en",
        "/settings",
        () =>
          Promise.reject(
            new ConnectError("invalid token", Code.Unauthenticated)
          ),
        tenantId
      )
    ).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/en/login?returnTo=%2Fsettings&reason=session_revoked"
    );
  });

  it("withPublicSessionReauth sends a reader without a session to login without calling the RPC", async () => {
    mockResolveAccessToken.mockResolvedValue("");
    const run = vi.fn();
    const { withPublicSessionReauth } = await importAuthSession();

    await expect(
      withPublicSessionReauth("en", "/settings", run, tenantId)
    ).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(run).not.toHaveBeenCalled();
    expect(mockRedirect).toHaveBeenCalledWith(
      "/en/login?returnTo=%2Fsettings&reason=session_revoked"
    );
  });

  it("withPublicSessionReauth sends a reader who owes an agreement to agree, coming back where they were", async () => {
    const { withPublicSessionReauth } = await importAuthSession();

    await expect(
      withPublicSessionReauth(
        "en",
        "/series/a?page=2",
        () =>
          Promise.reject(
            new ConnectError(
              "agreement required",
              Code.FailedPrecondition,
              undefined,
              [
                {
                  desc: ErrorInfoSchema,
                  value: {
                    domain: "publira",
                    reason: "LEGAL_PAGE_AGREEMENT_REQUIRED",
                  },
                },
              ]
            )
          ),
        tenantId
      )
    ).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/en/settings/agreement?returnTo=%2Fseries%2Fa%3Fpage%3D2"
    );
  });

  it("withPublicSessionReauth leaves any other failed precondition to the caller", async () => {
    const { withPublicSessionReauth } = await importAuthSession();

    await expect(
      withPublicSessionReauth(
        "en",
        "/settings",
        () =>
          Promise.reject(
            new ConnectError("last admin", Code.FailedPrecondition)
          ),
        tenantId
      )
    ).rejects.toMatchObject({ code: Code.FailedPrecondition });
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
