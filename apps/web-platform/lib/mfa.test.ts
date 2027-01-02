import {
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getMessagesFor } from "./messages";

const {
  mockBeginPasskeyConfirmation,
  mockBeginPasskeyRegistration,
  mockBeginPasskeyVerification,
  mockDeletePasskey,
  mockFinishPasskeyRegistration,
  mockFinishPasskeyVerification,
  mockListPasskeys,
  mockRenamePasskey,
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
  mockBeginPasskeyConfirmation: vi.fn(),
  mockBeginPasskeyRegistration: vi.fn(),
  mockBeginPasskeyVerification: vi.fn(),
  mockDeletePasskey: vi.fn(),
  mockFinishPasskeyRegistration: vi.fn(),
  mockFinishPasskeyVerification: vi.fn(),
  mockListPasskeys: vi.fn(),
  mockRenamePasskey: vi.fn(),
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
      beginPasskeyConfirmation: mockBeginPasskeyConfirmation,
      beginPasskeyRegistration: mockBeginPasskeyRegistration,
      beginPasskeyVerification: mockBeginPasskeyVerification,
      deletePasskey: mockDeletePasskey,
      finishPasskeyRegistration: mockFinishPasskeyRegistration,
      finishPasskeyVerification: mockFinishPasskeyVerification,
      listPasskeys: mockListPasskeys,
      renamePasskey: mockRenamePasskey,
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
  vi.resetModules();
  mockResolveAccessToken.mockResolvedValue("session-token");
  mockListPasskeys.mockResolvedValue({ passkeys: [] });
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
    mockListPasskeys.mockResolvedValueOnce({
      passkeys: [
        {
          backedUp: true,
          createdAt: "2026-10-01T09:30:00Z",
          id: "PASSKEY00001",
          lastUsedAt: "2026-10-02T10:00:00Z",
          name: "Work laptop",
        },
      ],
    });

    const { getPlatformMfaStatus, PLATFORM_MFA_STATUS_CACHE_TAG } =
      await import("./mfa");

    await expect(getPlatformMfaStatus()).resolves.toEqual({
      ok: true,
      status: {
        enabled: true,
        passkeys: [
          {
            createdAt: "2026-10-01T09:30:00Z",
            id: "PASSKEY00001",
            lastUsedAt: "2026-10-02T10:00:00Z",
            name: "Work laptop",
          },
        ],
        remainingRecoveryCodes: 8,
        required: true,
      },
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

  // Without PUBLIRA_PLATFORM_APP_URL the server has no passkeys to offer, and
  // the server of the previous release has no such RPC.
  it.each([
    [
      "a server with no address to bind them to",
      reasonError(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.passkeysNotConfigured
      ),
    ],
    [
      "a server without the RPC",
      new ConnectError("unknown method", Code.Unimplemented),
    ],
  ])("answers no passkeys to manage for %s", async (_case, error) => {
    mockGetMfaStatus.mockResolvedValueOnce({
      enabled: true,
      remainingRecoveryCodes: 8,
      required: true,
    });
    mockListPasskeys.mockRejectedValueOnce(error);

    const { getPlatformMfaStatus } = await import("./mfa");

    await expect(getPlatformMfaStatus()).resolves.toEqual({
      ok: true,
      status: {
        enabled: true,
        passkeys: null,
        remainingRecoveryCodes: 8,
        required: true,
      },
    });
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
      regeneratePlatformMfaRecoveryCodes({ code: "123456" }, "en")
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
      regeneratePlatformMfaRecoveryCodes({ code: "000000" }, "en")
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
      regeneratePlatformMfaRecoveryCodes({ code: "123456" }, "en")
    ).resolves.toEqual({
      message: t("platform.auth.mfa.errors.not_enabled"),
      ok: false,
    });
  });
});

