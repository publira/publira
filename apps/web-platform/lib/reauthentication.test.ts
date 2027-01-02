import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetMfaStatus,
  mockGetMyIdentities,
  mockGetPlatformCurrentOperator,
  mockGetSignInClients,
  mockHasStepUpToken,
  mockListPasskeys,
  mockReauthenticate,
  mockResolveAccessToken,
  mockWriteStepUpCookie,
} = vi.hoisted(() => ({
  mockGetMfaStatus: vi.fn(),
  mockGetMyIdentities: vi.fn(),
  mockGetPlatformCurrentOperator: vi.fn(),
  mockGetSignInClients: vi.fn(),
  mockHasStepUpToken: vi.fn(),
  mockListPasskeys: vi.fn(),
  mockReauthenticate: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockWriteStepUpCookie: vi.fn(),
}));

vi.mock("./step-up", () => ({
  hasStepUpToken: mockHasStepUpToken,
  writeStepUpCookie: mockWriteStepUpCookie,
}));

vi.mock("./auth", () => ({
  getPlatformCurrentOperator: mockGetPlatformCurrentOperator,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    auth: {
      getMfaStatus: mockGetMfaStatus,
      listPasskeys: mockListPasskeys,
      reauthenticate: mockReauthenticate,
    },
  },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("./identities", () => ({
  getMyIdentities: mockGetMyIdentities,
  hasIdTokenViolation: vi.fn(),
}));

vi.mock("./sign-in-providers", () => ({
  getSignInClients: mockGetSignInClients,
  toIdTokenMessage: vi.fn(),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

const SESSION_HEADERS = { headers: { Authorization: "Bearer session-token" } };

const STEP_UP = {
  stepUpToken: { expiresAt: "2026-12-11T10:15:00Z", token: "step-up-token" },
};

const refused = (code: Code, reason: string) =>
  new ConnectError("refused", code, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "publira", reason } },
  ]);

beforeEach(() => {
  vi.resetModules();
  mockResolveAccessToken.mockResolvedValue("session-token");
  mockHasStepUpToken.mockResolvedValue(true);
  mockListPasskeys.mockResolvedValue({ passkeys: [] });
  mockGetMyIdentities.mockResolvedValue({
    hasPassword: true,
    identities: [],
    ok: true,
  });
  mockGetSignInClients.mockResolvedValue([]);
  signedInAs("platform_super_admin");
});

const signedInAs = (role: string) => {
  mockGetPlatformCurrentOperator.mockResolvedValue({
    ok: true,
    operator: { role },
  });
};

describe("withReauthentication", () => {
  it("answers what the work answered", async () => {
    const { withReauthentication } = await import("./reauthentication");

    await expect(
      withReauthentication("en", "platform_operator", () =>
        Promise.resolve({ ok: true as const })
      )
    ).resolves.toEqual({ ok: true });
  });

  it("asks for a re-authentication, offering a code to an operator who holds an authenticator, when the API refuses for want of one", async () => {
    mockGetMfaStatus.mockResolvedValueOnce({ enabled: true });

    const { isReauthenticationRequired, withReauthentication } =
      await import("./reauthentication");

    const result = await withReauthentication("en", "platform_operator", () =>
      Promise.reject(
        refused(Code.PermissionDenied, "REAUTHENTICATION_REQUIRED")
      )
    );

    expect(result).toEqual({
      message: "Confirm it's you to make this change.",
      ok: false,
      reauthentication: {
        authenticator: true,
        passkey: false,
        password: true,
        providers: [],
      },
    });
    expect(isReauthenticationRequired(result)).toBe(true);
    expect(mockGetMfaStatus).toHaveBeenCalledWith({}, SESSION_HEADERS);
  });

  it("offers a passkey to an operator who holds one", async () => {
    mockGetMfaStatus.mockResolvedValueOnce({ enabled: false });
    mockListPasskeys.mockResolvedValueOnce({
      passkeys: [
        {
          createdAt: "2026-10-01T09:30:00Z",
          id: "PASSKEY00001",
          lastUsedAt: "",
          name: "Work laptop",
        },
      ],
    });
    const { withReauthentication } = await import("./reauthentication");

    await expect(
      withReauthentication("en", "platform_operator", () =>
        Promise.reject(
          refused(Code.PermissionDenied, "REAUTHENTICATION_REQUIRED")
        )
      )
    ).resolves.toMatchObject({
      reauthentication: { authenticator: false, passkey: true },
    });
  });

  it.each([
    ["cannot be read", new ConnectError("busy", Code.Unavailable)],
    [
      "are not ones this console can use",
      refused(Code.FailedPrecondition, "PASSKEYS_NOT_CONFIGURED"),
    ],
  ])(
    "still offers the password when the passkeys %s",
    async (_case, failure) => {
      mockGetMfaStatus.mockResolvedValueOnce({ enabled: false });
      mockListPasskeys.mockRejectedValueOnce(failure);
      const { withReauthentication } = await import("./reauthentication");

      await expect(
        withReauthentication("en", "platform_operator", () =>
          Promise.reject(
            refused(Code.PermissionDenied, "REAUTHENTICATION_REQUIRED")
          )
        )
      ).resolves.toMatchObject({
        reauthentication: { passkey: false, password: true },
      });
    }
  );

  it("still offers the password when the authenticator cannot be read", async () => {
    mockGetMfaStatus.mockRejectedValueOnce(
      new ConnectError("busy", Code.Unavailable)
    );
    const { withReauthentication } = await import("./reauthentication");

    await expect(
      withReauthentication("en", "platform_operator", () =>
        Promise.reject(
          refused(Code.PermissionDenied, "REAUTHENTICATION_REQUIRED")
        )
      )
    ).resolves.toMatchObject({ reauthentication: { authenticator: false } });
  });

  it("offers the linked providers the platform still has a client for, and no password to an operator without one", async () => {
    mockGetMfaStatus.mockResolvedValueOnce({ enabled: false });
    mockGetMyIdentities.mockResolvedValue({
      hasPassword: false,
      identities: [
        { email: "op@example.com", linkedAt: "", provider: "google" },
        { email: "op@example.com", linkedAt: "", provider: "microsoft" },
      ],
      ok: true,
    });
    mockGetSignInClients.mockResolvedValue([
      { clientId: "id", directoryId: "", provider: "google" },
    ]);
    const { withReauthentication } = await import("./reauthentication");

    await expect(
      withReauthentication("en", "platform_operator", () =>
        Promise.reject(
          refused(Code.PermissionDenied, "REAUTHENTICATION_REQUIRED")
        )
      )
    ).resolves.toMatchObject({
      reauthentication: {
        authenticator: false,
        password: false,
        providers: ["google"],
      },
    });
  });

  it("asks before calling when this browser holds no step-up token", async () => {
    mockHasStepUpToken.mockResolvedValue(false);
    mockGetMfaStatus.mockResolvedValueOnce({ enabled: false });

    const { withReauthentication } = await import("./reauthentication");
    const run = vi.fn(() => Promise.resolve({ ok: true as const }));

    await expect(
      withReauthentication("en", "platform_operator", run)
    ).resolves.toEqual({
      message: "Confirm it's you to make this change.",
      ok: false,
      reauthentication: {
        authenticator: false,
        passkey: false,
        password: true,
        providers: [],
      },
    });
    expect(run).not.toHaveBeenCalled();
  });

  // A weaker role is refused by the API for its role, not asked for a proof
  // that would not admit it.
  it("calls without asking for an operator whose role the operation does not admit", async () => {
    mockHasStepUpToken.mockResolvedValue(false);
    signedInAs("platform_operator");

    const { withReauthentication } = await import("./reauthentication");
    const refusal = new ConnectError("denied", Code.PermissionDenied);

    await expect(
      withReauthentication("en", "platform_super_admin", () =>
        Promise.reject(refusal)
      )
    ).rejects.toBe(refusal);
    expect(mockGetMfaStatus).not.toHaveBeenCalled();
  });

  it("lets any other failure through", async () => {
    const { withReauthentication } = await import("./reauthentication");
    const error = new ConnectError("denied", Code.PermissionDenied);

    await expect(
      withReauthentication("en", "platform_operator", () =>
        Promise.reject(error)
      )
    ).rejects.toBe(error);
  });
});

describe("reauthenticatePlatform", () => {
  it("keeps the step-up token the password earned", async () => {
    mockReauthenticate.mockResolvedValueOnce(STEP_UP);
    const { reauthenticatePlatform } = await import("./reauthentication");

    await expect(
      reauthenticatePlatform({ password: "correct horse" }, "en")
    ).resolves.toEqual({ ok: true });
    expect(mockReauthenticate).toHaveBeenCalledWith(
      { password: "correct horse" },
      SESSION_HEADERS
    );
    expect(mockWriteStepUpCookie).toHaveBeenCalledWith({
      expiresAt: Temporal.Instant.from("2026-12-11T10:15:00Z"),
      token: "step-up-token",
    });
  });

  it("sends a code in place of the password", async () => {
    mockReauthenticate.mockResolvedValueOnce(STEP_UP);
    const { reauthenticatePlatform } = await import("./reauthentication");

    await reauthenticatePlatform({ code: "123456" }, "en");

    expect(mockReauthenticate).toHaveBeenCalledWith(
      { code: "123456" },
      SESSION_HEADERS
    );
  });

  it("puts a wrong password on the password field", async () => {
    mockReauthenticate.mockRejectedValueOnce(
      new ConnectError("invalid password", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "password" }] },
        },
      ])
    );
    const { reauthenticatePlatform } = await import("./reauthentication");

    await expect(
      reauthenticatePlatform({ password: "wrong" }, "en")
    ).resolves.toEqual({
      fieldErrors: { password: "The password is not correct." },
      message: "The password is not correct.",
      ok: false,
    });
    expect(mockWriteStepUpCookie).not.toHaveBeenCalled();
  });

  // A refused code or passkey is `unauthenticated`, as a session that is gone is, and
  // must not sign the operator out.
  it.each([
    ["MFA_INVALID_CODE", "The code is incorrect."],
    ["MFA_PASSKEY_REFUSED", "That passkey was not accepted."],
    ["MFA_LOCKED", "Too many failed attempts."],
  ])(
    "answers a proof refused with %s with a message rather than a sign-out",
    async (reason, message) => {
      mockReauthenticate.mockRejectedValueOnce(
        refused(Code.Unauthenticated, reason)
      );
      const { reauthenticatePlatform } = await import("./reauthentication");

      const result = await reauthenticatePlatform({ code: "000000" }, "en");

      expect(result).toMatchObject({ ok: false });
      expect(result.ok ? "" : result.message).toContain(message);
    }
  );

  it("lets a session that is gone through to the sign-out", async () => {
    const error = new ConnectError("invalid token", Code.Unauthenticated);
    mockReauthenticate.mockRejectedValueOnce(error);
    const { reauthenticatePlatform } = await import("./reauthentication");

    await expect(
      reauthenticatePlatform({ password: "correct horse" }, "en")
    ).rejects.toBe(error);
  });
});
