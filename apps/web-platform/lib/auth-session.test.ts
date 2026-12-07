import { Code, ConnectError } from "@publira/api-client/errors";
import { verifySessionRejection } from "@publira/web-session";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockCookies,
  mockGetPlatformCurrentOperator,
  mockHeaders,
  mockRedirect,
  mockResolveAccessToken,
} = vi.hoisted(() => ({
  mockCookies: vi.fn(),
  mockGetPlatformCurrentOperator: vi.fn(),
  mockHeaders: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockResolveAccessToken: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("next/cache", () => ({
  updateTag: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
  headers: mockHeaders,
}));

vi.mock("./api-client", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("./auth", () => ({
  getPlatformCurrentOperator: mockGetPlatformCurrentOperator,
}));

const setReturnTo = (value?: string) => {
  mockHeaders.mockResolvedValue(
    new Headers(value === undefined ? {} : { "x-publira-return-to": value })
  );
};

/** The session cookie the request carries, or none. */
const setSessionCookie = (value?: string) => {
  mockCookies.mockResolvedValue({
    get: (name: string) =>
      value !== undefined && name === "publira_web_platform_auth"
        ? { name, value }
        : undefined,
  });
};

const importAuthSession = () => import("./auth-session");

describe("web-platform auth-session", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    setReturnTo("/tenants?token=abc");
    setSessionCookie();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("proves the rejection of the cookie the request came with", async () => {
    vi.stubEnv(
      "PUBLIRA_AUTH_SECRET",
      "test-secret-value-that-is-long-enough-000000"
    );
    setSessionCookie("sealed-session-cookie");
    const { redirectToLogin } = await importAuthSession();

    await expect(redirectToLogin()).rejects.toThrow(/NEXT_REDIRECT/u);

    const location = new URL(
      String(mockRedirect.mock.calls[0]?.[0]),
      "https://platform.example.com"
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

  it("redirects to /login with the proxy-recorded path and expiry reason", async () => {
    const { redirectToLogin } = await importAuthSession();

    await expect(redirectToLogin()).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/login?next=%2Ftenants%3Ftoken%3Dabc&reason=session_revoked"
    );
  });

  it("does not use an external URL as the redirect target", async () => {
    setReturnTo("https://evil.example.com");
    const { redirectToLogin } = await importAuthSession();

    await expect(redirectToLogin()).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/login?next=%2F&reason=session_revoked"
    );
  });

  it("redirects to the console root when there is no header", async () => {
    setReturnTo();
    const { redirectToLogin } = await importAuthSession();

    await expect(redirectToLogin()).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/login?next=%2F&reason=session_revoked"
    );
  });

  it("redirects only expired reads to login", async () => {
    const { redirectToLoginIfSessionRejected } = await importAuthSession();

    // Any one of the reads a screen awaits is enough to end the session.
    await expect(
      redirectToLoginIfSessionRejected(
        { ok: true },
        { ok: false, requiresSignIn: true }
      )
    ).rejects.toThrow(/NEXT_REDIRECT/u);

    mockRedirect.mockClear();
    await redirectToLoginIfSessionRejected(
      { ok: false, requiresSignIn: false },
      { ok: true }
    );
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("returns the token when requirePlatformSession finds one", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("session-token");
    const { requirePlatformSession } = await importAuthSession();

    await expect(requirePlatformSession()).resolves.toBe("session-token");
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("redirects to login when requirePlatformSession finds no token", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");
    const { requirePlatformSession } = await importAuthSession();

    await expect(requirePlatformSession()).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/login?next=%2Ftenants%3Ftoken%3Dabc&reason=session_revoked"
    );
  });

  it("returns successful values unchanged", async () => {
    mockResolveAccessToken.mockResolvedValue("session-token");
    const { withPlatformSessionReauth } = await importAuthSession();

    await expect(
      withPlatformSessionReauth(() => Promise.resolve("ok"))
    ).resolves.toBe("ok");
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("redirects to login only for Unauthenticated errors", async () => {
    mockResolveAccessToken.mockResolvedValue("session-token");
    const { withPlatformSessionReauth } = await importAuthSession();

    await expect(
      withPlatformSessionReauth(() =>
        Promise.reject(new ConnectError("invalid token", Code.Unauthenticated))
      )
    ).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockRedirect).toHaveBeenCalledWith(
      "/login?next=%2Ftenants%3Ftoken%3Dabc&reason=session_revoked"
    );
  });

  it("does not treat business errors as reauthentication errors", async () => {
    mockResolveAccessToken.mockResolvedValue("session-token");
    const { withPlatformSessionReauth } = await importAuthSession();

    // A wrong current password reaches the client as invalid_argument;
    // turning it into a re-login would log the operator out over a typo.
    await expect(
      withPlatformSessionReauth(() =>
        Promise.reject(
          new ConnectError("invalid current password", Code.InvalidArgument)
        )
      )
    ).rejects.toMatchObject({ code: Code.InvalidArgument });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("propagates non-RPC errors", async () => {
    mockResolveAccessToken.mockResolvedValue("session-token");
    const { withPlatformSessionReauth } = await importAuthSession();

    await expect(
      withPlatformSessionReauth(() => Promise.reject(new Error("boom")))
    ).rejects.toThrow("boom");
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("redirects to login without calling RPC when there is no cookie", async () => {
    // A missing cookie never reaches the API, so the mutation would answer with
    // the form error this flow replaces instead of throwing Unauthenticated.
    mockResolveAccessToken.mockResolvedValue("");
    const run = vi.fn();
    const { withPlatformSessionReauth } = await importAuthSession();

    await expect(withPlatformSessionReauth(run)).rejects.toThrow(
      /NEXT_REDIRECT/u
    );
    expect(run).not.toHaveBeenCalled();
    expect(mockRedirect).toHaveBeenCalledWith(
      "/login?next=%2Ftenants%3Ftoken%3Dabc&reason=session_revoked"
    );
  });

  it("answers the operator verifyPlatformSession confirms", async () => {
    const operator = {
      name: "Admin",
      publicId: "usr_1",
      role: "platform_super_admin",
    };

    mockGetPlatformCurrentOperator.mockResolvedValueOnce({
      ok: true,
      operator,
    });
    const { verifyPlatformSession } = await importAuthSession();

    await expect(verifyPlatformSession()).resolves.toEqual(operator);
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("sends a session the API rejects to login, flagged as revoked", async () => {
    mockGetPlatformCurrentOperator.mockResolvedValueOnce({
      ok: false,
      requiresSignIn: true,
    });
    const { verifyPlatformSession } = await importAuthSession();

    await expect(verifyPlatformSession()).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockRedirect).toHaveBeenCalledExactlyOnceWith(
      "/login?next=%2Ftenants%3Ftoken%3Dabc&reason=session_revoked"
    );
  });

  it("sends a session GetMe names nobody for to login", async () => {
    mockGetPlatformCurrentOperator.mockResolvedValueOnce({
      ok: false,
      requiresSignIn: false,
    });
    const { verifyPlatformSession } = await importAuthSession();

    await expect(verifyPlatformSession()).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockRedirect).toHaveBeenCalledExactlyOnceWith("/login");
  });
});
