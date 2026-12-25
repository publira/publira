import {
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  CLIENT_ADDRESS_OPTIONS,
  mockBeginPasskeyConfirmation,
  mockBeginPasskeyRegistration,
  mockBeginPasskeyVerification,
  mockCacheLife,
  mockCacheTag,
  mockConfirmMfaEnrollment,
  mockDeletePasskey,
  mockDisableMfa,
  mockFinishPasskeyRegistration,
  mockFinishPasskeyVerification,
  mockGetAccessToken,
  mockGetMfaStatus,
  mockListPasskeys,
  mockRegenerateMfaRecoveryCodes,
  mockRenamePasskey,
  mockStartMfaEnrollment,
  mockVerifyMfa,
} = vi.hoisted(() => ({
  // What `withClientAddressHeaders` reads off a request a proxy forwarded, so
  // a call that drops it, or sends a session in its place, fails the test.
  CLIENT_ADDRESS_OPTIONS: { headers: { Forwarded: "for=203.0.113.7" } },
  mockBeginPasskeyConfirmation: vi.fn(),
  mockBeginPasskeyRegistration: vi.fn(),
  mockBeginPasskeyVerification: vi.fn(),
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockConfirmMfaEnrollment: vi.fn(),
  mockDeletePasskey: vi.fn(),
  mockDisableMfa: vi.fn(),
  mockFinishPasskeyRegistration: vi.fn(),
  mockFinishPasskeyVerification: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetMfaStatus: vi.fn(),
  mockListPasskeys: vi.fn(),
  mockRegenerateMfaRecoveryCodes: vi.fn(),
  mockRenamePasskey: vi.fn(),
  mockStartMfaEnrollment: vi.fn(),
  mockVerifyMfa: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    auth: {
      beginPasskeyConfirmation: mockBeginPasskeyConfirmation,
      beginPasskeyRegistration: mockBeginPasskeyRegistration,
      beginPasskeyVerification: mockBeginPasskeyVerification,
      confirmMfaEnrollment: mockConfirmMfaEnrollment,
      deletePasskey: mockDeletePasskey,
      disableMfa: mockDisableMfa,
      finishPasskeyRegistration: mockFinishPasskeyRegistration,
      finishPasskeyVerification: mockFinishPasskeyVerification,
      getMfaStatus: mockGetMfaStatus,
      listPasskeys: mockListPasskeys,
      regenerateMfaRecoveryCodes: mockRegenerateMfaRecoveryCodes,
      renamePasskey: mockRenamePasskey,
      startMfaEnrollment: mockStartMfaEnrollment,
      verifyMfa: mockVerifyMfa,
    },
  },
  withClientAddressHeaders: () => Promise.resolve(CLIENT_ADDRESS_OPTIONS),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

afterEach(() => {
  vi.restoreAllMocks();
});

describe("getAdminMfaStatus", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockListPasskeys.mockResolvedValue({ passkeys: [] });
  });

  it("returns the MFA status of the signed-in administrator", async () => {
    mockGetMfaStatus.mockResolvedValueOnce({
      enabled: true,
      remainingRecoveryCodes: 8,
      required: false,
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

    const { getAdminMfaStatus } = await import("./mfa");
    const result = await getAdminMfaStatus("TENANT001");

    expect(result).toEqual({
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
        required: false,
      },
    });
    expect(mockGetMfaStatus).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockListPasskeys).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:admin-mfa-status"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("asks for a fresh login and drops the cache entry when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { getAdminMfaStatus } = await import("./mfa");
    const result = await getAdminMfaStatus("TENANT001");

    expect(result).toEqual({ ok: false, requiresSignIn: true });
    expect(mockGetMfaStatus).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("asks for a fresh login and drops the cache entry when the session is rejected", async () => {
    mockGetMfaStatus.mockRejectedValueOnce(
      new ConnectError("invalid token", Code.Unauthenticated)
    );

    const { getAdminMfaStatus } = await import("./mfa");
    const result = await getAdminMfaStatus("TENANT001");

    expect(result).toEqual({ ok: false, requiresSignIn: true });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws any other error only outside the cache scope, and logs its cause there", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {
      // Asserted below.
    });

    const error = new ConnectError("upstream down", Code.Unavailable);
    mockGetMfaStatus.mockRejectedValueOnce(error);

    const { getAdminMfaStatus } = await import("./mfa");

    await expect(getAdminMfaStatus("TENANT001")).rejects.toThrow(
      "The second factor's status could not be read."
    );
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
    expect(warn).toHaveBeenCalledWith(
      "[web-admin] getAdminMfaStatus failed",
      error
    );
  });
});

