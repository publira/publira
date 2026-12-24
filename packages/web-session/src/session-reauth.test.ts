import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { verifySessionRejection } from "./index";
import {
  createSessionReauth,
  readSessionRejectionProof,
} from "./session-reauth";

const { mockCookies, mockRedirect } = vi.hoisted(() => ({
  mockCookies: vi.fn(),
  mockRedirect: vi.fn((path: string): never => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
}));

vi.mock("next/headers", () => ({ cookies: mockCookies }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

const SECRET = "test-secret-value-that-is-long-enough-000000";

const unauthenticated = new Error("unauthenticated");

const mockResolveAccessToken = vi.fn<() => Promise<string>>();

const {
  redirectToLogin,
  redirectToLoginIfSessionRejected,
  requireSession,
  withSessionReauth,
} = createSessionReauth({
  buildRejectedLoginPath: (locale: string, returnTo: string) =>
    Promise.resolve(`/${locale}/login?returnTo=${returnTo}`),
  isUnauthenticatedError: (cause) => cause === unauthenticated,
  resolveAccessToken: mockResolveAccessToken,
});

const LOGIN_REDIRECT = "NEXT_REDIRECT:/en/login?returnTo=/my";

const cookieStore = (value?: string) => ({
  get: (name: string) =>
    name === "session" && value !== undefined ? { value } : undefined,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockResolveAccessToken.mockResolvedValue("access-token");
});

describe("readSessionRejectionProof", () => {
  beforeEach(() => {
    vi.stubEnv("PUBLIRA_AUTH_SECRET", SECRET);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("proves the rejection of the cookie the request came with", async () => {
    mockCookies.mockResolvedValueOnce(cookieStore("sealed"));

    const proof = await readSessionRejectionProof("session");

    await expect(
      verifySessionRejection(proof ?? "", "sealed", SECRET)
    ).resolves.toBe(true);
  });

  it("makes no proof for a request without the cookie", async () => {
    mockCookies.mockResolvedValueOnce(cookieStore());

    await expect(readSessionRejectionProof("session")).resolves.toBe(undefined);
  });
});

describe("createSessionReauth", () => {
  it("redirects to the login path the app builds for the target", async () => {
    await expect(redirectToLogin("en", "/my")).rejects.toThrow(LOGIN_REDIRECT);
  });

  it("redirects when any read reported a rejected session, and only then", async () => {
    await expect(
      redirectToLoginIfSessionRejected(
        [{ ok: true }, { ok: false, requiresSignIn: true }],
        "en",
        "/my"
      )
    ).rejects.toThrow(LOGIN_REDIRECT);

    mockRedirect.mockClear();
    await redirectToLoginIfSessionRejected(
      [{ ok: false, requiresSignIn: false }, { ok: true }],
      "en",
      "/my"
    );
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("requires a session, answering its token or redirecting", async () => {
    await expect(requireSession("en", "/my")).resolves.toBe("access-token");
    expect(mockRedirect).not.toHaveBeenCalled();

    mockResolveAccessToken.mockResolvedValueOnce("");
    await expect(requireSession("en", "/my")).rejects.toThrow(LOGIN_REDIRECT);
  });

  it("answers what an authenticated call answers", async () => {
    await expect(
      withSessionReauth(() => Promise.resolve("ok"), "en", "/my")
    ).resolves.toBe("ok");
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("redirects without making the call when there is no session", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");
    const run = vi.fn();

    await expect(withSessionReauth(run, "en", "/my")).rejects.toThrow(
      LOGIN_REDIRECT
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("redirects when the API rejects the session", async () => {
    await expect(
      withSessionReauth(() => Promise.reject(unauthenticated), "en", "/my")
    ).rejects.toThrow(LOGIN_REDIRECT);
  });

  // A wrong password must not sign anyone out over a typo.
  it("leaves every other failure to the caller", async () => {
    const failure = new Error("invalid current password");

    await expect(
      withSessionReauth(() => Promise.reject(failure), "en", "/my")
    ).rejects.toBe(failure);
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
