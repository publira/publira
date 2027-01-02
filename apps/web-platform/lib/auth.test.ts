import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { MfaChallengeKind, MfaMethod } from "@publira/api-client/platform/auth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getPlatformCurrentOperator,
  loginPlatform,
  logoutPlatform,
} from "./auth";
import { PLATFORM_SESSION_CACHE_TAG } from "./auth-shared";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetMe,
  mockLogin,
  mockLogout,
  mockResolveSessionId,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetMe: vi.fn(),
  mockLogin: vi.fn(),
  mockLogout: vi.fn(),
  mockResolveSessionId: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    auth: {
      getMe: mockGetMe,
      login: mockLogin,
      logout: mockLogout,
    },
  },
  buildClientAddressHeaders: () =>
    Promise.resolve({ headers: { "X-Forwarded-For": "203.0.113.7" } }),
  buildSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveSessionId,
}));

// The cache life `dropFailedCacheEntry` sets on an entry that must not be kept.
const UNSTORABLE = { expire: 0, revalidate: 0, stale: 0 };

beforeEach(() => {
  mockResolveSessionId.mockResolvedValue("tok_abc");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("loginPlatform", () => {
  it("returns accessToken and expiresAt when the API succeeds", async () => {
    const expiresAt = "2026-03-22T00:00:00Z";
    mockLogin.mockResolvedValueOnce({
      accessToken: { expiresAt, token: "tok_abc" },
      user: { name: "Admin", publicId: "usr_1", role: "platform_super_admin" },
    });

    const result = await loginPlatform("admin@example.com", "secret", "");
    expect(result).toEqual({
      device: null,
      kind: "session",
      ok: true,
      session: {
        accessToken: "tok_abc",
        expiresAt: Temporal.Instant.from(expiresAt),
      },
    });
    expect(mockLogin).toHaveBeenCalledWith(
      { deviceToken: "", email: "admin@example.com", password: "secret" },
      { headers: { "X-Forwarded-For": "203.0.113.7" } }
    );
  });

  it("presents the browser's device token and hands back the device the API issued", async () => {
    mockLogin.mockResolvedValueOnce({
      accessToken: { expiresAt: "2026-03-22T00:00:00Z", token: "tok_abc" },
      device: { expiresAt: "2026-06-20T00:00:00Z", token: "device-new" },
    });

    const result = await loginPlatform(
      "admin@example.com",
      "secret",
      "device-old"
    );

    expect(mockLogin).toHaveBeenCalledWith(
      expect.objectContaining({ deviceToken: "device-old" }),
      expect.anything()
    );
    expect(result).toMatchObject({
      device: {
        expiresAt: Temporal.Instant.from("2026-06-20T00:00:00Z"),
        token: "device-new",
      },
      kind: "session",
    });
  });

  it("hands back the device a right password was issued even when a second factor is owed", async () => {
    mockLogin.mockResolvedValueOnce({
      device: { expiresAt: "2026-06-20T00:00:00Z", token: "device-new" },
      mfaChallenge: {
        expiresAt: "2026-03-22T00:05:00Z",
        kind: MfaChallengeKind.VERIFY,
        methods: [],
        token: "challenge-token",
      },
    });

    await expect(loginPlatform("a@b.com", "secret", "")).resolves.toMatchObject(
      {
        device: {
          expiresAt: Temporal.Instant.from("2026-06-20T00:00:00Z"),
          token: "device-new",
        },
        kind: "challenge",
      }
    );
  });

  it.each([
    [MfaChallengeKind.VERIFY, "verify"],
    [MfaChallengeKind.ENROLL, "enroll"],
  ] as const)(
    "hands back the challenge a password earns when a second factor is owed (%s)",
    async (kind, challengeKind) => {
      mockLogin.mockResolvedValueOnce({
        mfaChallenge: {
          kind,
          expiresAt: "2026-03-22T00:05:00Z",
          methods: [MfaMethod.PASSKEY],
          token: " challenge-token ",
        },
      });

      await expect(loginPlatform("a@b.com", "secret", "")).resolves.toEqual({
        challengeKind,
        challengeToken: "challenge-token",
        device: null,
        expiresAt: Temporal.Instant.from("2026-03-22T00:05:00Z"),
        kind: "challenge",
        methods: ["passkey"],
        ok: true,
      });
    }
  );

  // A challenge this build has no screen for, no token to answer with, or no
  // readable deadline is a sign-in it cannot finish, and the password was
  // right, so the credentials are not what to blame.
  it.each([
    [
      "a kind it has no screen for",
      {
        expiresAt: "2026-03-22T00:05:00Z",
        kind: MfaChallengeKind.UNSPECIFIED,
        token: "challenge-token",
      },
    ],
    [
      "a token that is only whitespace",
      {
        expiresAt: "2026-03-22T00:05:00Z",
        kind: MfaChallengeKind.VERIFY,
        token: "   ",
      },
    ],
    [
      "an expiry it cannot read",
      {
        expiresAt: "not a timestamp",
        kind: MfaChallengeKind.VERIFY,
        token: "challenge-token",
      },
    ],
  ])(
    "reports a challenge with %s as a processing failure",
    async (_case, mfaChallenge) => {
      mockLogin.mockResolvedValueOnce({ mfaChallenge });

      await expect(loginPlatform("a@b.com", "secret", "")).resolves.toEqual({
        ok: false,
        refusal: "processing",
      });
    }
  );

  it("refuses the credentials when the API returns no session", async () => {
    mockLogin.mockResolvedValueOnce({ user: {} });

    await expect(loginPlatform("a@b.com", "x", "")).resolves.toEqual({
      ok: false,
      refusal: "credentials",
    });
  });

  it("refuses the credentials for authentication failures", async () => {
    mockLogin.mockRejectedValueOnce(
      new ConnectError("invalid credentials", Code.Unauthenticated)
    );

    await expect(loginPlatform("a@b.com", "wrong", "")).resolves.toEqual({
      ok: false,
      refusal: "credentials",
    });
  });

  it("reports too many attempts apart from wrong credentials", async () => {
    mockLogin.mockRejectedValueOnce(
      new ConnectError("rate limited", Code.ResourceExhausted)
    );

    await expect(loginPlatform("a@b.com", "secret", "")).resolves.toEqual({
      ok: false,
      refusal: "rate-limited",
    });
  });

  it("reports a password sign-in that is off apart from wrong credentials", async () => {
    mockLogin.mockRejectedValueOnce(
      new ConnectError("off", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "PASSWORD_SIGN_IN_DISABLED" },
        },
      ])
    );

    await expect(loginPlatform("a@b.com", "secret", "")).resolves.toEqual({
      ok: false,
      refusal: "password-off",
    });
  });

  it("rethrows unexpected errors", async () => {
    mockLogin.mockRejectedValueOnce(new Error("network error"));

    await expect(loginPlatform("a@b.com", "x", "")).rejects.toThrow(
      "network error"
    );
  });
});