describe("passkey verification", () => {
  it("answers the request options the API began the ceremony with", async () => {
    mockBeginPasskeyVerification.mockResolvedValueOnce({
      requestOptionsJson: '{"challenge":"abc"}',
    });

    const { beginPlatformPasskeyVerification } = await import("./mfa");

    const result = await beginPlatformPasskeyVerification(
      "challenge-token",
      "en"
    );

    expect(result).toEqual({ ok: true, optionsJson: '{"challenge":"abc"}' });
    expect(mockBeginPasskeyVerification).toHaveBeenCalledWith(
      { challengeToken: "challenge-token" },
      CLIENT_ADDRESS_HEADERS
    );
  });

  it("says when the account holds no passkey to answer with", async () => {
    mockBeginPasskeyVerification.mockRejectedValueOnce(
      new ConnectError("no passkey is registered", Code.FailedPrecondition)
    );

    const { beginPlatformPasskeyVerification } = await import("./mfa");

    await expect(
      beginPlatformPasskeyVerification("challenge-token", "en")
    ).resolves.toEqual({
      challengeExpired: false,
      message:
        "No passkey is registered to this account. Enter a code instead.",
      ok: false,
    });
  });

  it("answers the session a verified assertion earned", async () => {
    mockFinishPasskeyVerification.mockResolvedValueOnce({
      accessToken: { expiresAt: "2026-09-03T00:00:00Z", token: "session" },
      remainingRecoveryCodes: 10,
    });

    const { finishPlatformPasskeyVerification } = await import("./mfa");

    const result = await finishPlatformPasskeyVerification(
      "challenge-token",
      "{}",
      "en"
    );

    expect(result).toEqual({
      ok: true,
      session: {
        accessToken: "session",
        expiresAt: Temporal.Instant.from("2026-09-03T00:00:00Z"),
      },
    });
    expect(mockFinishPasskeyVerification).toHaveBeenCalledWith(
      {
        challengeToken: "challenge-token",
        credentialJson: "{}",
      },
      CLIENT_ADDRESS_HEADERS
    );
  });

  it.each([
    [
      "a refused assertion, which keeps the challenge",
      reasonError(Code.Unauthenticated, "MFA_PASSKEY_REFUSED"),
      {
        challengeExpired: false,
        message:
          "That passkey was not accepted. Use a passkey registered to this account.",
      },
    ],
    [
      "the lock a run of failures set",
      reasonError(Code.ResourceExhausted, "MFA_LOCKED"),
      {
        challengeExpired: false,
        message: "Too many failed attempts. Wait a while before trying again.",
      },
    ],
    [
      "a challenge that ran out, which goes back to the password",
      new ConnectError("invalid token", Code.Unauthenticated),
      {
        challengeExpired: true,
        message: "This sign-in has expired. Sign in again.",
      },
    ],
    [
      "a console that stopped taking passwords since, which goes back to the sign-in screen",
      reasonError(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.passwordSignInDisabled
      ),
      {
        challengeExpired: true,
        message: "This sign-in has expired. Sign in again.",
      },
    ],
  ])("words %s", async (_case, error, expected) => {
    mockFinishPasskeyVerification.mockRejectedValueOnce(error);

    const { finishPlatformPasskeyVerification } = await import("./mfa");

    await expect(
      finishPlatformPasskeyVerification("challenge-token", "{}", "en")
    ).resolves.toEqual({ ...expected, ok: false });
  });

  it("rethrows a failure it cannot classify", async () => {
    const error = new ConnectError("boom", Code.Internal);
    mockFinishPasskeyVerification.mockRejectedValueOnce(error);

    const { finishPlatformPasskeyVerification } = await import("./mfa");

    await expect(
      finishPlatformPasskeyVerification("challenge-token", "{}", "en")
    ).rejects.toBe(error);
  });
});