const reasonError = (code: Code, reason: string) =>
  new ConnectError("refused", code, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "publira", reason } },
  ]);

describe("passkey verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("answers the request options the API began the ceremony with", async () => {
    mockBeginPasskeyVerification.mockResolvedValueOnce({
      requestOptionsJson: '{"challenge":"abc"}',
    });

    const { beginAdminPasskeyVerification } = await import("./mfa");

    const result = await beginAdminPasskeyVerification(
      "TENANT001",
      "challenge-token",
      "en"
    );

    expect(result).toEqual({ ok: true, optionsJson: '{"challenge":"abc"}' });
    expect(mockBeginPasskeyVerification).toHaveBeenCalledWith(
      { challengeToken: "challenge-token", tenant: { tenantId: "TENANT001" } },
      CLIENT_ADDRESS_OPTIONS
    );
  });

  it("says when the account holds no passkey to answer with", async () => {
    mockBeginPasskeyVerification.mockRejectedValueOnce(
      new ConnectError("no passkey is registered", Code.FailedPrecondition)
    );

    const { beginAdminPasskeyVerification } = await import("./mfa");

    await expect(
      beginAdminPasskeyVerification("TENANT001", "challenge-token", "en")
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

    const { finishAdminPasskeyVerification } = await import("./mfa");

    const result = await finishAdminPasskeyVerification(
      "TENANT001",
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
        tenant: { tenantId: "TENANT001" },
      },
      CLIENT_ADDRESS_OPTIONS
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

    const { finishAdminPasskeyVerification } = await import("./mfa");

    await expect(
      finishAdminPasskeyVerification("TENANT001", "challenge-token", "{}", "en")
    ).resolves.toEqual({ ...expected, ok: false });
  });

  it("rethrows a failure it cannot classify", async () => {
    const error = new ConnectError("boom", Code.Internal);
    mockFinishPasskeyVerification.mockRejectedValueOnce(error);

    const { finishAdminPasskeyVerification } = await import("./mfa");

    await expect(
      finishAdminPasskeyVerification("TENANT001", "challenge-token", "{}", "en")
    ).rejects.toBe(error);
  });
});

describe("passkey registration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("answers the creation options the API began the ceremony with", async () => {
    mockBeginPasskeyRegistration.mockResolvedValueOnce({
      creationOptionsJson: '{"challenge":"abc"}',
    });

    const { beginAdminPasskeyRegistration } = await import("./mfa");

    await expect(
      beginAdminPasskeyRegistration("TENANT001", "challenge-token", "en")
    ).resolves.toEqual({ ok: true, optionsJson: '{"challenge":"abc"}' });
    expect(mockBeginPasskeyRegistration).toHaveBeenCalledWith(
      { challengeToken: "challenge-token", tenant: { tenantId: "TENANT001" } },
      CLIENT_ADDRESS_OPTIONS
    );
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("answers the recovery codes and the session the registration finished the login with", async () => {
    mockFinishPasskeyRegistration.mockResolvedValueOnce({
      accessToken: { expiresAt: "2026-09-03T00:00:00Z", token: "session" },
      recoveryCodes: ["ABCDE-FGHJK"],
    });

    const { finishAdminPasskeyRegistration } = await import("./mfa");

    const result = await finishAdminPasskeyRegistration(
      "TENANT001",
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
        tenant: { tenantId: "TENANT001" },
      },
      CLIENT_ADDRESS_OPTIONS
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
      "a credential the tenant already holds",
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

    const { finishAdminPasskeyRegistration } = await import("./mfa");

    await expect(
      finishAdminPasskeyRegistration("TENANT001", "challenge-token", "{}", "en")
    ).resolves.toEqual({ ...expected, ok: false });
  });
});

