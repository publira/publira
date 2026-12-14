import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { verifySessionRejection } from "@publira/web-session";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getPublicSessionCacheTag,
  PUBLIC_SESSION_COOKIE_NAME,
} from "./auth-shared";

const {
  mockCookies,
  mockGetTenantDefaultLocale,
  mockRedirect,
  mockResolveAccessToken,
  mockSealSessionCookieValue,
  mockSetCookie,
  mockUpdateTag,
} = vi.hoisted(() => {
  const setCookie = vi.fn();

  return {
    mockCookies: vi.fn(() =>
      Promise.resolve({
        delete: vi.fn(),
        get: (_name: string): { value: string } | undefined => undefined,
        set: setCookie,
      })
    ),
    mockGetTenantDefaultLocale: vi.fn(),
    mockRedirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
    mockResolveAccessToken: vi.fn(),
    mockSealSessionCookieValue: vi.fn(),
    mockSetCookie: setCookie,
    mockUpdateTag: vi.fn(),
  };
});

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

vi.mock("./api-client", () => ({
  resolveAccessToken: mockResolveAccessToken,
  sealSessionCookieValue: mockSealSessionCookieValue,
}));

vi.mock("./tenant", () => ({
  getTenantDefaultLocale: mockGetTenantDefaultLocale,
}));

const importAuthSession = () => import("./auth-session");
const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("web-storefront auth-session", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetTenantDefaultLocale.mockResolvedValue("ja");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("writePublicSessionCookie seals the token and updates the session cache tag", async () => {
    mockSealSessionCookieValue.mockResolvedValueOnce("sealed-value");
    const { writePublicSessionCookie } = await importAuthSession();

    await writePublicSessionCookie(
      {
        accessToken: "fresh-token",
        expiresAt: new Date("2026-01-01T00:00:00.000Z"),
      },
      tenantId
    );

    expect(mockSealSessionCookieValue).toHaveBeenCalledWith(
      {
        accessToken: "fresh-token",
        expiresAt: "2026-01-01T00:00:00.000Z",
      },
      tenantId
    );
    expect(mockSetCookie).toHaveBeenCalledWith(
      expect.objectContaining({
        httpOnly: true,
        name: PUBLIC_SESSION_COOKIE_NAME,
        path: "/",
        value: "sealed-value",
      })
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      getPublicSessionCacheTag(PUBLIC_SESSION_COOKIE_NAME)
    );
  });

  it("redirectToLogin proves the rejection of the cookie the request came with", async () => {
    vi.stubEnv(
      "PUBLIRA_AUTH_SECRET",
      "test-secret-value-that-is-long-enough-000000"
    );
    mockCookies.mockResolvedValueOnce({
      delete: vi.fn(),
      get: (name: string) =>
        name === PUBLIC_SESSION_COOKIE_NAME
          ? { value: "sealed-session-cookie" }
          : undefined,
      set: mockSetCookie,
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

  it("requirePublicSession returns the token if available", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("session-token");
    const { requirePublicSession } = await importAuthSession();

    await expect(requirePublicSession("ja", "/my", tenantId)).resolves.toBe(
      "session-token"
    );
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("requirePublicSession sends you to re-login if there is no token", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");
    const { requirePublicSession } = await importAuthSession();

    await expect(requirePublicSession("ja", "/my", tenantId)).rejects.toThrow(
      /NEXT_REDIRECT/u
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/login?returnTo=%2Fmy&reason=session_revoked"
    );
  });

  it("withPublicSessionReauth returns the success value as is", async () => {
    const { withPublicSessionReauth } = await importAuthSession();

    await expect(
      withPublicSessionReauth(
        "ja",
        "/settings",
        () => Promise.resolve("ok"),
        tenantId
      )
    ).resolves.toBe("ok");
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("withPublicSessionReauth sends re-login only when Unauthenticated", async () => {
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

  it("withPublicSessionReauth does not treat business errors as re-authentication", async () => {
    const { withPublicSessionReauth } = await importAuthSession();

    // A wrong password reaches the client as invalid_argument; turning it
    // into a re-login would log a reader out over a typo.
    await expect(
      withPublicSessionReauth(
        "ja",
        "/settings",
        () =>
          Promise.reject(
            new ConnectError("invalid password", Code.InvalidArgument)
          ),
        tenantId
      )
    ).rejects.toMatchObject({ code: Code.InvalidArgument });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("withPublicSessionReauth also propagates non-RPC failures", async () => {
    const { withPublicSessionReauth } = await importAuthSession();

    await expect(
      withPublicSessionReauth(
        "ja",
        "/settings",
        () => Promise.reject(new Error("boom")),
        tenantId
      )
    ).rejects.toThrow("boom");
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