describe("passkey registration", () => {
  it("points to the authenticator app when the console has no passkeys to offer", async () => {
    mockBeginPasskeyRegistration.mockRejectedValueOnce(
      reasonError(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.passkeysNotConfigured
      )
    );

    const { beginPlatformPasskeyRegistration } = await import("./mfa");

    await expect(
      beginPlatformPasskeyRegistration("challenge-token", "en")
    ).resolves.toEqual({
      challengeExpired: false,
      message:
        "Passkeys cannot be set up in this console. Set up an authenticator app instead.",
      ok: false,
    });
  });

  it("answers the creation options the API began the ceremony with", async () => {
    mockBeginPasskeyRegistration.mockResolvedValueOnce({
      creationOptionsJson: '{"challenge":"abc"}',
    });

    const { beginPlatformPasskeyRegistration } = await import("./mfa");

    await expect(
      beginPlatformPasskeyRegistration("challenge-token", "en")
    ).resolves.toEqual({ ok: true, optionsJson: '{"challenge":"abc"}' });
    expect(mockBeginPasskeyRegistration).toHaveBeenCalledWith(
      { challengeToken: "challenge-token" },
      CLIENT_ADDRESS_HEADERS
    );
    expect(mockResolveAccessToken).not.toHaveBeenCalled();
  });

  it("answers the recovery codes and the session the registration finished the login with", async () => {
    mockFinishPasskeyRegistration.mockResolvedValueOnce({
      accessToken: { expiresAt: "2026-09-03T00:00:00Z", token: "session" },
      recoveryCodes: ["ABCDE-FGHJK"],
    });

    const { finishPlatformPasskeyRegistration } = await import("./mfa");

    const result = await finishPlatformPasskeyRegistration(
      "challenge-token",
      "{}",
      "en"
    );

    expect(result).toEqual({
      ok: true,
      passkeyId: "",
      recoveryCodes: ["ABCDE-FGHJK"],
      session: {
        accessToken: "session",
        expiresAt: Temporal.Instant.from("2026-09-03T00:00:00Z"),
      },
    });
    expect(mockFinishPasskeyRegistration).toHaveBeenCalledWith(
      {
        challengeToken: "challenge-token",
        credentialJson: "{}",
        name: "",
      },
      CLIENT_ADDRESS_HEADERS
    );
  });

  it.each([
    [
      "a credential the API could not verify",
      reasonError(Code.InvalidArgument, "MFA_PASSKEY_REFUSED"),
      {
        challengeExpired: false,
        message: "The passkey could not be registered. Try again.",
      },
    ],
    [
      "a credential already registered",
      new ConnectError("passkey is already registered", Code.AlreadyExists),
      {
        challengeExpired: false,
        message: "This passkey is already registered to your account.",
      },
    ],
    [
      "an enroll challenge another login already settled",
      new ConnectError("invalid token", Code.Unauthenticated),
      {
        challengeExpired: true,
        message: "This sign-in has expired. Sign in again.",
      },
    ],
    [
      "a console that stopped taking passwords since, which goes back to the sign-in screen",
      reasonError(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.passwordSignInDisabled
      ),
      {
        challengeExpired: true,
        message: "This sign-in has expired. Sign in again.",
      },
    ],
  ])("words %s", async (_case, error, expected) => {
    mockFinishPasskeyRegistration.mockRejectedValueOnce(error);

    const { finishPlatformPasskeyRegistration } = await import("./mfa");

    await expect(
      finishPlatformPasskeyRegistration("challenge-token", "{}", "en")
    ).resolves.toEqual({ ...expected, ok: false });
  });
});