describe("passkey registration from the account settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("begins the ceremony for the signed-in account", async () => {
    mockBeginPasskeyRegistration.mockResolvedValueOnce({
      creationOptionsJson: '{"challenge":"abc"}',
    });

    const { beginAdminPasskeyRegistration } = await import("./mfa");

    await expect(
      beginAdminPasskeyRegistration("TENANT001", "", "en")
    ).resolves.toEqual({ ok: true, optionsJson: '{"challenge":"abc"}' });
    expect(mockBeginPasskeyRegistration).toHaveBeenCalledWith(
      { challengeToken: "", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("answers the stored passkey, and no session of its own", async () => {
    mockFinishPasskeyRegistration.mockResolvedValueOnce({
      passkey: { id: "PASSKEY00002" },
      recoveryCodes: [],
    });

    const { finishAdminPasskeyRegistration } = await import("./mfa");

    await expect(
      finishAdminPasskeyRegistration("TENANT001", "", "{}", "en")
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
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("sends the confirmation of a factor the account already holds", async () => {
    mockFinishPasskeyRegistration.mockResolvedValueOnce({
      passkey: { id: "PASSKEY00002" },
      recoveryCodes: [],
    });

    const { finishAdminPasskeyRegistration } = await import("./mfa");

    await finishAdminPasskeyRegistration("TENANT001", "", "{}", "en", {
      code: "",
      passkeyCredentialJson: '{"id":"assertion"}',
    });
    expect(mockFinishPasskeyRegistration).toHaveBeenCalledWith(
      {
        challengeToken: "",
        confirmation: { code: "", passkeyCredentialJson: '{"id":"assertion"}' },
        credentialJson: "{}",
        name: "",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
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

    const { finishAdminPasskeyRegistration } = await import("./mfa");

    await expect(
      finishAdminPasskeyRegistration("TENANT001", "", "{}", "en")
    ).resolves.toEqual({ message, challengeExpired: false, ok: false });
  });

  // A session the API rejected is the login redirect's to handle, not a
  // challenge that ran out.
  it("rethrows a rejected session for the re-authentication flow", async () => {
    const error = new ConnectError("invalid token", Code.Unauthenticated);
    mockBeginPasskeyRegistration.mockRejectedValueOnce(error);

    const { beginAdminPasskeyRegistration } = await import("./mfa");

    await expect(
      beginAdminPasskeyRegistration("TENANT001", "", "en")
    ).rejects.toBe(error);
  });
});

describe("renaming and removing a passkey", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("names the passkey the row stands for", async () => {
    mockRenamePasskey.mockResolvedValueOnce({});

    const { renameAdminPasskey } = await import("./mfa");

    await expect(
      renameAdminPasskey("TENANT001", "PASSKEY00001", "Phone", "en")
    ).resolves.toEqual({ ok: true });
    expect(mockRenamePasskey).toHaveBeenCalledWith(
      { id: "PASSKEY00001", name: "Phone", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("words a name the API found too long", async () => {
    mockRenamePasskey.mockRejectedValueOnce(
      new ConnectError(
        "name must be at most 64 characters",
        Code.InvalidArgument
      )
    );

    const { renameAdminPasskey } = await import("./mfa");

    await expect(
      renameAdminPasskey("TENANT001", "PASSKEY00001", "x", "en")
    ).resolves.toEqual({
      message: "Use 64 characters or fewer for the name.",
      ok: false,
    });
  });

  it.each([
    [
      "the last second factor the tenant requires",
      new ConnectError(
        "the last second factor cannot be removed while two-step verification is required",
        Code.FailedPrecondition
      ),
      "This is the last second factor on your account, and this tenant requires two-step verification for administrators. Add another passkey or set up an authenticator app before removing it.",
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

    const { deleteAdminPasskey } = await import("./mfa");

    await expect(
      deleteAdminPasskey(
        "TENANT001",
        "PASSKEY00001",
        { code: "123456", passkeyCredentialJson: "" },
        "en"
      )
    ).resolves.toEqual({ message, ok: false });
  });

  it("removes the passkey the row stands for, with its confirmation", async () => {
    mockDeletePasskey.mockResolvedValueOnce({});

    const { deleteAdminPasskey } = await import("./mfa");

    await expect(
      deleteAdminPasskey(
        "TENANT001",
        "PASSKEY00001",
        { code: "123456", passkeyCredentialJson: "" },
        "en"
      )
    ).resolves.toEqual({ ok: true });
    expect(mockDeletePasskey).toHaveBeenCalledWith(
      {
        confirmation: { code: "123456", passkeyCredentialJson: "" },
        id: "PASSKEY00001",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });
});

describe("regenerating the recovery codes with a passkey", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("begins the confirmation for the signed-in account", async () => {
    mockBeginPasskeyConfirmation.mockResolvedValueOnce({
      requestOptionsJson: '{"challenge":"abc"}',
    });

    const { beginAdminPasskeyConfirmation } = await import("./mfa");

    await expect(
      beginAdminPasskeyConfirmation("TENANT001", "en")
    ).resolves.toEqual({ ok: true, optionsJson: '{"challenge":"abc"}' });
    expect(mockBeginPasskeyConfirmation).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("answers the batch the assertion replaced the codes with", async () => {
    mockRegenerateMfaRecoveryCodes.mockResolvedValueOnce({
      recoveryCodes: ["AAAAA-BBBBB"],
    });

    const { regenerateAdminMfaRecoveryCodes } = await import("./mfa");

    await expect(
      regenerateAdminMfaRecoveryCodes(
        "TENANT001",
        { passkeyCredentialJson: '{"id":"credential"}' },
        "en"
      )
    ).resolves.toEqual({ ok: true, recoveryCodes: ["AAAAA-BBBBB"] });
    expect(mockRegenerateMfaRecoveryCodes).toHaveBeenCalledWith(
      {
        passkeyCredentialJson: '{"id":"credential"}',
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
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

    const { regenerateAdminMfaRecoveryCodes } = await import("./mfa");

    await expect(
      regenerateAdminMfaRecoveryCodes(
        "TENANT001",
        { passkeyCredentialJson: "{}" },
        "en"
      )
    ).resolves.toEqual({ message, ok: false });
  });

  it("words the confirmation of an account with no passkey", async () => {
    mockBeginPasskeyConfirmation.mockRejectedValueOnce(
      new ConnectError("no passkey is registered", Code.FailedPrecondition)
    );

    const { beginAdminPasskeyConfirmation } = await import("./mfa");

    await expect(
      beginAdminPasskeyConfirmation("TENANT001", "en")
    ).resolves.toEqual({
      message:
        "No passkey is registered to your account any more. Reload the page.",
      ok: false,
    });
  });

  it("rethrows a rejected session for the re-authentication flow", async () => {
    const error = new ConnectError("invalid token", Code.Unauthenticated);
    mockRegenerateMfaRecoveryCodes.mockRejectedValueOnce(error);

    const { regenerateAdminMfaRecoveryCodes } = await import("./mfa");

    await expect(
      regenerateAdminMfaRecoveryCodes(
        "TENANT001",
        { passkeyCredentialJson: "{}" },
        "en"
      )
    ).rejects.toBe(error);
  });
});

describe("turning the authenticator app off", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("says why when it is the last factor the tenant requires", async () => {
    mockDisableMfa.mockRejectedValueOnce(
      reasonError(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.mfaLastRequiredFactor
      )
    );

    const { disableAdminMfa } = await import("./mfa");

    await expect(disableAdminMfa("TENANT001", "123456", "en")).resolves.toEqual(
      {
        message:
          "This tenant requires two-step verification for administrators, so the authenticator app cannot be turned off while it is your only second factor. Add a passkey first.",
        ok: false,
      }
    );
  });

  it("keeps the wording of an authenticator that is already off", async () => {
    mockDisableMfa.mockRejectedValueOnce(
      new ConnectError("mfa is not enabled", Code.FailedPrecondition)
    );

    const { disableAdminMfa } = await import("./mfa");

    await expect(disableAdminMfa("TENANT001", "123456", "en")).resolves.toEqual(
      {
        message:
          "Two-step verification is not set up for this account. Set it up from account settings.",
        ok: false,
      }
    );
  });
});

const INVALID_CODE_MESSAGE =
  "The code is incorrect. Check your authenticator app and try again.";

const LOCKED_MESSAGE =
  "Too many failed attempts. Wait a while before trying again.";

const EXPIRED_MESSAGE = "This sign-in has expired. Sign in again.";

describe("verifyAdminMfa", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("answers the session a code earned, sent with the challenge and the client's address", async () => {
    mockVerifyMfa.mockResolvedValueOnce({
      accessToken: { expiresAt: "2026-09-03T00:00:00Z", token: "session" },
      recoveryCodeUsed: true,
      remainingRecoveryCodes: 9,
    });

    const { verifyAdminMfa } = await import("./mfa");

    await expect(
      verifyAdminMfa("TENANT001", "challenge-token", "123456", "en")
    ).resolves.toEqual({
      ok: true,
      recoveryCodeUsed: true,
      remainingRecoveryCodes: 9,
      session: {
        accessToken: "session",
        expiresAt: Temporal.Instant.from("2026-09-03T00:00:00Z"),
      },
    });
    expect(mockVerifyMfa).toHaveBeenCalledWith(
      {
        challengeToken: "challenge-token",
        code: "123456",
        tenant: { tenantId: "TENANT001" },
      },
      CLIENT_ADDRESS_OPTIONS
    );
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it.each([
    ["no session at all", {}],
    [
      "a session with no token",
      { accessToken: { expiresAt: "2026-09-03T00:00:00Z", token: " " } },
    ],
    [
      "a session with no expiry",
      { accessToken: { expiresAt: "", token: "session" } },
    ],
  ])("refuses a verification that answered %s", async (_case, response) => {
    mockVerifyMfa.mockResolvedValueOnce({
      recoveryCodeUsed: false,
      remainingRecoveryCodes: 10,
      ...response,
    });

    const { verifyAdminMfa } = await import("./mfa");

    await expect(
      verifyAdminMfa("TENANT001", "challenge-token", "123456", "en")
    ).resolves.toEqual({
      challengeExpired: false,
      message: "Could not verify the code. Please try again later.",
      ok: false,
    });
  });

  it.each([
    [
      "a wrong code, which keeps the challenge",
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaInvalidCode),
      { challengeExpired: false, message: INVALID_CODE_MESSAGE },
    ],
    [
      "the lock a run of wrong codes set",
      reasonError(Code.ResourceExhausted, RPC_ERROR_REASON.mfaLocked),
      { challengeExpired: false, message: LOCKED_MESSAGE },
    ],
    [
      "a challenge that ran out, which goes back to the password",
      new ConnectError("invalid token", Code.Unauthenticated),
      { challengeExpired: true, message: EXPIRED_MESSAGE },
    ],
    [
      "a console that stopped taking passwords since, which goes back to the sign-in screen",
      reasonError(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.passwordSignInDisabled
      ),
      { challengeExpired: true, message: EXPIRED_MESSAGE },
    ],
    [
      "an account whose authenticator is off",
      new ConnectError("mfa is not enabled", Code.FailedPrecondition),
      {
        challengeExpired: false,
        message:
          "Two-step verification is not set up for this account. Set it up from account settings.",
      },
    ],
  ])("words %s", async (_case, error, expected) => {
    mockVerifyMfa.mockRejectedValueOnce(error);

    const { verifyAdminMfa } = await import("./mfa");

    await expect(
      verifyAdminMfa("TENANT001", "challenge-token", "123456", "en")
    ).resolves.toEqual({ ...expected, ok: false });
  });

  it("rethrows a failure it cannot classify", async () => {
    const error = new ConnectError("boom", Code.Internal);
    mockVerifyMfa.mockRejectedValueOnce(error);

    const { verifyAdminMfa } = await import("./mfa");

    await expect(
      verifyAdminMfa("TENANT001", "challenge-token", "123456", "en")
    ).rejects.toBe(error);
  });
});

describe("starting an enrollment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("answers the secret for a login held at the enroll challenge, with the client's address and no session", async () => {
    mockStartMfaEnrollment.mockResolvedValueOnce({
      otpauthUri: " otpauth://totp/Publira:admin?secret=ABC ",
      secret: " ABC ",
    });

    const { startAdminMfaEnrollment } = await import("./mfa");

    await expect(
      startAdminMfaEnrollment("TENANT001", "challenge-token", "en")
    ).resolves.toEqual({
      ok: true,
      otpauthUri: "otpauth://totp/Publira:admin?secret=ABC",
      secret: "ABC",
    });
    expect(mockStartMfaEnrollment).toHaveBeenCalledWith(
      { challengeToken: "challenge-token", tenant: { tenantId: "TENANT001" } },
      CLIENT_ADDRESS_OPTIONS
    );
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("answers the secret for the signed-in account, with its session and its confirmation", async () => {
    mockStartMfaEnrollment.mockResolvedValueOnce({
      otpauthUri: "otpauth://totp/Publira:admin?secret=ABC",
      secret: "ABC",
    });

    const { startAdminMfaEnrollment } = await import("./mfa");

    await expect(
      startAdminMfaEnrollment("TENANT001", "", "en", {
        code: "",
        passkeyCredentialJson: '{"id":"assertion"}',
      })
    ).resolves.toEqual({
      ok: true,
      otpauthUri: "otpauth://totp/Publira:admin?secret=ABC",
      secret: "ABC",
    });
    expect(mockStartMfaEnrollment).toHaveBeenCalledWith(
      {
        challengeToken: "",
        confirmation: { code: "", passkeyCredentialJson: '{"id":"assertion"}' },
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    ["no secret", { otpauthUri: "otpauth://totp/Publira:admin", secret: " " }],
    ["no URI", { otpauthUri: "", secret: "ABC" }],
  ])(
    "refuses an enrollment the API answered with %s",
    async (_case, response) => {
      mockStartMfaEnrollment.mockResolvedValueOnce(response);

      const { startAdminMfaEnrollment } = await import("./mfa");

      await expect(
        startAdminMfaEnrollment("TENANT001", "challenge-token", "en")
      ).resolves.toEqual({
        challengeExpired: false,
        message:
          "Could not set up two-step verification. Please try again later.",
        ok: false,
      });
    }
  );

  it.each([
    [
      "an enroll challenge that ran out",
      new ConnectError("invalid token", Code.Unauthenticated),
      { challengeExpired: true, message: EXPIRED_MESSAGE },
    ],
    [
      "an account that enrolled in the meantime",
      new ConnectError("mfa is already enabled", Code.FailedPrecondition),
      {
        challengeExpired: false,
        message:
          "Two-step verification is already set up for this account. Sign in with your authenticator.",
      },
    ],
  ])("words %s under a challenge", async (_case, error, expected) => {
    mockStartMfaEnrollment.mockRejectedValueOnce(error);

    const { startAdminMfaEnrollment } = await import("./mfa");

    await expect(
      startAdminMfaEnrollment("TENANT001", "challenge-token", "en")
    ).resolves.toEqual({ ...expected, ok: false });
  });

  // A refused confirmation is `unauthenticated`, as a rejected session is, and
  // must stay a message beside the form rather than sign the operator out.
  it.each([
    [
      "a confirming code the API did not accept",
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaInvalidCode),
      INVALID_CODE_MESSAGE,
    ],
    [
      "a confirming passkey the API did not accept",
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaPasskeyRefused),
      "That passkey was not accepted. Use a passkey registered to this account.",
    ],
    [
      "the lock a run of refused confirmations set",
      reasonError(Code.ResourceExhausted, RPC_ERROR_REASON.mfaLocked),
      LOCKED_MESSAGE,
    ],
  ])("words %s for the signed-in account", async (_case, error, message) => {
    mockStartMfaEnrollment.mockRejectedValueOnce(error);

    const { startAdminMfaEnrollment } = await import("./mfa");

    await expect(
      startAdminMfaEnrollment("TENANT001", "", "en", {
        code: "000000",
        passkeyCredentialJson: "",
      })
    ).resolves.toEqual({ message, challengeExpired: false, ok: false });
  });

  // A session the API rejected is the login redirect's to handle, not a
  // challenge that ran out.
  it("rethrows a rejected session for the re-authentication flow", async () => {
    const error = new ConnectError("invalid token", Code.Unauthenticated);
    mockStartMfaEnrollment.mockRejectedValueOnce(error);

    const { startAdminMfaEnrollment } = await import("./mfa");

    await expect(startAdminMfaEnrollment("TENANT001", "", "en")).rejects.toBe(
      error
    );
  });
});

describe("confirming an enrollment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("answers the recovery codes and the session that finished a held login", async () => {
    mockConfirmMfaEnrollment.mockResolvedValueOnce({
      accessToken: { expiresAt: "2026-09-03T00:00:00Z", token: "session" },
      recoveryCodes: ["ABCDE-FGHJK"],
    });

    const { confirmAdminMfaEnrollment } = await import("./mfa");

    await expect(
      confirmAdminMfaEnrollment("TENANT001", "challenge-token", "123456", "en")
    ).resolves.toEqual({
      ok: true,
      recoveryCodes: ["ABCDE-FGHJK"],
      session: {
        accessToken: "session",
        expiresAt: Temporal.Instant.from("2026-09-03T00:00:00Z"),
      },
    });
    expect(mockConfirmMfaEnrollment).toHaveBeenCalledWith(
      {
        challengeToken: "challenge-token",
        code: "123456",
        tenant: { tenantId: "TENANT001" },
      },
      CLIENT_ADDRESS_OPTIONS
    );
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("answers the recovery codes, and no session of its own, for the signed-in account", async () => {
    mockConfirmMfaEnrollment.mockResolvedValueOnce({
      recoveryCodes: ["ABCDE-FGHJK"],
    });

    const { confirmAdminMfaEnrollment } = await import("./mfa");

    await expect(
      confirmAdminMfaEnrollment("TENANT001", "", "123456", "en")
    ).resolves.toEqual({
      ok: true,
      recoveryCodes: ["ABCDE-FGHJK"],
      session: null,
    });
    expect(mockConfirmMfaEnrollment).toHaveBeenCalledWith(
      {
        challengeToken: "",
        code: "123456",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    [
      "a wrong code, which keeps the challenge",
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaInvalidCode),
      { challengeExpired: false, message: INVALID_CODE_MESSAGE },
    ],
    [
      "the lock a run of wrong codes set",
      reasonError(Code.ResourceExhausted, RPC_ERROR_REASON.mfaLocked),
      { challengeExpired: false, message: LOCKED_MESSAGE },
    ],
    [
      "an enroll challenge that ran out",
      new ConnectError("invalid token", Code.Unauthenticated),
      { challengeExpired: true, message: EXPIRED_MESSAGE },
    ],
  ])("words %s under a challenge", async (_case, error, expected) => {
    mockConfirmMfaEnrollment.mockRejectedValueOnce(error);

    const { confirmAdminMfaEnrollment } = await import("./mfa");

    await expect(
      confirmAdminMfaEnrollment("TENANT001", "challenge-token", "123456", "en")
    ).resolves.toEqual({ ...expected, ok: false });
  });

  it.each([
    [
      "a wrong code",
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaInvalidCode),
      INVALID_CODE_MESSAGE,
    ],
    [
      "an authenticator another tab already confirmed",
      new ConnectError("mfa is already enabled", Code.FailedPrecondition),
      "Two-step verification is already set up for this account. Sign in with your authenticator.",
    ],
  ])("words %s for the signed-in account", async (_case, error, message) => {
    mockConfirmMfaEnrollment.mockRejectedValueOnce(error);

    const { confirmAdminMfaEnrollment } = await import("./mfa");

    await expect(
      confirmAdminMfaEnrollment("TENANT001", "", "123456", "en")
    ).resolves.toEqual({ message, challengeExpired: false, ok: false });
  });

  it("rethrows a rejected session for the re-authentication flow", async () => {
    const error = new ConnectError("invalid token", Code.Unauthenticated);
    mockConfirmMfaEnrollment.mockRejectedValueOnce(error);

    const { confirmAdminMfaEnrollment } = await import("./mfa");

    await expect(
      confirmAdminMfaEnrollment("TENANT001", "", "123456", "en")
    ).rejects.toBe(error);
  });
});

describe("turning the authenticator app off with a code", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("sends the code with the signed-in account's session", async () => {
    mockDisableMfa.mockResolvedValueOnce({});

    const { disableAdminMfa } = await import("./mfa");

    await expect(disableAdminMfa("TENANT001", "123456", "en")).resolves.toEqual(
      { ok: true }
    );
    expect(mockDisableMfa).toHaveBeenCalledWith(
      { code: "123456", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    [
      "a wrong code",
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaInvalidCode),
      INVALID_CODE_MESSAGE,
    ],
    [
      "the lock a run of wrong codes set",
      reasonError(Code.ResourceExhausted, RPC_ERROR_REASON.mfaLocked),
      LOCKED_MESSAGE,
    ],
  ])("words %s", async (_case, error, message) => {
    mockDisableMfa.mockRejectedValueOnce(error);

    const { disableAdminMfa } = await import("./mfa");

    await expect(disableAdminMfa("TENANT001", "123456", "en")).resolves.toEqual(
      { message, ok: false }
    );
  });

  it("rethrows a rejected session for the re-authentication flow", async () => {
    const error = new ConnectError("invalid token", Code.Unauthenticated);
    mockDisableMfa.mockRejectedValueOnce(error);

    const { disableAdminMfa } = await import("./mfa");

    await expect(disableAdminMfa("TENANT001", "123456", "en")).rejects.toBe(
      error
    );
  });
});

describe("regenerating the recovery codes with a code", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("answers the batch the code replaced the codes with", async () => {
    mockRegenerateMfaRecoveryCodes.mockResolvedValueOnce({
      recoveryCodes: ["AAAAA-BBBBB"],
    });

    const { regenerateAdminMfaRecoveryCodes } = await import("./mfa");

    await expect(
      regenerateAdminMfaRecoveryCodes("TENANT001", { code: "123456" }, "en")
    ).resolves.toEqual({ ok: true, recoveryCodes: ["AAAAA-BBBBB"] });
    expect(mockRegenerateMfaRecoveryCodes).toHaveBeenCalledWith(
      { code: "123456", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    [
      "a wrong code",
      reasonError(Code.Unauthenticated, RPC_ERROR_REASON.mfaInvalidCode),
      INVALID_CODE_MESSAGE,
    ],
    [
      "the lock a run of wrong codes set",
      reasonError(Code.ResourceExhausted, RPC_ERROR_REASON.mfaLocked),
      LOCKED_MESSAGE,
    ],
    [
      "an account whose authenticator is off",
      new ConnectError("mfa is not enabled", Code.FailedPrecondition),
      "Two-step verification is not set up for this account. Set it up from account settings.",
    ],
  ])("words %s", async (_case, error, message) => {
    mockRegenerateMfaRecoveryCodes.mockRejectedValueOnce(error);

    const { regenerateAdminMfaRecoveryCodes } = await import("./mfa");

    await expect(
      regenerateAdminMfaRecoveryCodes("TENANT001", { code: "123456" }, "en")
    ).resolves.toEqual({ message, ok: false });
  });

  it("rethrows a rejected session for the re-authentication flow", async () => {
    const error = new ConnectError("invalid token", Code.Unauthenticated);
    mockRegenerateMfaRecoveryCodes.mockRejectedValueOnce(error);

    const { regenerateAdminMfaRecoveryCodes } = await import("./mfa");

    await expect(
      regenerateAdminMfaRecoveryCodes("TENANT001", { code: "123456" }, "en")
    ).rejects.toBe(error);
  });
});

describe("confirmationRejectionMessage", () => {
  beforeEach(() => {
    vi.resetModules();
  });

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

describe("adminMfaStatusCacheTag", () => {
  it("names the tenant's status read whatever whitespace the id came with", async () => {
    const { adminMfaStatusCacheTag } = await import("./mfa");

    expect(adminMfaStatusCacheTag(" TENANT001 ")).toBe(
      "tenant:TENANT001:admin-mfa-status"
    );
  });
});
