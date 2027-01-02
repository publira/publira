import { MfaChallengeKind, MfaMethod } from "@publira/api-client/admin/auth";
import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  acceptTenantAdminInvitation,
  changeAdminPassword,
  confirmAdminEmailChange,
  confirmAdminPasswordReset,
  getAdminCurrentUser,
  getTenantAdminInvitationState,
  isAdminSessionValid,
  isTenantAdminRole,
  isTenantEditorRole,
  loginAdmin,
  requestAdminEmailChange,
  requestAdminPasswordReset,
  tenantAdminInvitationCacheTag,
} from "./auth";
import { ADMIN_SESSION_CACHE_TAG } from "./auth-shared";
import { getMessagesFor } from "./messages";

const {
  mockAcceptTenantAdminInvitation,
  mockCacheLife,
  mockCacheTag,
  mockChangePassword,
  mockConfirmEmailChange,
  mockConfirmPasswordReset,
  mockGetMe,
  mockGetAccessToken,
  mockGetTenantAdminInvitationState,
  mockLogin,
  mockRequestEmailChange,
  mockRequestPasswordReset,
} = vi.hoisted(() => ({
  mockAcceptTenantAdminInvitation: vi.fn(),
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockChangePassword: vi.fn(),
  mockConfirmEmailChange: vi.fn(),
  mockConfirmPasswordReset: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetMe: vi.fn(),
  mockGetTenantAdminInvitationState: vi.fn(),
  mockLogin: vi.fn(),
  mockRequestEmailChange: vi.fn(),
  mockRequestPasswordReset: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("next/headers", () => ({
  headers: () =>
    Promise.resolve(new Headers({ "x-forwarded-for": "203.0.113.7" })),
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("@publira/api-client/admin/client", () => ({
  createAdminApiClient: () => ({
    auth: {
      acceptTenantAdminInvitation: mockAcceptTenantAdminInvitation,
      changePassword: mockChangePassword,
      confirmEmailChange: mockConfirmEmailChange,
      confirmPasswordReset: mockConfirmPasswordReset,
      createSession: vi.fn(),
      deleteSession: vi.fn(),
      getMe: mockGetMe,
      getTenantAdminInvitationState: mockGetTenantAdminInvitationState,
      login: mockLogin,
      requestEmailChange: mockRequestEmailChange,
      requestPasswordReset: mockRequestPasswordReset,
    },
  }),
}));

/** What a call made for a signed-out operator carries from the request above. */
const CLIENT_ADDRESS_OPTIONS = {
  headers: { "X-Forwarded-For": "203.0.113.7" },
};

beforeEach(() => {
  mockGetAccessToken.mockResolvedValue("valid-token");
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The API's refusal while the console takes no password. */
const passwordSignInOffError = () =>
  new ConnectError("refused", Code.FailedPrecondition, undefined, [
    {
      desc: ErrorInfoSchema,
      value: {
        domain: "publira",
        reason: RPC_ERROR_REASON.passwordSignInDisabled,
      },
    },
  ]);

describe("loginAdmin", () => {
  const credentials = ["admin@example.com", "hunter2", "tenant_001"] as const;

  it("reports the session a password alone finished the login with", async () => {
    mockLogin.mockResolvedValueOnce({
      accessToken: { expiresAt: "2026-09-03T00:00:00Z", token: "session" },
    });

    const result = await loginAdmin(...credentials, "en", "");

    expect(result).toEqual({
      accessToken: "session",
      device: null,
      expiresAt: Temporal.Instant.from("2026-09-03T00:00:00Z"),
      kind: "session",
      ok: true,
    });
    expect(mockLogin).toHaveBeenCalledWith(
      {
        deviceToken: "",
        email: "admin@example.com",
        password: "hunter2",
        tenant: { tenantId: "tenant_001" },
      },
      CLIENT_ADDRESS_OPTIONS
    );
  });

  it("presents the browser's device token and hands back the device the API issued", async () => {
    mockLogin.mockResolvedValueOnce({
      accessToken: { expiresAt: "2026-09-03T00:00:00Z", token: "session" },
      device: { expiresAt: "2026-12-02T00:00:00Z", token: "device-new" },
    });

    const result = await loginAdmin(...credentials, "en", "device-old");

    expect(mockLogin).toHaveBeenCalledWith(
      expect.objectContaining({ deviceToken: "device-old" }),
      expect.anything()
    );
    expect(result).toMatchObject({
      device: {
        expiresAt: Temporal.Instant.from("2026-12-02T00:00:00Z"),
        token: "device-new",
      },
      kind: "session",
    });
  });

  it("hands back the device a right password was issued even when a second factor is owed", async () => {
    mockLogin.mockResolvedValueOnce({
      device: { expiresAt: "2026-12-02T00:00:00Z", token: "device-new" },
      mfaChallenge: {
        expiresAt: "2026-09-03T00:05:00Z",
        kind: MfaChallengeKind.VERIFY,
        methods: [MfaMethod.TOTP],
        token: "challenge",
      },
    });

    const result = await loginAdmin(...credentials, "en", "");

    expect(result).toMatchObject({
      device: {
        expiresAt: Temporal.Instant.from("2026-12-02T00:00:00Z"),
        token: "device-new",
      },
      kind: "challenge",
    });
  });

  it("reports the challenge an account owing a code earned instead", async () => {
    mockLogin.mockResolvedValueOnce({
      mfaChallenge: {
        expiresAt: "2026-09-03T00:05:00Z",
        kind: MfaChallengeKind.VERIFY,
        methods: [MfaMethod.TOTP],
        token: "challenge",
      },
    });

    const result = await loginAdmin(...credentials, "en", "");

    expect(result).toEqual({
      challengeKind: "verify",
      challengeToken: "challenge",
      device: null,
      expiresAt: Temporal.Instant.from("2026-09-03T00:05:00Z"),
      kind: "challenge",
      methods: ["totp"],
      ok: true,
    });
  });

  it("names the factors a challenge can be answered with, leaving out one this console has no screen for", async () => {
    mockLogin.mockResolvedValueOnce({
      mfaChallenge: {
        expiresAt: "2026-09-03T00:05:00Z",
        kind: MfaChallengeKind.VERIFY,
        methods: [MfaMethod.PASSKEY, MfaMethod.UNSPECIFIED, MfaMethod.TOTP],
        token: "challenge",
      },
    });

    const result = await loginAdmin(...credentials, "en", "");

    expect(result).toMatchObject({
      kind: "challenge",
      methods: ["passkey", "totp"],
    });
  });

  it("names the enrollment a tenant holds an administrator at", async () => {
    mockLogin.mockResolvedValueOnce({
      mfaChallenge: {
        expiresAt: "2026-09-03T00:05:00Z",
        kind: MfaChallengeKind.ENROLL,
        methods: [],
        token: "challenge",
      },
    });

    const result = await loginAdmin(...credentials, "en", "");

    expect(result).toMatchObject({
      challengeKind: "enroll",
      kind: "challenge",
    });
  });

  it("refuses a challenge with no token to spend", async () => {
    mockLogin.mockResolvedValueOnce({
      mfaChallenge: {
        expiresAt: "2026-09-03T00:05:00Z",
        kind: MfaChallengeKind.VERIFY,
        methods: [MfaMethod.TOTP],
        token: "   ",
      },
    });

    const result = await loginAdmin(...credentials, "en", "");

    expect(result).toMatchObject({ ok: false });
  });

  it("refuses a challenge whose expiry cannot be read", async () => {
    mockLogin.mockResolvedValueOnce({
      mfaChallenge: {
        expiresAt: "not-a-date",
        kind: MfaChallengeKind.VERIFY,
        methods: [MfaMethod.TOTP],
        token: "challenge",
      },
    });

    const result = await loginAdmin(...credentials, "en", "");

    expect(result).toMatchObject({ ok: false });
  });

  it("refuses a session whose expiry cannot be read", async () => {
    mockLogin.mockResolvedValueOnce({
      accessToken: { expiresAt: "not-a-date", token: "session" },
    });

    const result = await loginAdmin(...credentials, "en", "");

    expect(result).toMatchObject({ ok: false });
  });

  it("refuses a challenge kind this console has no screen for", async () => {
    mockLogin.mockResolvedValueOnce({
      mfaChallenge: {
        expiresAt: "2026-09-03T00:05:00Z",
        kind: MfaChallengeKind.UNSPECIFIED,
        methods: [],
        token: "challenge",
      },
    });

    const result = await loginAdmin(...credentials, "en", "");

    // Signing in on the password alone would make the second factor optional.
    expect(result).toEqual({
      message: "Could not sign you in. Please try again later.",
      ok: false,
    });
  });

  it("says the email address or password is incorrect when the credentials are refused", async () => {
    mockLogin.mockRejectedValueOnce(
      new ConnectError("invalid credentials", Code.Unauthenticated)
    );
    const t = await getMessagesFor("en");

    await expect(loginAdmin(...credentials, "en", "")).resolves.toEqual({
      message: t("admin.auth.errors.login_failed"),
      ok: false,
    });
  });

  // Too many attempts are refused before the password is checked, so the
  // person may well have typed it correctly.
  it("says the password sign-in is off, not that the password is wrong", async () => {
    mockLogin.mockRejectedValueOnce(passwordSignInOffError());

    await expect(loginAdmin(...credentials, "en", "")).resolves.toMatchObject({
      message: expect.stringContaining(
        "Password sign-in to this console is off"
      ),
      ok: false,
    });
  });

  it("asks the person to wait, not to check their password, after too many attempts", async () => {
    mockLogin.mockRejectedValueOnce(
      new ConnectError("rate limited", Code.ResourceExhausted)
    );
    const t = await getMessagesFor("en");

    await expect(loginAdmin(...credentials, "en", "")).resolves.toEqual({
      message: t("errors.rpc.rate_limited"),
      ok: false,
    });
  });
});

/** What `dropFailedCacheEntry` sets: the entry is never stored. */
const droppedEntry = { expire: 0, revalidate: 0, stale: 0 };

describe("getAdminCurrentUser", () => {
  it("keeps the operator for five minutes under the session tag", async () => {
    mockGetMe.mockResolvedValueOnce({
      user: { name: "Jane Doe", publicId: "user-001", role: "admin" },
    });
    await getAdminCurrentUser("tenant_001");
    // The stale time is how long a browser keeps a console route before it
    // asks again whether the session still stands.
    expect(mockCacheLife).toHaveBeenCalledWith({ stale: 300 });
    expect(mockCacheTag).toHaveBeenCalledWith(ADMIN_SESSION_CACHE_TAG);
  });

  it("asks for a fresh login for an empty accessToken", async () => {
    mockGetAccessToken.mockResolvedValueOnce("");
    const result = await getAdminCurrentUser("tenant_001");
    expect(result).toEqual({ ok: false, requiresSignIn: true });
    expect(mockGetMe).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("fails without asking for a fresh login when the API returns no user", async () => {
    mockGetMe.mockResolvedValueOnce({});
    const result = await getAdminCurrentUser("tenant_001");
    expect(result).toEqual({ ok: false, requiresSignIn: false });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("does not ask for a fresh login when the API returns a user with an empty publicId", async () => {
    mockGetMe.mockResolvedValueOnce({
      user: { name: "Test User", publicId: "", role: "admin" },
    });
    const result = await getAdminCurrentUser("tenant_001");
    expect(result).toEqual({ ok: false, requiresSignIn: false });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("returns the user read from a valid response", async () => {
    mockGetMe.mockResolvedValueOnce({
      user: { name: "Jane Doe", publicId: "user-001", role: "admin" },
    });
    const result = await getAdminCurrentUser("tenant_001");
    expect(result).toEqual({
      ok: true,
      user: { name: "Jane Doe", publicId: "user-001", role: "admin" },
    });
    expect(mockCacheLife).not.toHaveBeenCalledWith(droppedEntry);
  });

  it("passes the access token from getAccessToken straight to the API", async () => {
    mockGetAccessToken.mockResolvedValueOnce("valid-token");
    mockGetMe.mockResolvedValueOnce({
      user: { name: "Test User", publicId: "user-001", role: "admin" },
    });
    await getAdminCurrentUser("tenant_001");
    expect(mockGetMe).toHaveBeenCalledWith(
      expect.objectContaining({
        tenant: { tenantId: "tenant_001" },
      }),
      { headers: { Authorization: "Bearer valid-token" } }
    );
  });

  it("fails without asking for a fresh login on a permission error, and keeps that answer cached", async () => {
    mockGetMe.mockRejectedValueOnce(
      new ConnectError("forbidden", Code.PermissionDenied)
    );
    const result = await getAdminCurrentUser("tenant_001");
    expect(result).toEqual({ ok: false, requiresSignIn: false });
    expect(mockCacheLife).not.toHaveBeenCalledWith(droppedEntry);
  });

  it("asks for a fresh login when the session is rejected", async () => {
    mockGetMe.mockRejectedValueOnce(
      new ConnectError("invalid token", Code.Unauthenticated)
    );
    const result = await getAdminCurrentUser("tenant_001");
    expect(result).toEqual({ ok: false, requiresSignIn: true });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an unexpected error only outside the cache scope, and logs its cause there", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {
      // Asserted below.
    });

    const error = new Error("Network error");
    mockGetMe.mockRejectedValueOnce(error);
    await expect(getAdminCurrentUser("tenant_001")).rejects.toThrow(
      "The signed-in operator could not be read."
    );
    expect(mockCacheLife).toHaveBeenCalledWith(droppedEntry);
    expect(warn).toHaveBeenCalledWith(
      "[web-admin] getAdminCurrentUser failed",
      error
    );
  });

  it("returns a user whose name and role are empty as long as it has a publicId", async () => {
    mockGetMe.mockResolvedValueOnce({
      user: { name: "  ", publicId: "user-002", role: "" },
    });
    const result = await getAdminCurrentUser("tenant_001");
    expect(result).toEqual({
      ok: true,
      user: { name: "", publicId: "user-002", role: "" },
    });
  });
});

describe("isAdminSessionValid", () => {
  it("returns false for an empty accessToken", async () => {
    mockGetAccessToken.mockResolvedValueOnce("");
    const result = await isAdminSessionValid("tenant_001");
    expect(result).toBe(false);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("returns true when a valid user comes back", async () => {
    mockGetMe.mockResolvedValueOnce({
      user: { name: "Test User", publicId: "user-001", role: "admin" },
    });
    const result = await isAdminSessionValid("tenant_001");
    expect(result).toBe(true);
    expect(mockCacheLife).not.toHaveBeenCalledWith(droppedEntry);
  });

  it("returns false on an expected error", async () => {
    mockGetMe.mockRejectedValueOnce(
      new ConnectError("forbidden", Code.PermissionDenied)
    );
    const result = await isAdminSessionValid("tenant_001");
    expect(result).toBe(false);
    expect(mockCacheLife).not.toHaveBeenCalledWith(droppedEntry);
  });

  it("throws an unexpected error", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {
      // The cause is logged inside the cache scope; not under test here.
    });
    mockGetMe.mockRejectedValueOnce(new Error("Unauthorized"));
    await expect(isAdminSessionValid("tenant_001")).rejects.toThrow(
      "The signed-in operator could not be read."
    );
  });
});

describe("isTenantAdminRole", () => {
  it("allows tenant_admin", () => {
    expect(isTenantAdminRole("tenant_admin")).toBe(true);
  });

  it("allows admin as well", () => {
    expect(isTenantAdminRole("admin")).toBe(true);
  });

  it("rejects editor", () => {
    expect(isTenantAdminRole("editor")).toBe(false);
  });

  it("normalizes mixed case and whitespace before deciding", () => {
    expect(isTenantAdminRole("  TENANT_ADMIN ")).toBe(true);
  });

  it.each(["tenant_editor", "tenant_auditor", "tenant_member", ""])(
    "rejects %j",
    (role) => {
      expect(isTenantAdminRole(role)).toBe(false);
    }
  );
});

describe("isTenantEditorRole", () => {
  it.each(["tenant_admin", "admin", "tenant_editor", "  TENANT_EDITOR "])(
    "allows %j",
    (role) => {
      expect(isTenantEditorRole(role)).toBe(true);
    }
  );

  it.each(["tenant_auditor", "tenant_member", "editor", "", null, undefined])(
    "rejects %j",
    (role) => {
      expect(isTenantEditorRole(role)).toBe(false);
    }
  );
});

/** The API's refusal of the new password in `field`, for `reason`. */
const fieldViolationError = (field: string, reason: string): ConnectError =>
  new ConnectError("refused", Code.InvalidArgument, undefined, [
    {
      desc: BadRequestSchema,
      value: { fieldViolations: [{ field, reason }] },
    },
  ]);

describe("tenant admin invitation", () => {
  it("reads the state of an invitation", async () => {
    mockGetTenantAdminInvitationState.mockResolvedValueOnce({
      accountExists: true,
      email: "editor@example.com",
      expiresAt: "2026-03-31T00:00:00Z",
      role: "tenant_editor",
      status: "pending",
    });

    await expect(
      getTenantAdminInvitationState("tenant_001", "token_001")
    ).resolves.toEqual({
      accountExists: true,
      email: "editor@example.com",
      expiresAt: "2026-03-31T00:00:00Z",
      role: "tenant_editor",
      status: "pending",
    });
  });

  it("reads the invitation in a private cache scope kept out of prefetches", async () => {
    mockGetTenantAdminInvitationState.mockResolvedValueOnce({
      accountExists: false,
      email: "invitee@example.com",
      expiresAt: "2026-03-31T00:00:00Z",
      role: "tenant_admin",
      status: "pending",
    });

    await getTenantAdminInvitationState("tenant_001", " token_001 ");

    expect(mockGetTenantAdminInvitationState).toHaveBeenCalledWith({
      tenant: { tenantId: "tenant_001" },
      token: "token_001",
    });
    expect(mockCacheLife).toHaveBeenCalledWith({ stale: 0 });
    expect(mockCacheTag).toHaveBeenCalledWith(
      tenantAdminInvitationCacheTag("tenant_001")
    );
    expect(mockCacheLife).not.toHaveBeenCalledWith(droppedEntry);
  });

  it("answers no invitation for a token the API does not know", async () => {
    mockGetTenantAdminInvitationState.mockRejectedValueOnce(
      new ConnectError("invitation not found", Code.NotFound)
    );

    await expect(
      getTenantAdminInvitationState("tenant_001", "token_001")
    ).resolves.toBeNull();
    expect(mockCacheLife).not.toHaveBeenCalledWith(droppedEntry);
  });

  it("throws an unexpected failure outside the cache scope, with the entry dropped", async () => {
    mockGetTenantAdminInvitationState.mockRejectedValueOnce(
      new ConnectError("session missing", Code.Unauthenticated)
    );

    await expect(
      getTenantAdminInvitationState("tenant_001", "token_001")
    ).rejects.toThrow("The invitation could not be read.");
    expect(mockCacheLife).toHaveBeenCalledWith(droppedEntry);
  });

  it("skips the API for an empty token", async () => {
    await expect(
      getTenantAdminInvitationState("tenant_001", "  ")
    ).resolves.toBeNull();
    expect(mockGetTenantAdminInvitationState).not.toHaveBeenCalled();
  });

  it("accepts an invitation", async () => {
    mockAcceptTenantAdminInvitation.mockResolvedValueOnce({
      accepted: true,
      accountCreated: true,
    });

    await expect(
      acceptTenantAdminInvitation(
        "tenant_001",
        "token_001",
        "en",
        "Jane Doe",
        "password"
      )
    ).resolves.toEqual({
      accepted: true,
      accountCreated: true,
      ok: true,
    });
  });

  it("sends the password with the spaces typed around it", async () => {
    mockAcceptTenantAdminInvitation.mockResolvedValueOnce({
      accepted: true,
      accountCreated: true,
    });

    await acceptTenantAdminInvitation(
      "tenant_001",
      "token_001",
      "en",
      "Jane Doe",
      "  correct horse  "
    );

    expect(mockAcceptTenantAdminInvitation).toHaveBeenCalledWith(
      expect.objectContaining({ password: "  correct horse  " })
    );
  });

  it.each([
    ["PASSWORD_TOO_SHORT", "Enter a password of at least 8 characters."],
    ["PASSWORD_TOO_LONG", "This password is too long. Enter a shorter one."],
    [
      "PASSWORD_TOO_COMMON",
      "This password is too common to use, or is your email address. Enter a different one.",
    ],
  ])("says why the API refused the password (%s)", async (reason, message) => {
    mockAcceptTenantAdminInvitation.mockRejectedValueOnce(
      fieldViolationError("password", reason)
    );

    await expect(
      acceptTenantAdminInvitation(
        "tenant_001",
        "token_001",
        "en",
        "Jane Doe",
        "short"
      )
    ).resolves.toEqual({ message, ok: false });
  });

  it("keeps the shared wording for another field the API refused", async () => {
    mockAcceptTenantAdminInvitation.mockRejectedValueOnce(
      fieldViolationError("name", "")
    );

    await expect(
      acceptTenantAdminInvitation("tenant_001", "token_001", "en", "", "")
    ).resolves.toEqual({
      message: "The submitted values are invalid. Check them and try again.",
      ok: false,
    });
  });

  it("says the password sign-in is off, not that the invitation expired", async () => {
    mockAcceptTenantAdminInvitation.mockRejectedValueOnce(
      passwordSignInOffError()
    );

    await expect(
      acceptTenantAdminInvitation("tenant_001", "token_001", "en")
    ).resolves.toEqual({
      message: expect.stringContaining(
        "Password sign-in to this console is off"
      ),
      ok: false,
    });
  });

  it("translates an expired error", async () => {
    mockAcceptTenantAdminInvitation.mockRejectedValueOnce(
      new ConnectError("invitation expired", Code.FailedPrecondition)
    );

    await expect(
      acceptTenantAdminInvitation("tenant_001", "token_001", "en")
    ).resolves.toEqual({
      message:
        "This invitation link has expired. Ask an administrator to send a new one.",
      ok: false,
    });
  });
});

describe("admin password reset", () => {
  it("sends the password reset mail", async () => {
    mockRequestPasswordReset.mockResolvedValueOnce({ requested: true });

    await expect(
      requestAdminPasswordReset("tenant_001", "admin@example.com", "en")
    ).resolves.toEqual({ ok: true, requested: true });
  });

  it("names the operator's address, so the mail allowance is theirs rather than the console's", async () => {
    mockRequestPasswordReset.mockResolvedValueOnce({ requested: true });

    await requestAdminPasswordReset("tenant_001", "admin@example.com", "en");

    expect(mockRequestPasswordReset).toHaveBeenCalledWith(
      expect.anything(),
      CLIENT_ADDRESS_OPTIONS
    );
  });

  it("translates an input error from sending the password reset mail", async () => {
    mockRequestPasswordReset.mockRejectedValueOnce(
      new ConnectError("invalid email address", Code.InvalidArgument)
    );

    await expect(
      requestAdminPasswordReset("tenant_001", "invalid", "en")
    ).resolves.toEqual({
      message: "Check the email address.",
      ok: false,
    });
  });

  it("resets the password", async () => {
    mockConfirmPasswordReset.mockResolvedValueOnce({ confirmed: true });

    await expect(
      confirmAdminPasswordReset("tenant_001", "token_001", "password123", "en")
    ).resolves.toEqual({ confirmed: true, ok: true });
    expect(mockConfirmPasswordReset).toHaveBeenCalledWith(
      {
        newPassword: "password123",
        tenant: { tenantId: "tenant_001" },
        token: "token_001",
      },
      CLIENT_ADDRESS_OPTIONS
    );
  });

  it("sends the new password with the spaces typed around it", async () => {
    mockConfirmPasswordReset.mockResolvedValueOnce({ confirmed: true });

    await confirmAdminPasswordReset(
      "tenant_001",
      "token_001",
      "  correct horse  ",
      "en"
    );

    expect(mockConfirmPasswordReset).toHaveBeenCalledWith(
      expect.objectContaining({ newPassword: "  correct horse  " }),
      expect.anything()
    );
  });

  it("turns an expired token into the expired path", async () => {
    mockConfirmPasswordReset.mockRejectedValueOnce(
      new ConnectError("password reset token expired", Code.FailedPrecondition)
    );

    await expect(
      confirmAdminPasswordReset("tenant_001", "token_001", "password123", "en")
    ).resolves.toEqual({
      message: "This reset link has expired. Request the reset email again.",
      ok: false,
      reason: "expired",
    });
  });

  // The API leaves the link unspent when it refuses the password, so a refusal
  // for the password keeps the operator on the form rather than the
  // invalid-link screen.
  it.each([
    ["PASSWORD_TOO_SHORT", "Enter a password of at least 8 characters."],
    ["PASSWORD_TOO_LONG", "This password is too long. Enter a shorter one."],
    [
      "PASSWORD_TOO_COMMON",
      "This password is too common to use, or is your email address. Enter a different one.",
    ],
  ])(
    "keeps the form open saying why the API refused the password (%s)",
    async (reason, message) => {
      mockConfirmPasswordReset.mockRejectedValueOnce(
        fieldViolationError("new_password", reason)
      );

      await expect(
        confirmAdminPasswordReset("tenant_001", "token_001", "short", "en")
      ).resolves.toEqual({ message, ok: false, reason: "password" });
    }
  );

  it("turns an invalid token into the invalid path", async () => {
    mockConfirmPasswordReset.mockRejectedValueOnce(
      new ConnectError("password reset token not found", Code.NotFound)
    );

    await expect(
      confirmAdminPasswordReset("tenant_001", "token_001", "password123", "en")
    ).resolves.toEqual({
      message: "This reset link is invalid. Request the reset email again.",
      ok: false,
      reason: "invalid",
    });
  });
});

const requestEmailChange = () =>
  requestAdminEmailChange(
    "tenant_001",
    "admin@example.com",
    "new@example.net",
    "hunter2",
    "en"
  );

describe("requestAdminEmailChange", () => {
  it("reports the change requested", async () => {
    mockRequestEmailChange.mockResolvedValueOnce({ requested: true });

    await expect(requestEmailChange()).resolves.toEqual({
      ok: true,
      requested: true,
    });
  });

  it.each([
    [
      "EMAIL_REFUSED",
      "This tenant does not accept this email address. Use another email address.",
    ],
    [
      "EMAIL_DISPOSABLE_DOMAIN",
      "This tenant does not accept addresses from disposable email services. Use another email address.",
    ],
  ])(
    "says the tenant does not accept the new address (%s)",
    async (reason, message) => {
      mockRequestEmailChange.mockRejectedValueOnce(
        fieldViolationError("new_email", reason)
      );

      await expect(requestEmailChange()).resolves.toEqual({
        message,
        ok: false,
      });
    }
  );

  it("says the password is not correct when the API refuses it", async () => {
    mockRequestEmailChange.mockRejectedValueOnce(
      fieldViolationError("current_password", "")
    );

    await expect(requestEmailChange()).resolves.toEqual({
      message: "That password is not correct.",
      ok: false,
    });
  });

  it.each([
    ["new_email", ""],
    ["current_email", "EMAIL_REFUSED"],
  ])(
    "keeps the shared wording for another invalid argument (%s %s)",
    async (field, reason) => {
      mockRequestEmailChange.mockRejectedValueOnce(
        fieldViolationError(field, reason)
      );

      await expect(requestEmailChange()).resolves.toEqual({
        message: "Please check the information you entered.",
        ok: false,
      });
    }
  );

  it("says the address is in use when the API answers a conflict", async () => {
    mockRequestEmailChange.mockRejectedValueOnce(
      new ConnectError("email taken", Code.AlreadyExists)
    );

    await expect(requestEmailChange()).resolves.toEqual({
      message: "That email address is already in use.",
      ok: false,
    });
  });
});

const changePassword = () =>
  changeAdminPassword("tenant_001", "hunter2", "correct-horse", "en");

describe("changeAdminPassword", () => {
  it("answers the session that replaces the one the change ended", async () => {
    mockChangePassword.mockResolvedValueOnce({
      accessToken: { expiresAt: "2026-09-03T00:00:00Z", token: "replacement" },
    });

    await expect(changePassword()).resolves.toEqual({
      accessToken: "replacement",
      expiresAt: Temporal.Instant.from("2026-09-03T00:00:00Z"),
      ok: true,
    });
    expect(mockChangePassword).toHaveBeenCalledWith(
      {
        currentPassword: "hunter2",
        newPassword: "correct-horse",
        tenant: { tenantId: "tenant_001" },
      },
      { headers: { Authorization: "Bearer valid-token" } }
    );
  });

  it.each([
    [
      "current_password",
      "",
      { currentPassword: "That password is not correct." },
    ],
    [
      "new_password",
      "PASSWORD_TOO_SHORT",
      { newPassword: "Enter a password of at least 8 characters." },
    ],
    [
      "new_password",
      "PASSWORD_TOO_LONG",
      { newPassword: "This password is too long. Enter a shorter one." },
    ],
    [
      "new_password",
      "PASSWORD_TOO_COMMON",
      {
        newPassword:
          "This password is too common to use, or is your email address. Enter a different one.",
      },
    ],
    [
      "new_password",
      "",
      {
        newPassword:
          "Enter a new password that is different from your current one.",
      },
    ],
  ])(
    "names the field the API refused (%s %s)",
    async (field, reason, fieldErrors) => {
      mockChangePassword.mockRejectedValueOnce(
        fieldViolationError(field, reason)
      );

      await expect(changePassword()).resolves.toEqual({
        fieldErrors,
        message: "The submitted values are invalid. Check them and try again.",
        ok: false,
      });
    }
  );

  it("blames neither password once the account is out of attempts", async () => {
    mockChangePassword.mockRejectedValueOnce(
      new ConnectError("too many attempts", Code.ResourceExhausted)
    );

    const result = await changePassword();

    expect(result).toMatchObject({ fieldErrors: undefined, ok: false });
  });

  it("throws a rejected session for the Action to send to sign-in", async () => {
    const rejected = new ConnectError("no session", Code.Unauthenticated);
    mockChangePassword.mockRejectedValueOnce(rejected);

    await expect(changePassword()).rejects.toBe(rejected);
  });
});

describe("confirmAdminEmailChange", () => {
  it("confirms the change with the operator's address", async () => {
    mockConfirmEmailChange.mockResolvedValueOnce({
      changed: true,
      confirmed: true,
      pendingConfirmationFor: "",
    });

    await expect(
      confirmAdminEmailChange("tenant_001", "token_001")
    ).resolves.toEqual({
      changed: true,
      confirmed: true,
      pendingConfirmationFor: "",
    });
    expect(mockConfirmEmailChange).toHaveBeenCalledWith(
      { tenant: { tenantId: "tenant_001" }, token: "token_001" },
      CLIENT_ADDRESS_OPTIONS
    );
  });
});
