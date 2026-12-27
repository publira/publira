import {
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getMessagesFor } from "./messages";

const {
  mockCacheLife,
  mockCacheTag,
  mockConfirmMfaEnrollment,
  mockDisableMfa,
  mockGetMfaStatus,
  mockRegenerateMfaRecoveryCodes,
  mockResolveAccessToken,
  mockStartMfaEnrollment,
  mockVerifyMfa,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockConfirmMfaEnrollment: vi.fn(),
  mockDisableMfa: vi.fn(),
  mockGetMfaStatus: vi.fn(),
  mockRegenerateMfaRecoveryCodes: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockStartMfaEnrollment: vi.fn(),
  mockVerifyMfa: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    auth: {
      confirmMfaEnrollment: mockConfirmMfaEnrollment,
      disableMfa: mockDisableMfa,
      getMfaStatus: mockGetMfaStatus,
      regenerateMfaRecoveryCodes: mockRegenerateMfaRecoveryCodes,
      startMfaEnrollment: mockStartMfaEnrollment,
      verifyMfa: mockVerifyMfa,
    },
  },
  buildClientAddressHeaders: () =>
    Promise.resolve({ headers: { "X-Forwarded-For": "203.0.113.7" } }),
  buildSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

// What each credential puts on the request, so an assertion on the whole
// options object fails when the other credential's header comes along too.
const CLIENT_ADDRESS_HEADERS = {
  headers: { "X-Forwarded-For": "203.0.113.7" },
};

const SESSION_HEADERS = { headers: { Authorization: "Bearer session-token" } };