describe("passkey registration from the account settings", () => {
  it("begins the ceremony for the signed-in operator", async () => {
    mockBeginPasskeyRegistration.mockResolvedValueOnce({
      creationOptionsJson: '{"challenge":"abc"}',
    });

    const { beginPlatformPasskeyRegistration } = await import("./mfa");

    await expect(beginPlatformPasskeyRegistration("", "en")).resolves.toEqual({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
    expect(mockBeginPasskeyRegistration).toHaveBeenCalledWith(
      { challengeToken: "" },
      SESSION_HEADERS
    );
  });

  it("answers the stored passkey, and no session of its own", async () => {
    mockFinishPasskeyRegistration.mockResolvedValueOnce({
      passkey: { id: "PASSKEY00002" },
      recoveryCodes: [],
    });

    const { finishPlatformPasskeyRegistration } = await import("./mfa");

    await expect(
      finishPlatformPasskeyRegistration("", "{}", "en")
    ).resolves.toEqual({
      ok: true,
      passkeyId: "PASSKEY00002",
      recoveryCodes: [],
      session: null,
    });
    expect(mockFinishPasskeyRegistration).toHaveBeenCalledWith(
      {
        challengeToken: "",
        credentialJson: "{}",
        name: "",
      },
      SESSION_HEADERS
    );
  });

  it("sends the confirmation of a factor the account already holds", async () => {
    mockFinishPasskeyRegistration.mockResolvedValueOnce({
      passkey: { id: "PASSKEY00002" },
      recoveryCodes: [],
    });

    const { finishPlatformPasskeyRegistration } = await import("./mfa");

    await finishPlatformPasskeyRegistration("", "{}", "en", {
      code: "",
      passkeyCredentialJson: '{"id":"assertion"}',
    });
    expect(mockFinishPasskeyRegistration).toHaveBeenCalledWith(
      {
        challengeToken: "",
        confirmation: { code: "", passkeyCredentialJson: '{"id":"assertion"}' },
        credentialJson: "{}",
        name: "",
      },
      SESSION_HEADERS
    );
  });

  // A refused confirmation is `unauthenticated`, as a rejected session is, and
  // must stay a message beside the form rather than sign the operator out.
  it.each([
    [
      "a credential the API could not verify",
      reasonError(Code.InvalidArgument, "MFA_PASSKEY_REFUSED"),
      "The passkey could not be registered. Try again.",
    ],
    [
      "a credential the account already holds",
      new ConnectError("passkey is already registered", Code.AlreadyExists),
      "This passkey is already registered to your account.",
    ],
    [
      "a confirming passkey the API did not accept",
      reasonError(Code.Unauthenticated, "MFA_PASSKEY_REFUSED"),
      "That passkey was not accepted. Use a passkey registered to this account.",
    ],
    [
      "a confirming code the API did not accept",
      reasonError(Code.Unauthenticated, "MFA_INVALID_CODE"),
      "The code is incorrect. Check your authenticator app and try again.",
    ],
  ])("words %s", async (_case, error, message) => {
    mockFinishPasskeyRegistration.mockRejectedValueOnce(error);

    const { finishPlatformPasskeyRegistration } = await import("./mfa");

    await expect(
      finishPlatformPasskeyRegistration("", "{}", "en")
    ).resolves.toEqual({ message, challengeExpired: false, ok: false });
  });

  // A session the API rejected is the login redirect's to handle, not a
  // challenge that ran out.
  it("rethrows a rejected session for the re-authentication flow", async () => {
    const error = new ConnectError("invalid token", Code.Unauthenticated);
    mockBeginPasskeyRegistration.mockRejectedValueOnce(error);

    const { beginPlatformPasskeyRegistration } = await import("./mfa");

    await expect(beginPlatformPasskeyRegistration("", "en")).rejects.toBe(
      error
    );
  });
});

describe("renaming and removing a passkey", () => {
  it("names the passkey the row stands for", async () => {
    mockRenamePasskey.mockResolvedValueOnce({});

    const { renamePlatformPasskey } = await import("./mfa");

    await expect(
      renamePlatformPasskey("PASSKEY00001", "Phone", "en")
    ).resolves.toEqual({ ok: true });
    expect(mockRenamePasskey).toHaveBeenCalledWith(
      { id: "PASSKEY00001", name: "Phone" },
      SESSION_HEADERS
    );
  });

  it("words a name the API found too long", async () => {
    mockRenamePasskey.mockRejectedValueOnce(
      new ConnectError(
        "name must be at most 64 characters",
        Code.InvalidArgument
      )
    );

    const { renamePlatformPasskey } = await import("./mfa");

    await expect(
      renamePlatformPasskey("PASSKEY00001", "x", "en")
    ).resolves.toEqual({
      message: "Use 64 characters or fewer for the name.",
      ok: false,
    });
  });

  it.each([
    [
      "the last second factor the platform requires",
      reasonError(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.mfaLastRequiredFactor
      ),
      "This is the last second factor on your account, and this platform requires multi-factor authentication for every operator. Add another passkey or set up an authenticator app before removing it.",
    ],
    [
      "a passkey that is already gone",
      new ConnectError("passkey not found", Code.NotFound),
      "That passkey is no longer registered to your account.",
    ],
    [
      "a confirming passkey the API did not accept",
      reasonError(Code.Unauthenticated, "MFA_PASSKEY_REFUSED"),
      "That passkey was not accepted. Use a passkey registered to this account.",
    ],
    [
      "a lock the refused confirmations started",
      reasonError(Code.ResourceExhausted, "MFA_LOCKED"),
      "Too many failed attempts. Wait a while before trying again.",
    ],
  ])("words a removal refused for %s", async (_case, error, message) => {
    mockDeletePasskey.mockRejectedValueOnce(error);

    const { deletePlatformPasskey } = await import("./mfa");

    await expect(
      deletePlatformPasskey(
        "PASSKEY00001",
        { code: "123456", passkeyCredentialJson: "" },
        "en"
      )
    ).resolves.toEqual({ message, ok: false });
  });

  it("removes the passkey the row stands for, with its confirmation", async () => {
    mockDeletePasskey.mockResolvedValueOnce({});

    const { deletePlatformPasskey } = await import("./mfa");

    await expect(
      deletePlatformPasskey(
        "PASSKEY00001",
        { code: "123456", passkeyCredentialJson: "" },
        "en"
      )
    ).resolves.toEqual({ ok: true });
    expect(mockDeletePasskey).toHaveBeenCalledWith(
      {
        confirmation: { code: "123456", passkeyCredentialJson: "" },
        id: "PASSKEY00001",
      },
      SESSION_HEADERS
    );
  });
});

describe("regenerating the recovery codes with a passkey", () => {
  it("begins the confirmation for the signed-in operator", async () => {
    mockBeginPasskeyConfirmation.mockResolvedValueOnce({
      requestOptionsJson: '{"challenge":"abc"}',
    });

    const { beginPlatformPasskeyConfirmation } = await import("./mfa");

    await expect(beginPlatformPasskeyConfirmation("en")).resolves.toEqual({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
    expect(mockBeginPasskeyConfirmation).toHaveBeenCalledWith(
      {},
      SESSION_HEADERS
    );
  });

  it("answers the batch the assertion replaced the codes with", async () => {
    mockRegenerateMfaRecoveryCodes.mockResolvedValueOnce({
      recoveryCodes: ["AAAAA-BBBBB"],
    });

    const { regeneratePlatformMfaRecoveryCodes } = await import("./mfa");

    await expect(
      regeneratePlatformMfaRecoveryCodes(
        { passkeyCredentialJson: '{"id":"credential"}' },
        "en"
      )
    ).resolves.toEqual({ ok: true, recoveryCodes: ["AAAAA-BBBBB"] });
    expect(mockRegenerateMfaRecoveryCodes).toHaveBeenCalledWith(
      {
        passkeyCredentialJson: '{"id":"credential"}',
      },
      SESSION_HEADERS
    );
  });

  // A refused assertion is `unauthenticated` as a rejected session is, and
  // must stay on the form rather than sign the operator out.
  it.each([
    [
      "a refused assertion",
      reasonError(Code.Unauthenticated, "MFA_PASSKEY_REFUSED"),
      "That passkey was not accepted. Use a passkey registered to this account.",
    ],
    [
      "the lock a run of failures set",
      reasonError(Code.ResourceExhausted, "MFA_LOCKED"),
      "Too many failed attempts. Wait a while before trying again.",
    ],
    [
      "an account whose passkeys are gone",
      new ConnectError("no passkey is registered", Code.FailedPrecondition),
      "No passkey is registered to your account any more. Reload the page.",
    ],
  ])("words %s", async (_case, error, message) => {
    mockRegenerateMfaRecoveryCodes.mockRejectedValueOnce(error);

    const { regeneratePlatformMfaRecoveryCodes } = await import("./mfa");

    await expect(
      regeneratePlatformMfaRecoveryCodes({ passkeyCredentialJson: "{}" }, "en")
    ).resolves.toEqual({ message, ok: false });
  });

  it("words the confirmation of an account with no passkey", async () => {
    mockBeginPasskeyConfirmation.mockRejectedValueOnce(
      new ConnectError("no passkey is registered", Code.FailedPrecondition)
    );

    const { beginPlatformPasskeyConfirmation } = await import("./mfa");

    await expect(beginPlatformPasskeyConfirmation("en")).resolves.toEqual({
      message:
        "No passkey is registered to your account any more. Reload the page.",
      ok: false,
    });
  });

  it("rethrows a rejected session for the re-authentication flow", async () => {
    const error = new ConnectError("invalid token", Code.Unauthenticated);
    mockRegenerateMfaRecoveryCodes.mockRejectedValueOnce(error);

    const { regeneratePlatformMfaRecoveryCodes } = await import("./mfa");

    await expect(
      regeneratePlatformMfaRecoveryCodes({ passkeyCredentialJson: "{}" }, "en")
    ).rejects.toBe(error);
  });
});

const INVALID_CODE_MESSAGE =
  "The code is incorrect. Check your authenticator app and try again.";

const LOCKED_MESSAGE =
  "Too many failed attempts. Wait a while before trying again.";

describe("confirmationRejectionMessage", () => {
  it.each([
    [
      "a refused code",
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaInvalidCode),
      INVALID_CODE_MESSAGE,
    ],
    [
      "a lock",
      reasonError(Code.ResourceExhausted, RPC_ERROR_REASON.mfaLocked),
      LOCKED_MESSAGE,
    ],
    [
      "a refused confirming passkey",
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaPasskeyRefused),
      "That passkey was not accepted. Use a passkey registered to this account.",
    ],
    // The registration's own refusal, which its caller words.
    [
      "a new credential that did not verify",
      reasonError(Code.InvalidArgument, RPC_ERROR_REASON.mfaPasskeyRefused),
      null,
    ],
    [
      "a rejected session",
      new ConnectError("invalid token", Code.Unauthenticated),
      null,
    ],
  ])("answers %s", async (_case, error, expected) => {
    const { confirmationRejectionMessage } = await import("./mfa");

    await expect(confirmationRejectionMessage(error, "en")).resolves.toBe(
      expected
    );
  });
});