describe("logoutPlatform", () => {
  it("does not call the API when accessToken is empty", async () => {
    await logoutPlatform("  ");
    expect(mockLogout).not.toHaveBeenCalled();
  });

  it("calls the API with a valid accessToken", async () => {
    mockLogout.mockResolvedValueOnce({});

    await logoutPlatform("tok_abc");
    expect(mockLogout).toHaveBeenCalledWith(
      {},
      { headers: { Authorization: "Bearer tok_abc" } }
    );
  });

  it("does not throw when the API errors", async () => {
    mockLogout.mockRejectedValueOnce(new Error("network error"));

    await expect(logoutPlatform("tok_abc")).resolves.toBeUndefined();
  });
});

describe("getPlatformCurrentOperator", () => {
  it("returns user information when the API succeeds", async () => {
    mockGetMe.mockResolvedValueOnce({
      user: { name: "Admin", publicId: "usr_1", role: "platform_super_admin" },
    });

    const result = await getPlatformCurrentOperator();
    expect(result).toEqual({
      ok: true,
      operator: {
        name: "Admin",
        publicId: "usr_1",
        role: "platform_super_admin",
      },
    });
    expect(mockGetMe).toHaveBeenCalledWith(
      {},
      { headers: { Authorization: "Bearer tok_abc" } }
    );
    // Filed under the session, so signing out drops the operator read with it.
    expect(mockCacheTag).toHaveBeenCalledWith(PLATFORM_SESSION_CACHE_TAG);
  });

  it("keeps the operator for five minutes", async () => {
    mockGetMe.mockResolvedValueOnce({
      user: { name: "Admin", publicId: "usr_1", role: "platform_super_admin" },
    });

    await getPlatformCurrentOperator();
    // The stale time is how long a browser keeps a console route before it
    // asks again whether the session still stands.
    expect(mockCacheLife).toHaveBeenCalledWith({ stale: 300 });
  });

  it("returns role from the API unchanged", async () => {
    mockGetMe.mockResolvedValueOnce({
      user: { name: "Admin", publicId: "usr_1", role: "super-admin" },
    });

    const result = await getPlatformCurrentOperator();
    expect(result).toEqual({
      ok: true,
      operator: { name: "Admin", publicId: "usr_1", role: "super-admin" },
    });
  });

  it("requires reauthentication without calling the API when the session cannot be resolved", async () => {
    mockResolveSessionId.mockResolvedValueOnce("");

    const result = await getPlatformCurrentOperator();
    expect(result).toEqual({ ok: false, requiresSignIn: true });
    expect(mockGetMe).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenLastCalledWith(UNSTORABLE);
  });

  it("does not require reauthentication when the API returns no user", async () => {
    mockGetMe.mockResolvedValueOnce({});

    await expect(getPlatformCurrentOperator()).resolves.toEqual({
      ok: false,
      requiresSignIn: false,
    });
    // Not kept, so an operator the API comes to know again is not sent back
    // to the login screen for the rest of the entry's life.
    expect(mockCacheLife).toHaveBeenLastCalledWith(UNSTORABLE);
  });

  it.each([
    ["permission_denied", Code.PermissionDenied],
    ["not_found", Code.NotFound],
  ])("does not keep a %s answer", async (_name, code) => {
    mockGetMe.mockRejectedValueOnce(new ConnectError("refused", code));

    await expect(getPlatformCurrentOperator()).resolves.toEqual({
      ok: false,
      requiresSignIn: false,
    });
    // An operator whose platform role is given back is let in on the next
    // request rather than when the entry expires.
    expect(mockCacheLife).toHaveBeenLastCalledWith(UNSTORABLE);
  });

  it("requires reauthentication for an invalid session", async () => {
    mockGetMe.mockRejectedValueOnce(
      new ConnectError("invalid session", Code.Unauthenticated)
    );

    await expect(getPlatformCurrentOperator()).resolves.toEqual({
      ok: false,
      requiresSignIn: true,
    });
    expect(mockCacheLife).toHaveBeenLastCalledWith(UNSTORABLE);
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an unexpected error only outside the cache scope, and logs its cause there", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {
      // Asserted below.
    });

    const error = new ConnectError("boom", Code.Internal);
    mockGetMe.mockRejectedValueOnce(error);

    await expect(getPlatformCurrentOperator()).rejects.toThrow(
      "The signed-in operator could not be read."
    );
    expect(mockCacheLife).toHaveBeenLastCalledWith(UNSTORABLE);
    expect(warn).toHaveBeenCalledWith(
      "[web-platform] getPlatformCurrentOperator failed",
      error
    );
  });
});