const reasonError = (code: Code, reason: string): ConnectError =>
  new ConnectError("refused", code, undefined, [
    {
      desc: ErrorInfoSchema,
      value: { domain: "publira", reason },
    },
  ]);

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  mockResolveAccessToken.mockResolvedValue("session-token");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("getPlatformMfaStatus", () => {
  it("returns the MFA status of the signed-in operator under its tag", async () => {
    mockGetMfaStatus.mockResolvedValueOnce({
      enabled: true,
      remainingRecoveryCodes: 8,
      required: true,
    });

    const { getPlatformMfaStatus, PLATFORM_MFA_STATUS_CACHE_TAG } =
      await import("./mfa");

    await expect(getPlatformMfaStatus()).resolves.toEqual({
      ok: true,
      status: { enabled: true, remainingRecoveryCodes: 8, required: true },
    });
    expect(mockGetMfaStatus).toHaveBeenCalledWith(
      {},
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(PLATFORM_MFA_STATUS_CACHE_TAG);
    // publiractl resets an operator's factor without this console, so a
    // browser asks again once its copy is a minute old; nothing drops the
    // entry.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
  });

  it("asks for a fresh sign-in and drops the cache entry when there is no session", async () => {
    mockResolveAccessToken.mockResolvedValue("");

    const { getPlatformMfaStatus } = await import("./mfa");

    await expect(getPlatformMfaStatus()).resolves.toEqual({
      ok: false,
      requiresSignIn: true,
    });
    expect(mockGetMfaStatus).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("asks for a fresh sign-in when the session is rejected", async () => {
    mockGetMfaStatus.mockRejectedValueOnce(
      new ConnectError("invalid token", Code.Unauthenticated)
    );

    const { getPlatformMfaStatus } = await import("./mfa");

    await expect(getPlatformMfaStatus()).resolves.toEqual({
      ok: false,
      requiresSignIn: true,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws any other failure only outside the cache scope, and logs its cause there", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {
      // Asserted below.
    });

    const error = new ConnectError("boom", Code.Internal);
    mockGetMfaStatus.mockRejectedValueOnce(error);

    const { getPlatformMfaStatus } = await import("./mfa");

    await expect(getPlatformMfaStatus()).rejects.toThrow(
      "The second factor's status could not be read."
    );
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
    expect(warn).toHaveBeenCalledWith(
      "[web-platform] getPlatformMfaStatus failed",
      error
    );
  });
});

describe("verifyPlatformMfa", () => {
  it("hands back the session the code earned", async () => {
    mockVerifyMfa.mockResolvedValueOnce({
      accessToken: { expiresAt: "2026-10-01T00:00:00Z", token: "tok" },
      recoveryCodeUsed: true,
      remainingRecoveryCodes: 9,
    });

    const { verifyPlatformMfa } = await import("./mfa");

    await expect(
      verifyPlatformMfa("challenge-token", "123456", "en")
    ).resolves.toEqual({
      ok: true,
      recoveryCodeUsed: true,
      remainingRecoveryCodes: 9,
      session: {
        accessToken: "tok",
        expiresAt: Temporal.Instant.from("2026-10-01T00:00:00Z"),
      },
    });
    expect(mockVerifyMfa).toHaveBeenCalledWith(
      { challengeToken: "challenge-token", code: "123456" },
      { headers: { "X-Forwarded-For": "203.0.113.7" } }
    );
  });

  // A refused code and a spent challenge share `unauthenticated`; only the
  // reason says the operator mistyped rather than ran out of time.
  it("tells a wrong code from an expired challenge", async () => {
    const t = await getMessagesFor("en");
    const { verifyPlatformMfa } = await import("./mfa");

    mockVerifyMfa.mockRejectedValueOnce(
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaInvalidCode)
    );
    await expect(verifyPlatformMfa("c", "000000", "en")).resolves.toEqual({
      challengeExpired: false,
      message: t("platform.auth.mfa.errors.invalid_code"),
      ok: false,
    });

    mockVerifyMfa.mockRejectedValueOnce(
      reasonError(Code.ResourceExhausted, RPC_ERROR_REASON.mfaLocked)
    );
    await expect(verifyPlatformMfa("c", "000000", "en")).resolves.toEqual({
      challengeExpired: false,
      message: t("platform.auth.mfa.errors.locked"),
      ok: false,
    });

    mockVerifyMfa.mockRejectedValueOnce(
      new ConnectError("invalid token", Code.Unauthenticated)
    );
    await expect(verifyPlatformMfa("c", "000000", "en")).resolves.toEqual({
      challengeExpired: true,
      message: t("platform.auth.mfa.errors.expired"),
      ok: false,
    });
  });

  it("ends the challenge of a password sign-in turned off meanwhile", async () => {
    const { verifyPlatformMfa } = await import("./mfa");

    mockVerifyMfa.mockRejectedValueOnce(
      reasonError(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.passwordSignInDisabled
      )
    );
    await expect(verifyPlatformMfa("c", "123456", "en")).resolves.toMatchObject(
      { challengeExpired: true, ok: false }
    );
  });

  // A passing code with nothing to sign in with is no sign-in at all.
  it("refuses a verification that returns no session", async () => {
    mockVerifyMfa.mockResolvedValueOnce({
      recoveryCodeUsed: false,
      remainingRecoveryCodes: 10,
    });
    const t = await getMessagesFor("en");

    const { verifyPlatformMfa } = await import("./mfa");

    await expect(
      verifyPlatformMfa("challenge-token", "123456", "en")
    ).resolves.toEqual({
      challengeExpired: false,
      message: t("platform.auth.mfa.verify_failed"),
      ok: false,
    });
  });
});

describe("startPlatformMfaEnrollment", () => {
  // An operator held at the sign-in screen has no session yet: the challenge
  // in the body is the whole credential.
  it("presents only the challenge when there is one", async () => {
    mockStartMfaEnrollment.mockResolvedValueOnce({
      otpauthUri: " otpauth://totp/Publira:op?secret=ABC ",
      secret: " ABC ",
    });

    const { startPlatformMfaEnrollment } = await import("./mfa");

    await expect(
      startPlatformMfaEnrollment("challenge-token", "en")
    ).resolves.toEqual({
      ok: true,
      otpauthUri: "otpauth://totp/Publira:op?secret=ABC",
      secret: "ABC",
    });
    expect(mockStartMfaEnrollment).toHaveBeenCalledWith(
      { challengeToken: "challenge-token" },
      CLIENT_ADDRESS_HEADERS
    );
    expect(mockResolveAccessToken).not.toHaveBeenCalled();
  });

  it("presents the session when there is no challenge", async () => {
    mockStartMfaEnrollment.mockResolvedValueOnce({
      otpauthUri: "otpauth://totp/Publira:op?secret=ABC",
      secret: "ABC",
    });

    const { startPlatformMfaEnrollment } = await import("./mfa");

    await expect(startPlatformMfaEnrollment("", "en")).resolves.toEqual({
      ok: true,
      otpauthUri: "otpauth://totp/Publira:op?secret=ABC",
      secret: "ABC",
    });
    expect(mockStartMfaEnrollment).toHaveBeenCalledWith(
      { challengeToken: "" },
      SESSION_HEADERS
    );
  });

  // Neither half alone lets the operator add the account to an authenticator.
  it.each([
    [
      "secret",
      { otpauthUri: "otpauth://totp/Publira:op?secret=ABC", secret: " " },
    ],
    ["otpauth URI", { otpauthUri: "", secret: "ABC" }],
  ])("refuses an answer with an empty %s", async (_field, response) => {
    mockStartMfaEnrollment.mockResolvedValueOnce(response);
    const t = await getMessagesFor("en");

    const { startPlatformMfaEnrollment } = await import("./mfa");

    await expect(startPlatformMfaEnrollment("", "en")).resolves.toEqual({
      challengeExpired: false,
      message: t("platform.auth.mfa.enroll_failed"),
      ok: false,
    });
  });

  it("says the factor is already set up when the precondition fails", async () => {
    mockStartMfaEnrollment.mockRejectedValueOnce(
      new ConnectError("already enrolled", Code.FailedPrecondition)
    );
    const t = await getMessagesFor("en");

    const { startPlatformMfaEnrollment } = await import("./mfa");

    await expect(startPlatformMfaEnrollment("", "en")).resolves.toEqual({
      challengeExpired: false,
      message: t("platform.auth.mfa.errors.already_enabled"),
      ok: false,
    });
  });

  it("reports an expired challenge rather than a rejected session", async () => {
    mockStartMfaEnrollment.mockRejectedValueOnce(
      new ConnectError("invalid token", Code.Unauthenticated)
    );
    const t = await getMessagesFor("en");

    const { startPlatformMfaEnrollment } = await import("./mfa");

    await expect(
      startPlatformMfaEnrollment("challenge-token", "en")
    ).resolves.toEqual({
      challengeExpired: true,
      message: t("platform.auth.mfa.errors.expired"),
      ok: false,
    });
  });
});

describe("confirmPlatformMfaEnrollment", () => {
  it("presents only the challenge, and hands back the session that finishes the sign-in", async () => {
    mockConfirmMfaEnrollment.mockResolvedValueOnce({
      accessToken: { expiresAt: "2026-10-01T00:00:00Z", token: "tok" },
      recoveryCodes: ["aaaa-bbbb", "cccc-dddd"],
    });

    const { confirmPlatformMfaEnrollment } = await import("./mfa");

    await expect(
      confirmPlatformMfaEnrollment("challenge-token", "123456", "en")
    ).resolves.toEqual({
      ok: true,
      recoveryCodes: ["aaaa-bbbb", "cccc-dddd"],
      session: {
        accessToken: "tok",
        expiresAt: Temporal.Instant.from("2026-10-01T00:00:00Z"),
      },
    });
    expect(mockConfirmMfaEnrollment).toHaveBeenCalledWith(
      { challengeToken: "challenge-token", code: "123456" },
      CLIENT_ADDRESS_HEADERS
    );
    expect(mockResolveAccessToken).not.toHaveBeenCalled();
  });

  it("presents the session when there is no challenge, and hands back no new one", async () => {
    mockConfirmMfaEnrollment.mockResolvedValueOnce({
      recoveryCodes: ["aaaa-bbbb"],
    });

    const { confirmPlatformMfaEnrollment } = await import("./mfa");

    await expect(
      confirmPlatformMfaEnrollment("", "123456", "en")
    ).resolves.toEqual({
      ok: true,
      recoveryCodes: ["aaaa-bbbb"],
      session: null,
    });
    expect(mockConfirmMfaEnrollment).toHaveBeenCalledWith(
      { challengeToken: "", code: "123456" },
      SESSION_HEADERS
    );
  });

  it("keeps a wrong code on the form", async () => {
    mockConfirmMfaEnrollment.mockRejectedValueOnce(
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaInvalidCode)
    );
    const t = await getMessagesFor("en");

    const { confirmPlatformMfaEnrollment } = await import("./mfa");

    await expect(
      confirmPlatformMfaEnrollment("", "000000", "en")
    ).resolves.toEqual({
      challengeExpired: false,
      message: t("platform.auth.mfa.errors.invalid_code"),
      ok: false,
    });
  });
});

describe("disablePlatformMfa", () => {
  it("turns the factor off with the session", async () => {
    mockDisableMfa.mockResolvedValueOnce({});

    const { disablePlatformMfa } = await import("./mfa");

    await expect(disablePlatformMfa("123456", "en")).resolves.toEqual({
      ok: true,
    });
    expect(mockDisableMfa).toHaveBeenCalledWith(
      { code: "123456" },
      SESSION_HEADERS
    );
  });

  it("keeps a wrong code on the form", async () => {
    mockDisableMfa.mockRejectedValueOnce(
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaInvalidCode)
    );
    const t = await getMessagesFor("en");

    const { disablePlatformMfa } = await import("./mfa");

    await expect(disablePlatformMfa("000000", "en")).resolves.toEqual({
      message: t("platform.auth.mfa.errors.invalid_code"),
      ok: false,
    });
  });

  // A rejected session is no message next to the code field: it leaves as a
  // throw, which `withPlatformSessionReauth` turns into the sign-in redirect.
  it("rethrows a rejected session", async () => {
    const rejected = new ConnectError("invalid token", Code.Unauthenticated);
    mockDisableMfa.mockRejectedValueOnce(rejected);

    const { disablePlatformMfa } = await import("./mfa");

    await expect(disablePlatformMfa("123456", "en")).rejects.toBe(rejected);
  });

  it("says the platform requires the factor when it is refused for that", async () => {
    mockDisableMfa.mockRejectedValueOnce(
      reasonError(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.mfaLastRequiredFactor
      )
    );
    const t = await getMessagesFor("en");

    const { disablePlatformMfa } = await import("./mfa");

    await expect(disablePlatformMfa("123456", "en")).resolves.toEqual({
      message: t("platform.settings.mfa.errors.disable_required"),
      ok: false,
    });
  });
});

