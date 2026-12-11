import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockGetMfaStatus,
  mockReauthenticate,
  mockResolveAccessToken,
  mockWriteStepUpCookie,
} = vi.hoisted(() => ({
  mockGetMfaStatus: vi.fn(),
  mockReauthenticate: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockWriteStepUpCookie: vi.fn(),
}));

vi.mock("./step-up", () => ({
  writeStepUpCookie: mockWriteStepUpCookie,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    auth: {
      getMfaStatus: mockGetMfaStatus,
      reauthenticate: mockReauthenticate,
    },
  },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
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
  vi.clearAllMocks();
  vi.resetModules();
  mockResolveAccessToken.mockResolvedValue("session-token");
});

describe("withReauthentication", () => {
  it("answers what the work answered", async () => {
    const { withReauthentication } = await import("./reauthentication");

    await expect(
      withReauthentication("en", () => Promise.resolve({ ok: true as const }))
    ).resolves.toEqual({ ok: true });
  });

  it("asks for a re-authentication, offering a code to an operator who holds an authenticator, when the API refuses for want of one", async () => {
    mockGetMfaStatus.mockResolvedValueOnce({ enabled: true });

    const { isReauthenticationRequired, withReauthentication } =
      await import("./reauthentication");

    const result = await withReauthentication("en", () =>
      Promise.reject(
        refused(Code.PermissionDenied, "REAUTHENTICATION_REQUIRED")
      )
    );

    expect(result).toEqual({
      message: "Confirm it's you to make this change.",
      ok: false,
      reauthentication: { authenticator: true },
    });
    expect(isReauthenticationRequired(result)).toBe(true);
    expect(mockGetMfaStatus).toHaveBeenCalledWith({}, SESSION_HEADERS);
  });

  it("still offers the password when the authenticator cannot be read", async () => {
    mockGetMfaStatus.mockRejectedValueOnce(
      new ConnectError("busy", Code.Unavailable)
    );
    const { withReauthentication } = await import("./reauthentication");

    await expect(
      withReauthentication("en", () =>
        Promise.reject(
          refused(Code.PermissionDenied, "REAUTHENTICATION_REQUIRED")
        )
      )
    ).resolves.toMatchObject({ reauthentication: { authenticator: false } });
  });

  it("lets any other failure through", async () => {
    const { withReauthentication } = await import("./reauthentication");
    const error = new ConnectError("denied", Code.PermissionDenied);

    await expect(
      withReauthentication("en", () => Promise.reject(error))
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
      { code: "", password: "correct horse" },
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
      { code: "123456", password: "" },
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

  // A refused code is `unauthenticated`, as a session that is gone is, and
  // must not sign the operator out.
  it.each([
    ["MFA_INVALID_CODE", "The code is incorrect."],
    ["MFA_LOCKED", "Too many incorrect codes."],
  ])(
    "answers a code refused with %s with a message rather than a sign-out",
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