describe("regeneratePlatformMfaRecoveryCodes", () => {
  it("hands back the new recovery codes", async () => {
    mockRegenerateMfaRecoveryCodes.mockResolvedValueOnce({
      recoveryCodes: ["aaaa-bbbb", "cccc-dddd"],
    });

    const { regeneratePlatformMfaRecoveryCodes } = await import("./mfa");

    await expect(
      regeneratePlatformMfaRecoveryCodes("123456", "en")
    ).resolves.toEqual({
      ok: true,
      recoveryCodes: ["aaaa-bbbb", "cccc-dddd"],
    });
    expect(mockRegenerateMfaRecoveryCodes).toHaveBeenCalledWith(
      { code: "123456" },
      SESSION_HEADERS
    );
  });

  it("keeps a wrong code on the form", async () => {
    mockRegenerateMfaRecoveryCodes.mockRejectedValueOnce(
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaInvalidCode)
    );
    const t = await getMessagesFor("en");

    const { regeneratePlatformMfaRecoveryCodes } = await import("./mfa");

    await expect(
      regeneratePlatformMfaRecoveryCodes("000000", "en")
    ).resolves.toEqual({
      message: t("platform.auth.mfa.errors.invalid_code"),
      ok: false,
    });
  });

  // The same failed precondition that means "already set up" to an enrollment
  // means "not set up" to anything that needs the factor on.
  it("says the factor is not set up when the precondition fails", async () => {
    mockRegenerateMfaRecoveryCodes.mockRejectedValueOnce(
      new ConnectError("not enrolled", Code.FailedPrecondition)
    );
    const t = await getMessagesFor("en");

    const { regeneratePlatformMfaRecoveryCodes } = await import("./mfa");

    await expect(
      regeneratePlatformMfaRecoveryCodes("123456", "en")
    ).resolves.toEqual({
      message: t("platform.auth.mfa.errors.not_enabled"),
      ok: false,
    });
  });
});
