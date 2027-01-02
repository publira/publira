import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { IdentityProvider } from "@publira/api-client/public/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockBeginPasskeyConfirmation,
  mockBeginPasskeyRegistration,
  mockDeletePasskey,
  mockFinishPasskeyRegistration,
  mockListMyPasskeys,
  mockRenamePasskey,
  mockBeginPasskeyLogin,
  mockCacheLife,
  mockChangePassword,
  mockCacheTag,
  mockConfirmEmailChange,
  mockConfirmPasswordReset,
  mockCreateUser,
  mockFinishPasskeyLogin,
  mockLogin,
  mockDeleteMe,
  mockDeleteMyIcon,
  mockLogout,
  mockGetMe,
  mockGetNotificationSettings,
  mockLinkIdentity,
  mockListMyIdentities,
  mockLoginWithIdToken,
  mockRequestEmailChange,
  mockRequestEmailVerification,
  mockRequestPasswordReset,
  mockResolveAccessToken,
  mockSelectMyIcon,
  mockUnlinkIdentity,
  mockUpdateMe,
  mockUpdateNotificationSettings,
  mockUploadMyIcon,
  mockVerifyMfa,
  mockVerifyUserEmail,
} = vi.hoisted(() => ({
  mockBeginPasskeyConfirmation: vi.fn(),
  mockBeginPasskeyLogin: vi.fn(),
  mockBeginPasskeyRegistration: vi.fn(),
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockChangePassword: vi.fn(),
  mockConfirmEmailChange: vi.fn(),
  mockConfirmPasswordReset: vi.fn(),
  mockCreateUser: vi.fn(),
  mockDeleteMe: vi.fn(),
  mockDeleteMyIcon: vi.fn(),
  mockDeletePasskey: vi.fn(),
  mockFinishPasskeyLogin: vi.fn(),
  mockFinishPasskeyRegistration: vi.fn(),
  mockGetMe: vi.fn(),
  mockGetNotificationSettings: vi.fn(),
  mockLinkIdentity: vi.fn(),
  mockListMyIdentities: vi.fn(),
  mockListMyPasskeys: vi.fn(),
  mockLogin: vi.fn(),
  mockLoginWithIdToken: vi.fn(),
  mockLogout: vi.fn(),
  mockRenamePasskey: vi.fn(),
  mockRequestEmailChange: vi.fn(),
  mockRequestEmailVerification: vi.fn(),
  mockRequestPasswordReset: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockSelectMyIcon: vi.fn(),
  mockUnlinkIdentity: vi.fn(),
  mockUpdateMe: vi.fn(),
  mockUpdateNotificationSettings: vi.fn(),
  mockUploadMyIcon: vi.fn(),
  mockVerifyMfa: vi.fn(),
  mockVerifyUserEmail: vi.fn(),
}));

// The token-spending calls run without the Next.js cache runtime here, so the
// `"use cache: private"` helpers are stubbed rather than exercised.
vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    auth: {
      beginPasskeyConfirmation: mockBeginPasskeyConfirmation,
      beginPasskeyLogin: mockBeginPasskeyLogin,
      beginPasskeyRegistration: mockBeginPasskeyRegistration,
      changePassword: mockChangePassword,
      confirmEmailChange: mockConfirmEmailChange,
      confirmPasswordReset: mockConfirmPasswordReset,
      createUser: mockCreateUser,
      deleteMe: mockDeleteMe,
      deleteMyIcon: mockDeleteMyIcon,
      deletePasskey: mockDeletePasskey,
      finishPasskeyLogin: mockFinishPasskeyLogin,
      finishPasskeyRegistration: mockFinishPasskeyRegistration,
      getMe: mockGetMe,
      getNotificationSettings: mockGetNotificationSettings,
      linkIdentity: mockLinkIdentity,
      listMyIdentities: mockListMyIdentities,
      listMyPasskeys: mockListMyPasskeys,
      login: mockLogin,
      loginWithIdToken: mockLoginWithIdToken,
      logout: mockLogout,
      renamePasskey: mockRenamePasskey,
      requestEmailChange: mockRequestEmailChange,
      requestEmailVerification: mockRequestEmailVerification,
      requestPasswordReset: mockRequestPasswordReset,
      selectMyIcon: mockSelectMyIcon,
      unlinkIdentity: mockUnlinkIdentity,
      updateMe: mockUpdateMe,
      updateNotificationSettings: mockUpdateNotificationSettings,
      uploadMyIcon: mockUploadMyIcon,
      verifyMfa: mockVerifyMfa,
      verifyUserEmail: mockVerifyUserEmail,
    },
  },
  buildClientAddressHeaders: () =>
    Promise.resolve({ headers: { "X-Forwarded-For": "203.0.113.7" } }),
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

const importAuth = () => import("./auth");

const DROPPED_ENTRY = { expire: 0, revalidate: 0, stale: 0 };

/** The notification grid of a reader who has saved nothing. */
const NOTIFICATION_CELLS_UNSAVED = {
  announcementsEmailEnabled: true,
  announcementsInboxEnabled: true,
  announcementsMobilePushEnabled: false,
  announcementsWebPushEnabled: false,
  commentsEmailEnabled: true,
  commentsInboxEnabled: true,
  followedCreatorsEmailEnabled: true,
  followedCreatorsInboxEnabled: true,
  followedCreatorsMobilePushEnabled: true,
  followedCreatorsWebPushEnabled: true,
  followedEpisodesEmailEnabled: true,
  followedEpisodesInboxEnabled: true,
  followedEpisodesMobilePushEnabled: true,
  followedEpisodesWebPushEnabled: true,
};

const ICON_URL = "/images/users/U001/icon/original.png";

const ICON_UPLOAD = {
  contentType: "image/png",
  data: new Uint8Array([1]),
};

/** An account as the API answers it once an icon is set. */
const ICON_USER = {
  birthDate: "",
  email: "alice@example.com",
  iconImageVariants: [
    {
      contentType: "image/png",
      fileSizeBytes: 2048n,
      height: 512,
      label: "original",
      url: ICON_URL,
      width: 512,
    },
  ],
  name: "Alice",
  publicId: "U001",
  role: "reader",
};

/** The API's refusal of a sign-in whose account is suspended. */
const accountSuspendedError = (): ConnectError =>
  new ConnectError(
    "the account is suspended",
    Code.FailedPrecondition,
    undefined,
    [
      {
        desc: ErrorInfoSchema,
        value: { domain: "publira", reason: RPC_ERROR_REASON.accountSuspended },
      },
    ]
  );

/** The API's refusal of the new password in `field`, for `reason`. */
const passwordLengthError = (field: string, reason: string): ConnectError =>
  new ConnectError("refused", Code.InvalidArgument, undefined, [
    {
      desc: BadRequestSchema,
      value: { fieldViolations: [{ field, reason }] },
    },
  ]);

describe("web-storefront auth", () => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue("sid_001");
  });

  it("loginPublic: refuses the credentials when the response carries no session", async () => {
    const { loginPublic } = await importAuth();
    mockLogin.mockResolvedValueOnce({
      accessToken: {},
    });

    await expect(
      loginPublic("a@b.com", "pw", "TENANT001", "")
    ).resolves.toEqual({
      ok: false,
      refusal: "credentials",
    });
  });

  it("loginPublic: refuses a session whose expiry names no instant", async () => {
    const { loginPublic } = await importAuth();
    mockLogin.mockResolvedValueOnce({
      accessToken: { expiresAt: "2030-01-01T00:00:00", token: "tok" },
    });

    await expect(
      loginPublic("a@b.com", "pw", "TENANT001", "")
    ).resolves.toEqual({
      ok: false,
      refusal: "credentials",
    });
  });

  it("loginPublic: refuses the credentials on a wrong email or password", async () => {
    const { loginPublic } = await importAuth();
    mockLogin.mockRejectedValueOnce(
      new ConnectError("invalid credentials", Code.Unauthenticated)
    );

    await expect(
      loginPublic("a@b.com", "pw", "TENANT001", "")
    ).resolves.toEqual({
      ok: false,
      refusal: "credentials",
    });
  });

  it("loginPublic: reports a suspended account apart from wrong credentials", async () => {
    const { loginPublic } = await importAuth();
    mockLogin.mockRejectedValueOnce(accountSuspendedError());

    await expect(
      loginPublic("a@b.com", "pw", "TENANT001", "")
    ).resolves.toEqual({
      ok: false,
      refusal: "suspended",
    });
  });

  it("loginPublic: refuses the credentials on another failed precondition", async () => {
    const { loginPublic } = await importAuth();
    mockLogin.mockRejectedValueOnce(
      new ConnectError("email is not verified", Code.FailedPrecondition)
    );

    await expect(
      loginPublic("a@b.com", "pw", "TENANT001", "")
    ).resolves.toEqual({
      ok: false,
      refusal: "credentials",
    });
  });

  it("loginPublic: reports too many attempts apart from wrong credentials", async () => {
    const { loginPublic } = await importAuth();
    mockLogin.mockRejectedValueOnce(
      new ConnectError("rate limited", Code.ResourceExhausted)
    );

    await expect(
      loginPublic("a@b.com", "pw", "TENANT001", "")
    ).resolves.toEqual({
      ok: false,
      refusal: "rate-limited",
    });
  });

  it("loginPublic: answers the session the API issued", async () => {
    const { loginPublic } = await importAuth();
    mockLogin.mockResolvedValueOnce({
      accessToken: { expiresAt: "2030-01-01T00:00:00Z", token: "tok" },
    });

    await expect(
      loginPublic("a@b.com", "pw", "TENANT001", "")
    ).resolves.toEqual({
      device: null,
      ok: true,
      session: {
        accessToken: "tok",
        expiresAt: Temporal.Instant.from("2030-01-01T00:00:00Z"),
      },
    });
    expect(mockLogin).toHaveBeenCalledWith(
      {
        deviceToken: "",
        email: "a@b.com",
        password: "pw",
        tenant: { tenantId: "TENANT001" },
      },
      expect.anything()
    );
  });

  it("loginPublic: presents the browser's device token and answers the device the API issued", async () => {
    const { loginPublic } = await importAuth();
    mockLogin.mockResolvedValueOnce({
      accessToken: { expiresAt: "2030-01-01T00:00:00Z", token: "tok" },
      device: { expiresAt: "2030-03-31T00:00:00Z", token: "device-new" },
    });

    await expect(
      loginPublic("a@b.com", "pw", "TENANT001", "device-old")
    ).resolves.toMatchObject({
      device: {
        expiresAt: Temporal.Instant.from("2030-03-31T00:00:00Z"),
        token: "device-new",
      },
      ok: true,
    });
    expect(mockLogin).toHaveBeenCalledWith(
      expect.objectContaining({ deviceToken: "device-old" }),
      expect.anything()
    );
  });

  it("loginPublic: answers the device a right password was issued along with a challenge", async () => {
    const { loginPublic } = await importAuth();
    mockLogin.mockResolvedValueOnce({
      device: { expiresAt: "2030-03-31T00:00:00Z", token: "device-new" },
      mfaChallenge: { expiresAt: "2030-01-01T00:05:00Z", token: "chl" },
    });

    await expect(
      loginPublic("a@b.com", "pw", "TENANT001", "")
    ).resolves.toEqual({
      device: {
        expiresAt: Temporal.Instant.from("2030-03-31T00:00:00Z"),
        token: "device-new",
      },
      mfaChallenge: { expiresAt: "2030-01-01T00:05:00Z", token: "chl" },
      ok: true,
    });
  });

  it("loginPublic: answers the challenge of an account that holds an authenticator", async () => {
    const { loginPublic } = await importAuth();
    mockLogin.mockResolvedValueOnce({
      mfaChallenge: { expiresAt: "2030-01-01T00:05:00Z", token: "chl" },
    });

    await expect(
      loginPublic("a@b.com", "pw", "TENANT001", "")
    ).resolves.toEqual({
      device: null,
      mfaChallenge: { expiresAt: "2030-01-01T00:05:00Z", token: "chl" },
      ok: true,
    });
  });

  it("loginPublic: does not take a challenge whose expiry is not an instant", async () => {
    const { loginPublic } = await importAuth();
    mockLogin.mockResolvedValueOnce({
      mfaChallenge: { expiresAt: "soon", token: "chl" },
    });

    await expect(
      loginPublic("a@b.com", "pw", "TENANT001", "")
    ).resolves.toEqual({
      ok: false,
      refusal: "credentials",
    });
  });

  it("verifyMfaPublic: exchanges the challenge and a code for a session", async () => {
    const { verifyMfaPublic } = await importAuth();
    mockVerifyMfa.mockResolvedValueOnce({
      accessToken: { expiresAt: "2030-01-01T00:00:00Z", token: "tok" },
      recoveryCodeUsed: true,
      remainingRecoveryCodes: 9,
    });

    await expect(
      verifyMfaPublic("TENANT001", "chl", "abcde-12345")
    ).resolves.toEqual({
      kind: "signed_in",
      recoveryCodeUsed: true,
      remainingRecoveryCodes: 9,
      session: {
        accessToken: "tok",
        expiresAt: Temporal.Instant.from("2030-01-01T00:00:00Z"),
      },
    });
    expect(mockVerifyMfa).toHaveBeenCalledWith(
      {
        challengeToken: "chl",
        code: "abcde-12345",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { "X-Forwarded-For": "203.0.113.7" } }
    );
  });

  it.each([
    ["a wrong code", Code.Unauthenticated, "MFA_INVALID_CODE", "invalid_code"],
    ["a locked account", Code.ResourceExhausted, "MFA_LOCKED", "locked"],
    ["too many attempts", Code.ResourceExhausted, "", "rate_limited"],
  ])(
    "verifyMfaPublic: keeps the challenge on %s",
    async (_case, code, reason, refusal) => {
      const { verifyMfaPublic } = await importAuth();
      mockVerifyMfa.mockRejectedValueOnce(
        new ConnectError(
          "no",
          code,
          undefined,
          reason
            ? [{ desc: ErrorInfoSchema, value: { domain: "publira", reason } }]
            : undefined
        )
      );

      await expect(
        verifyMfaPublic("TENANT001", "chl", "123456")
      ).resolves.toEqual({ kind: "refused", refusal });
    }
  );

  it("verifyMfaPublic: ends a challenge the API no longer takes", async () => {
    const { verifyMfaPublic } = await importAuth();
    mockVerifyMfa.mockRejectedValueOnce(
      new ConnectError("expired", Code.Unauthenticated)
    );

    await expect(
      verifyMfaPublic("TENANT001", "chl", "123456")
    ).resolves.toEqual({ kind: "expired" });
  });

  it("verifyMfaPublic: lets a failure it cannot explain through", async () => {
    const { verifyMfaPublic } = await importAuth();
    const failure = new ConnectError("boom", Code.Internal);
    mockVerifyMfa.mockRejectedValueOnce(failure);

    await expect(verifyMfaPublic("TENANT001", "chl", "123456")).rejects.toBe(
      failure
    );
  });

  it("beginPasskeyLoginPublic: answers the options, asked for from the reader's address", async () => {
    const { beginPasskeyLoginPublic } = await importAuth();
    mockBeginPasskeyLogin.mockResolvedValueOnce({
      requestOptionsJson: '{"challenge":"abc"}',
    });

    await expect(beginPasskeyLoginPublic("TENANT001")).resolves.toEqual({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
    expect(mockBeginPasskeyLogin).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { "X-Forwarded-For": "203.0.113.7" } }
    );
  });

  it("beginPasskeyLoginPublic: reports too many attempts", async () => {
    const { beginPasskeyLoginPublic } = await importAuth();
    mockBeginPasskeyLogin.mockRejectedValueOnce(
      new ConnectError("rate limited", Code.ResourceExhausted)
    );

    await expect(beginPasskeyLoginPublic("TENANT001")).resolves.toEqual({
      ok: false,
      refusal: "rate-limited",
    });
  });

  it("beginPasskeyLoginPublic: lets a failure it cannot explain through", async () => {
    const { beginPasskeyLoginPublic } = await importAuth();
    const failure = new ConnectError("boom", Code.Internal);
    mockBeginPasskeyLogin.mockRejectedValueOnce(failure);

    await expect(beginPasskeyLoginPublic("TENANT001")).rejects.toBe(failure);
  });

  it("finishPasskeyLoginPublic: answers the session the API issued", async () => {
    const { finishPasskeyLoginPublic } = await importAuth();
    mockFinishPasskeyLogin.mockResolvedValueOnce({
      accessToken: { expiresAt: "2030-01-01T00:00:00Z", token: "tok" },
    });

    await expect(
      finishPasskeyLoginPublic("TENANT001", '{"id":"cred"}')
    ).resolves.toEqual({
      ok: true,
      session: {
        accessToken: "tok",
        expiresAt: Temporal.Instant.from("2030-01-01T00:00:00Z"),
      },
    });
    expect(mockFinishPasskeyLogin).toHaveBeenCalledWith(
      { credentialJson: '{"id":"cred"}', tenant: { tenantId: "TENANT001" } },
      { headers: { "X-Forwarded-For": "203.0.113.7" } }
    );
  });

  it.each([
    ["an assertion the API does not accept", Code.Unauthenticated],
    ["an account that cannot sign in", Code.FailedPrecondition],
  ])("finishPasskeyLoginPublic: refuses %s", async (_case, code) => {
    const { finishPasskeyLoginPublic } = await importAuth();
    mockFinishPasskeyLogin.mockRejectedValueOnce(new ConnectError("no", code));

    await expect(
      finishPasskeyLoginPublic("TENANT001", '{"id":"cred"}')
    ).resolves.toEqual({ ok: false, refusal: "refused" });
  });

  it("finishPasskeyLoginPublic: reports a suspended account apart from other refusals", async () => {
    const { finishPasskeyLoginPublic } = await importAuth();
    mockFinishPasskeyLogin.mockRejectedValueOnce(accountSuspendedError());

    await expect(
      finishPasskeyLoginPublic("TENANT001", '{"id":"cred"}')
    ).resolves.toEqual({ ok: false, refusal: "suspended" });
  });

  it("finishPasskeyLoginPublic: refuses an answer without a session", async () => {
    const { finishPasskeyLoginPublic } = await importAuth();
    mockFinishPasskeyLogin.mockResolvedValueOnce({ accessToken: {} });

    await expect(
      finishPasskeyLoginPublic("TENANT001", '{"id":"cred"}')
    ).resolves.toEqual({ ok: false, refusal: "refused" });
  });

  const idTokenSignIn = {
    authorizationCode: "",
    idToken: "header.payload.signature",
    nonce: "nonce-value",
    provider: "google" as const,
    redirectUri: "https://reader.example/api/v1/auth/google/callback",
  };

  it("loginWithIdToken: signs the reader in with the provider's token", async () => {
    const { loginWithIdToken } = await importAuth();
    mockLoginWithIdToken.mockResolvedValueOnce({
      accessToken: { expiresAt: "2030-01-01T00:00:00Z", token: "tok" },
    });

    const outcome = await loginWithIdToken("TENANT001", idTokenSignIn);

    expect(mockLoginWithIdToken).toHaveBeenCalledWith(
      {
        agreedPageVersionIds: [],
        authorizationCode: "",
        birthDate: "",
        idToken: "header.payload.signature",
        name: "",
        nonce: "nonce-value",
        provider: IdentityProvider.GOOGLE,
        redirectUri: "https://reader.example/api/v1/auth/google/callback",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { "X-Forwarded-For": "203.0.113.7" } }
    );
    expect(outcome).toEqual({
      kind: "signed_in",
      session: {
        accessToken: "tok",
        expiresAt: Temporal.Instant.from("2030-01-01T00:00:00Z"),
      },
    });
  });

  it("loginWithIdToken: answers the challenge of an account that holds an authenticator", async () => {
    const { loginWithIdToken } = await importAuth();
    mockLoginWithIdToken.mockResolvedValueOnce({
      mfaChallenge: { expiresAt: "2030-01-01T00:05:00Z", token: "chl" },
    });

    await expect(loginWithIdToken("TENANT001", idTokenSignIn)).resolves.toEqual(
      {
        challenge: { expiresAt: "2030-01-01T00:05:00Z", token: "chl" },
        kind: "mfa_required",
      }
    );
  });

  it("loginWithIdToken: reports the consent a first sign-in still needs", async () => {
    const { loginWithIdToken } = await importAuth();
    mockLoginWithIdToken.mockRejectedValueOnce(
      new ConnectError("consent", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "agreed_page_version_ids" }] },
        },
      ])
    );

    await expect(loginWithIdToken("TENANT001", idTokenSignIn)).resolves.toEqual(
      { kind: "consent_required" }
    );
  });

  it("loginWithIdToken: reports a first sign-in the tenant's closed sign-up refuses", async () => {
    const { loginWithIdToken } = await importAuth();
    mockLoginWithIdToken.mockRejectedValueOnce(
      new ConnectError("closed", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "SIGN_UP_CLOSED" },
        },
      ])
    );

    await expect(loginWithIdToken("TENANT001", idTokenSignIn)).resolves.toEqual(
      { kind: "sign_up_closed" }
    );
  });

  it("loginWithIdToken: hands a refusal back for the caller to word", async () => {
    const { loginWithIdToken } = await importAuth();
    const error = new ConnectError("disabled", Code.FailedPrecondition);
    mockLoginWithIdToken.mockRejectedValueOnce(error);

    await expect(loginWithIdToken("TENANT001", idTokenSignIn)).resolves.toEqual(
      { error, kind: "refused" }
    );
  });

  it("loginWithIdToken: lets a failure it cannot classify through", async () => {
    const { loginWithIdToken } = await importAuth();
    mockLoginWithIdToken.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(
      loginWithIdToken("TENANT001", idTokenSignIn)
    ).rejects.toMatchObject({ code: Code.Internal });
  });

  it("listMyIdentities: maps the linked providers and whether a password and a passkey are set", async () => {
    const { listMyIdentities } = await importAuth();
    mockListMyIdentities.mockResolvedValueOnce({
      hasPasskey: true,
      hasPassword: false,
      identities: [
        {
          email: "reader@example.com",
          linkedAt: "2026-09-01T00:00:00Z",
          provider: IdentityProvider.APPLE,
        },
        {
          email: "unknown@example.com",
          linkedAt: "2026-09-01T00:00:00Z",
          provider: IdentityProvider.UNSPECIFIED,
        },
      ],
    });

    await expect(listMyIdentities("TENANT001")).resolves.toEqual({
      hasPasskey: true,
      hasPassword: false,
      identities: [
        {
          email: "reader@example.com",
          linkedAt: "2026-09-01T00:00:00Z",
          provider: "apple",
        },
      ],
    });
  });

  it("linkMyIdentity: links the provider account of the fresh sign-in to the session's", async () => {
    const { linkMyIdentity } = await importAuth();
    mockLinkIdentity.mockResolvedValueOnce({});

    await expect(
      linkMyIdentity(
        "TENANT001",
        {
          authorizationCode: "apple-code",
          idToken: "header.payload.signature",
          nonce: "nonce-value",
          provider: "apple",
          redirectUri: "https://reader.example/api/v1/auth/apple/callback",
        },
        "sid_001"
      )
    ).resolves.toEqual({ kind: "linked" });
    expect(mockLinkIdentity).toHaveBeenCalledWith(
      {
        authorizationCode: "apple-code",
        idToken: "header.payload.signature",
        nonce: "nonce-value",
        provider: IdentityProvider.APPLE,
        redirectUri: "https://reader.example/api/v1/auth/apple/callback",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it.each([
    ["IDENTITY_LINKED_TO_ANOTHER_ACCOUNT", "linked_to_another_account"],
    ["PROVIDER_ALREADY_LINKED", "provider_already_linked"],
  ])("linkMyIdentity: names the %s refusal", async (reason, kind) => {
    const { linkMyIdentity } = await importAuth();
    mockLinkIdentity.mockRejectedValueOnce(
      new ConnectError("refused", Code.FailedPrecondition, undefined, [
        { desc: ErrorInfoSchema, value: { domain: "publira", reason } },
      ])
    );

    await expect(
      linkMyIdentity(
        "TENANT001",
        {
          authorizationCode: "",
          idToken: "header.payload.signature",
          nonce: "nonce-value",
          provider: "google",
          redirectUri: "https://reader.example/api/v1/auth/google/callback",
        },
        "sid_001"
      )
    ).resolves.toEqual({ kind });
  });

  it("linkMyIdentity: hands any other refusal back for the caller to word", async () => {
    const { linkMyIdentity } = await importAuth();
    const error = new ConnectError("invalid ID token", Code.InvalidArgument);
    mockLinkIdentity.mockRejectedValueOnce(error);

    await expect(
      linkMyIdentity(
        "TENANT001",
        {
          authorizationCode: "",
          idToken: "header.payload.signature",
          nonce: "nonce-value",
          provider: "google",
          redirectUri: "https://reader.example/api/v1/auth/google/callback",
        },
        "sid_001"
      )
    ).resolves.toEqual({ error, kind: "refused" });
  });

  it("linkMyIdentity: propagates an ended session for the caller to sign the reader in again", async () => {
    const { linkMyIdentity } = await importAuth();
    mockLinkIdentity.mockRejectedValueOnce(
      new ConnectError("session ended", Code.Unauthenticated)
    );

    await expect(
      linkMyIdentity(
        "TENANT001",
        {
          authorizationCode: "",
          idToken: "header.payload.signature",
          nonce: "nonce-value",
          provider: "google",
          redirectUri: "https://reader.example/api/v1/auth/google/callback",
        },
        "sid_001"
      )
    ).rejects.toThrow("session ended");
  });

  it("deleteMe: confirms an account without a password with a fresh sign-in", async () => {
    const { deleteMe } = await importAuth();
    mockDeleteMe.mockResolvedValueOnce({});

    await expect(
      deleteMe(
        "TENANT001",
        {
          idToken: "header.payload.signature",
          nonce: "nonce-value",
          provider: "apple",
        },
        "sid_001"
      )
    ).resolves.toBe("deleted");
    expect(mockDeleteMe).toHaveBeenCalledWith(
      {
        idToken: "header.payload.signature",
        nonce: "nonce-value",
        provider: IdentityProvider.APPLE,
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("deleteMe: confirms an account without a password with a passkey", async () => {
    const { deleteMe } = await importAuth();
    mockDeleteMe.mockResolvedValueOnce({});

    await expect(
      deleteMe(
        "TENANT001",
        { passkeyCredential: '{"id":"credential"}' },
        "sid_001"
      )
    ).resolves.toBe("deleted");
    expect(mockDeleteMe).toHaveBeenCalledWith(
      {
        passkeyCredentialJson: '{"id":"credential"}',
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("listMyPasskeys: maps the passkeys the API lists", async () => {
    const { listMyPasskeys } = await importAuth();
    mockListMyPasskeys.mockResolvedValueOnce({
      passkeys: [
        {
          backedUp: true,
          createdAt: "2026-10-01T00:00:00Z",
          id: "PSKY0001",
          lastUsedAt: "",
          name: "Laptop",
        },
      ],
    });

    await expect(listMyPasskeys("TENANT001")).resolves.toEqual([
      {
        createdAt: "2026-10-01T00:00:00Z",
        id: "PSKY0001",
        lastUsedAt: "",
        name: "Laptop",
      },
    ]);
    expect(mockListMyPasskeys).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("listMyPasskeys: answers null without a session", async () => {
    const { listMyPasskeys } = await importAuth();
    mockResolveAccessToken.mockResolvedValueOnce("");

    await expect(listMyPasskeys("TENANT001")).resolves.toBeNull();
    expect(mockListMyPasskeys).not.toHaveBeenCalled();
  });

  it("beginMyPasskeyRegistration: answers the creation options", async () => {
    const { beginMyPasskeyRegistration } = await importAuth();
    mockBeginPasskeyRegistration.mockResolvedValueOnce({
      creationOptionsJson: '{"challenge":"abc"}',
    });

    await expect(
      beginMyPasskeyRegistration(
        "TENANT001",
        { password: "current-pass" },
        "sid_001"
      )
    ).resolves.toEqual({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
    expect(mockBeginPasskeyRegistration).toHaveBeenCalledWith(
      { password: "current-pass", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("beginMyPasskeyRegistration: sends a fresh sign-in as the confirmation", async () => {
    const { beginMyPasskeyRegistration } = await importAuth();
    mockBeginPasskeyRegistration.mockResolvedValueOnce({
      creationOptionsJson: '{"challenge":"abc"}',
    });

    await beginMyPasskeyRegistration(
      "TENANT001",
      {
        idToken: "id-token",
        nonce: "nonce",
        provider: "google",
      },
      "sid_001"
    );

    expect(mockBeginPasskeyRegistration).toHaveBeenCalledWith(
      {
        idToken: "id-token",
        nonce: "nonce",
        provider: IdentityProvider.GOOGLE,
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("beginMyPasskeyRegistration: hands a refusal back for the caller to word", async () => {
    const { beginMyPasskeyRegistration } = await importAuth();
    const error = new ConnectError("limit", Code.FailedPrecondition);
    mockBeginPasskeyRegistration.mockRejectedValueOnce(error);

    await expect(
      beginMyPasskeyRegistration(
        "TENANT001",
        { password: "current-pass" },
        "sid_001"
      )
    ).resolves.toEqual({
      error,
      ok: false,
    });
  });

  it("beginMyPasskeyRegistration: rethrows a rejected session for reauthentication", async () => {
    const { beginMyPasskeyRegistration } = await importAuth();
    mockBeginPasskeyRegistration.mockRejectedValueOnce(
      new ConnectError("session ended", Code.Unauthenticated)
    );

    await expect(
      beginMyPasskeyRegistration(
        "TENANT001",
        { password: "current-pass" },
        "sid_001"
      )
    ).rejects.toThrow("session ended");
  });

  it("finishMyPasskeyRegistration: stores the passkey unnamed", async () => {
    const { finishMyPasskeyRegistration } = await importAuth();
    mockFinishPasskeyRegistration.mockResolvedValueOnce({
      passkey: {
        createdAt: "2026-10-01T00:00:00Z",
        id: "PSKY0001",
        lastUsedAt: "",
        name: "",
      },
    });

    await expect(
      finishMyPasskeyRegistration("TENANT001", '{"id":"credential"}', "sid_001")
    ).resolves.toEqual({
      ok: true,
      passkey: {
        createdAt: "2026-10-01T00:00:00Z",
        id: "PSKY0001",
        lastUsedAt: "",
        name: "",
      },
    });
    expect(mockFinishPasskeyRegistration).toHaveBeenCalledWith(
      {
        credentialJson: '{"id":"credential"}',
        name: "",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("finishMyPasskeyRegistration: lets a failure it cannot explain through", async () => {
    const { finishMyPasskeyRegistration } = await importAuth();
    mockFinishPasskeyRegistration.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(
      finishMyPasskeyRegistration("TENANT001", '{"id":"credential"}', "sid_001")
    ).rejects.toMatchObject({ code: Code.Internal });
  });

  it("renameMyPasskey: names the passkey", async () => {
    const { renameMyPasskey } = await importAuth();
    mockRenamePasskey.mockResolvedValueOnce({ passkey: {} });

    await expect(
      renameMyPasskey("TENANT001", "PSKY0001", "Laptop", "sid_001")
    ).resolves.toEqual({ ok: true });
    expect(mockRenamePasskey).toHaveBeenCalledWith(
      { id: "PSKY0001", name: "Laptop", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("deleteMyPasskey: hands the last way in back for the caller to word", async () => {
    const { deleteMyPasskey } = await importAuth();
    const error = new ConnectError("last", Code.FailedPrecondition);
    mockDeletePasskey.mockRejectedValueOnce(error);

    await expect(
      deleteMyPasskey(
        "TENANT001",
        "PSKY0001",
        {
          passkeyCredential: '{"id":"credential"}',
        },
        "sid_001"
      )
    ).resolves.toEqual({
      error,
      ok: false,
    });
    expect(mockDeletePasskey).toHaveBeenCalledWith(
      {
        id: "PSKY0001",
        passkeyCredentialJson: '{"id":"credential"}',
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("unlinkMyIdentity: sends the provider a fresh sign-in confirms with apart from the one it unlinks", async () => {
    const { unlinkMyIdentity } = await importAuth();
    mockUnlinkIdentity.mockResolvedValueOnce({});

    await expect(
      unlinkMyIdentity(
        "TENANT001",
        "google",
        {
          idToken: "id-token",
          nonce: "nonce",
          provider: "apple",
        },
        "sid_001"
      )
    ).resolves.toEqual({ ok: true });
    expect(mockUnlinkIdentity).toHaveBeenCalledWith(
      {
        confirmationProvider: IdentityProvider.APPLE,
        idToken: "id-token",
        nonce: "nonce",
        provider: IdentityProvider.GOOGLE,
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it.each([
    [{ password: "current-pass" }, { password: "current-pass" }],
    [
      { passkeyCredential: '{"id":"credential"}' },
      { passkeyCredentialJson: '{"id":"credential"}' },
    ],
  ])(
    "unlinkMyIdentity: confirms with a password or a passkey (%o)",
    async (confirmation, fields) => {
      const { unlinkMyIdentity } = await importAuth();
      mockUnlinkIdentity.mockResolvedValueOnce({});

      await expect(
        unlinkMyIdentity("TENANT001", "google", confirmation, "sid_001")
      ).resolves.toEqual({ ok: true });
      expect(mockUnlinkIdentity).toHaveBeenCalledWith(
        {
          ...fields,
          provider: IdentityProvider.GOOGLE,
          tenant: { tenantId: "TENANT001" },
        },
        { headers: { Authorization: "Bearer sid_001" } }
      );
    }
  );

  it.each([
    ["the last way in", Code.FailedPrecondition],
    ["a provider that is not linked", Code.NotFound],
    ["a confirmation that does not verify", Code.InvalidArgument],
  ])(
    "unlinkMyIdentity: hands a refusal of %s back for the caller to word",
    async (_, code) => {
      const { unlinkMyIdentity } = await importAuth();
      const error = new ConnectError("refused", code);
      mockUnlinkIdentity.mockRejectedValueOnce(error);

      await expect(
        unlinkMyIdentity(
          "TENANT001",
          "google",
          { password: "current-pass" },
          "sid_001"
        )
      ).resolves.toEqual({ error, ok: false });
    }
  );

  it.each([
    ["an ended session", Code.Unauthenticated],
    ["an error it cannot classify", Code.Internal],
  ])("unlinkMyIdentity: rethrows %s", async (_, code) => {
    const { unlinkMyIdentity } = await importAuth();
    const error = new ConnectError("refused", code);
    mockUnlinkIdentity.mockRejectedValueOnce(error);

    await expect(
      unlinkMyIdentity(
        "TENANT001",
        "google",
        { password: "current-pass" },
        "sid_001"
      )
    ).rejects.toBe(error);
  });

  it("beginMyPasskeyConfirmation: answers the request options", async () => {
    const { beginMyPasskeyConfirmation } = await importAuth();
    mockBeginPasskeyConfirmation.mockResolvedValueOnce({
      requestOptionsJson: '{"challenge":"abc"}',
    });

    await expect(
      beginMyPasskeyConfirmation("TENANT001", "sid_001")
    ).resolves.toEqual({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
  });

  it("logoutPublic: does not call the API without an access token", async () => {
    const { logoutPublic } = await importAuth();
    await logoutPublic("   ", "TENANT001");

    expect(mockLogout).not.toHaveBeenCalled();
  });

  it("logoutPublic: settles when the API fails to revoke the session", async () => {
    const { logoutPublic } = await importAuth();
    mockLogout.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );

    await expect(logoutPublic("sid_001", "TENANT001")).resolves.toBeUndefined();
    expect(mockLogout).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("getPublicCurrentUser: answers null without a session, without calling the API", async () => {
    const { getPublicCurrentUser } = await importAuth();
    mockResolveAccessToken.mockResolvedValueOnce("");

    await expect(getPublicCurrentUser("TENANT001")).resolves.toBeNull();
    expect(mockGetMe).not.toHaveBeenCalled();
  });

  it("getPublicCurrentUser: answers null when the API refuses the read", async () => {
    const { getPublicCurrentUser } = await importAuth();
    mockGetMe.mockRejectedValueOnce(
      new ConnectError("forbidden", Code.PermissionDenied)
    );

    await expect(getPublicCurrentUser("TENANT001")).resolves.toBeNull();
  });

  it("getPublicCurrentUser: lets an RPC error it cannot classify through", async () => {
    const { getPublicCurrentUser } = await importAuth();
    mockGetMe.mockRejectedValueOnce(new ConnectError("boom", Code.Internal));

    await expect(getPublicCurrentUser("TENANT001")).rejects.toThrow("boom");
  });

  it("getPublicCurrentUser: answers the reader's name and public ID", async () => {
    const { getPublicCurrentUser } = await importAuth();
    mockGetMe.mockResolvedValueOnce({
      user: { name: "Alice", publicId: "U001" },
    });

    await expect(getPublicCurrentUser("TENANT001")).resolves.toEqual({
      name: "Alice",
      publicId: "U001",
    });
  });

  it("signupPublic: answers a taken request as accepted", async () => {
    const { signupPublic } = await importAuth();
    mockCreateUser.mockResolvedValueOnce({ accepted: true });

    await expect(
      signupPublic({
        agreedPageVersionIds: [],
        birthDate: "",
        email: "reader@example.com",
        name: "Reader",
        password: "pw",
        tenantId: "TENANT001",
      })
    ).resolves.toEqual({ ok: true });
  });

  it.each([
    ["EMAIL_DISPOSABLE_DOMAIN", "disposable_domain"],
    ["EMAIL_REFUSED", "refused"],
  ] as const)(
    "signupPublic: reports an address the tenant refuses (%s)",
    async (reason, emailRefusal) => {
      const { signupPublic } = await importAuth();
      mockCreateUser.mockRejectedValueOnce(
        new ConnectError("refused", Code.InvalidArgument, undefined, [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field: "email", reason }] },
          },
        ])
      );

      await expect(
        signupPublic({
          agreedPageVersionIds: [],
          birthDate: "",
          email: "reader@throwaway.example",
          name: "Reader",
          password: "pw",
          tenantId: "TENANT001",
        })
      ).resolves.toEqual({ emailRefusal, ok: false, refusal: "rejected" });
    }
  );

  it.each([
    ["PASSWORD_TOO_SHORT", "too_short"],
    ["PASSWORD_TOO_LONG", "too_long"],
    ["PASSWORD_TOO_COMMON", "too_common"],
  ] as const)(
    "signupPublic: reports a password the account may not be given (%s)",
    async (reason, passwordRefusal) => {
      const { signupPublic } = await importAuth();
      mockCreateUser.mockRejectedValueOnce(
        new ConnectError("refused", Code.InvalidArgument, undefined, [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field: "password", reason }] },
          },
        ])
      );

      await expect(
        signupPublic({
          agreedPageVersionIds: [],
          birthDate: "",
          email: "reader@example.com",
          name: "Reader",
          password: "pw",
          tenantId: "TENANT001",
        })
      ).resolves.toEqual({ passwordRefusal, ok: false, refusal: "rejected" });
    }
  );

  it("signupPublic: names no refusal for another invalid field", async () => {
    const { signupPublic } = await importAuth();
    mockCreateUser.mockRejectedValueOnce(
      new ConnectError("weak", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "password" }] },
        },
      ])
    );

    await expect(
      signupPublic({
        agreedPageVersionIds: [],
        birthDate: "",
        email: "reader@example.com",
        name: "Reader",
        password: "pw",
        tenantId: "TENANT001",
      })
    ).resolves.toEqual({
      emailRefusal: undefined,
      ok: false,
      refusal: "rejected",
    });
  });

  it.each([
    ["resource_exhausted", Code.ResourceExhausted, "rate-limited"],
    ["unavailable", Code.Unavailable, "unavailable"],
  ] as const)(
    "signupPublic: reports %s apart from a refused address",
    async (_name, code, refusal) => {
      const { signupPublic } = await importAuth();
      mockCreateUser.mockRejectedValueOnce(new ConnectError("held off", code));

      await expect(
        signupPublic({
          agreedPageVersionIds: [],
          birthDate: "",
          email: "reader@example.com",
          name: "Reader",
          password: "pw",
          tenantId: "TENANT001",
        })
      ).resolves.toEqual({ ok: false, refusal });
    }
  );

  it("signupPublic: lets a failure no copy describes reach the error boundary", async () => {
    const { signupPublic } = await importAuth();
    mockCreateUser.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(
      signupPublic({
        agreedPageVersionIds: [],
        birthDate: "",
        email: "reader@example.com",
        name: "Reader",
        password: "pw",
        tenantId: "TENANT001",
      })
    ).rejects.toThrow("boom");
  });

  it("signupPublic: reports a sign-up the tenant has closed", async () => {
    const { signupPublic } = await importAuth();
    mockCreateUser.mockRejectedValueOnce(
      new ConnectError("closed", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "SIGN_UP_CLOSED" },
        },
      ])
    );

    await expect(
      signupPublic({
        agreedPageVersionIds: [],
        birthDate: "",
        email: "reader@example.com",
        name: "Reader",
        password: "pw",
        tenantId: "TENANT001",
      })
    ).resolves.toEqual({ ok: false, signUpClosed: true });
  });

  describe.each([
    {
      call: async () => {
        const { requestPublicPasswordReset } = await importAuth();

        return requestPublicPasswordReset("reader@example.com", "TENANT001");
      },
      mock: mockRequestPasswordReset,
      name: "requestPublicPasswordReset",
      request: { email: "reader@example.com" },
      taken: { requested: true },
    },
    {
      call: async () => {
        const { requestPublicEmailVerification } = await importAuth();

        return requestPublicEmailVerification(
          "reader@example.com",
          "TENANT001"
        );
      },
      mock: mockRequestEmailVerification,
      name: "requestPublicEmailVerification",
      request: { email: "reader@example.com" },
      taken: { requested: true },
    },
    {
      call: async () => {
        const { confirmPublicPasswordReset } = await importAuth();

        return confirmPublicPasswordReset("token", "new-password", "TENANT001");
      },
      mock: mockConfirmPasswordReset,
      name: "confirmPublicPasswordReset",
      request: { newPassword: "new-password", token: "token" },
      taken: { confirmed: true },
    },
  ])("$name", ({ call, mock, request, taken }) => {
    it("sends the request from the reader's address and reports that the API took it", async () => {
      mock.mockResolvedValueOnce(taken);

      await expect(call()).resolves.toEqual({ ok: true });
      expect(mock).toHaveBeenCalledWith(
        { ...request, tenant: { tenantId: "TENANT001" } },
        { headers: { "X-Forwarded-For": "203.0.113.7" } }
      );
    });

    it("reports an answer that does not say the request was taken as rejected", async () => {
      mock.mockResolvedValueOnce({});

      await expect(call()).resolves.toEqual({
        ok: false,
        refusal: "rejected",
      });
    });

    it.each([
      ["resource_exhausted", Code.ResourceExhausted, "rate-limited"],
      ["unavailable", Code.Unavailable, "unavailable"],
      ["invalid_argument", Code.InvalidArgument, "rejected"],
      ["not_found", Code.NotFound, "rejected"],
      ["failed_precondition", Code.FailedPrecondition, "rejected"],
    ] as const)("reports %s as %s", async (_name, code, refusal) => {
      mock.mockRejectedValueOnce(new ConnectError("refused", code));

      await expect(call()).resolves.toEqual({ ok: false, refusal });
    });

    it("lets a failure no copy describes reach the error boundary", async () => {
      mock.mockRejectedValueOnce(new ConnectError("boom", Code.Internal));

      await expect(call()).rejects.toThrow("boom");
    });
  });

  it.each([
    ["PASSWORD_TOO_SHORT", "too_short"],
    ["PASSWORD_TOO_LONG", "too_long"],
    ["PASSWORD_TOO_COMMON", "too_common"],
  ] as const)(
    "confirmPublicPasswordReset: reports a new password the account may not be given (%s)",
    async (reason, passwordRefusal) => {
      const { confirmPublicPasswordReset } = await importAuth();
      mockConfirmPasswordReset.mockRejectedValueOnce(
        passwordLengthError("new_password", reason)
      );

      await expect(
        confirmPublicPasswordReset("token", "short", "TENANT001")
      ).resolves.toEqual({ passwordRefusal, ok: false, refusal: "rejected" });
    }
  );

  it("changePublicPassword: hands back the session that replaces the ended one", async () => {
    const { changePublicPassword } = await importAuth();
    mockChangePassword.mockResolvedValueOnce({
      accessToken: { expiresAt: "2026-12-13T00:00:00Z", token: "replacement" },
    });

    await expect(
      changePublicPassword("TENANT001", "current-pass", "new-pass", "sid_001")
    ).resolves.toEqual({
      ok: true,
      session: {
        accessToken: "replacement",
        expiresAt: Temporal.Instant.from("2026-12-13T00:00:00Z"),
      },
    });
    expect(mockChangePassword).toHaveBeenCalledWith(
      {
        currentPassword: "current-pass",
        newPassword: "new-pass",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("changePublicPassword: refuses without a session before calling the API", async () => {
    const { changePublicPassword } = await importAuth();

    await expect(
      changePublicPassword("TENANT001", "current-pass", "new-pass", "")
    ).resolves.toEqual({ ok: false });
    expect(mockChangePassword).not.toHaveBeenCalled();
  });

  it("changePublicPassword: reports an answer without the replacing session as a refusal", async () => {
    const { changePublicPassword } = await importAuth();
    mockChangePassword.mockResolvedValueOnce({});

    await expect(
      changePublicPassword("TENANT001", "current-pass", "new-pass", "sid_001")
    ).resolves.toEqual({ ok: false });
  });

  it.each([
    ["an ended session", Code.Unauthenticated],
    ["an error it cannot classify", Code.Internal],
  ])("changePublicPassword: rethrows %s", async (_, code) => {
    const { changePublicPassword } = await importAuth();
    const error = new ConnectError("refused", code);
    mockChangePassword.mockRejectedValueOnce(error);

    await expect(
      changePublicPassword("TENANT001", "current-pass", "new-pass", "sid_001")
    ).rejects.toBe(error);
  });

  it.each([
    ["PASSWORD_TOO_SHORT", "too_short"],
    ["PASSWORD_TOO_LONG", "too_long"],
    ["PASSWORD_TOO_COMMON", "too_common"],
  ] as const)(
    "changePublicPassword: reports a new password the account may not be given (%s)",
    async (reason, passwordRefusal) => {
      const { changePublicPassword } = await importAuth();
      mockChangePassword.mockRejectedValueOnce(
        passwordLengthError("new_password", reason)
      );

      await expect(
        changePublicPassword("TENANT001", "current-pass", "short", "sid_001")
      ).resolves.toEqual({ ok: false, passwordRefusal });
    }
  );

  it("changePublicPassword: reports a wrong current password", async () => {
    const { changePublicPassword } = await importAuth();
    mockChangePassword.mockRejectedValueOnce(
      passwordLengthError("current_password", "")
    );

    await expect(
      changePublicPassword("TENANT001", "wrong-pass", "new-pass", "sid_001")
    ).resolves.toEqual({ ok: false, wrongPassword: true });
  });

  it("requestPublicEmailChange: confirms an account without a password with a passkey", async () => {
    const { requestPublicEmailChange } = await importAuth();
    mockRequestEmailChange.mockResolvedValueOnce({ requested: true });

    await expect(
      requestPublicEmailChange(
        "TENANT001",
        "reader@example.com",
        "moved@example.com",
        { passkeyCredential: '{"id":"credential"}' },
        "sid_001"
      )
    ).resolves.toEqual({ ok: true });
    expect(mockRequestEmailChange).toHaveBeenCalledWith(
      {
        currentEmail: "reader@example.com",
        newEmail: "moved@example.com",
        passkeyCredentialJson: '{"id":"credential"}',
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("requestPublicEmailChange: reports a new address the tenant refuses", async () => {
    const { requestPublicEmailChange } = await importAuth();
    mockRequestEmailChange.mockRejectedValueOnce(
      new ConnectError("refused", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: {
            fieldViolations: [
              { field: "new_email", reason: "EMAIL_DISPOSABLE_DOMAIN" },
            ],
          },
        },
      ])
    );

    await expect(
      requestPublicEmailChange(
        "TENANT001",
        "old@example.com",
        "new@throwaway.example",
        { password: "pw" },
        "sid_001"
      )
    ).resolves.toEqual({ emailRefusal: "disposable_domain", ok: false });
  });

  it("requestPublicEmailChange: reports a wrong current password", async () => {
    const { requestPublicEmailChange } = await importAuth();
    mockRequestEmailChange.mockRejectedValueOnce(
      passwordLengthError("current_password", "")
    );

    await expect(
      requestPublicEmailChange(
        "TENANT001",
        "old@example.com",
        "new@example.com",
        { password: "wrong-pass" },
        "sid_001"
      )
    ).resolves.toEqual({ ok: false, wrongPassword: true });
  });

  it("requestPublicEmailChange: fails without a session", async () => {
    const { requestPublicEmailChange } = await importAuth();

    await expect(
      requestPublicEmailChange(
        "TENANT001",
        "old@example.com",
        "new@example.com",
        { password: "pw" },
        ""
      )
    ).resolves.toEqual({ ok: false });
  });

  it("requestPublicEmailChange: confirms an account without a password with a fresh sign-in", async () => {
    const { requestPublicEmailChange } = await importAuth();
    mockRequestEmailChange.mockResolvedValueOnce({ requested: true });

    await expect(
      requestPublicEmailChange(
        "TENANT001",
        "old@example.com",
        "new@example.com",
        {
          idToken: "header.payload.signature",
          nonce: "nonce-value",
          provider: "google",
        },
        "sid_001"
      )
    ).resolves.toEqual({ ok: true });
    expect(mockRequestEmailChange).toHaveBeenCalledWith(
      {
        currentEmail: "old@example.com",
        idToken: "header.payload.signature",
        newEmail: "new@example.com",
        nonce: "nonce-value",
        provider: IdentityProvider.GOOGLE,
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("isSessionRejected: answers true when the API turns the session away", async () => {
    const { isSessionRejected } = await importAuth();
    mockGetMe.mockRejectedValueOnce(
      new ConnectError("invalid token", Code.Unauthenticated)
    );

    await expect(isSessionRejected("TENANT001")).resolves.toBe(true);
    expect(mockGetMe).toHaveBeenCalledOnce();
  });

  it("isSessionRejected: answers false when the API still answers for the session", async () => {
    const { isSessionRejected } = await importAuth();
    mockGetMe.mockResolvedValueOnce({
      user: { iconImageVariants: [], name: "Reader" },
    });

    await expect(isSessionRejected("TENANT001")).resolves.toBe(false);
  });

  it("isSessionRejected: answers false without asking when the browser holds no session", async () => {
    const { isSessionRejected } = await importAuth();
    mockResolveAccessToken.mockResolvedValueOnce("");

    await expect(isSessionRejected("TENANT001")).resolves.toBe(false);
    expect(mockGetMe).not.toHaveBeenCalled();
  });

  it("getMe: passes a rejected session on to the caller without retrying", async () => {
    const { getMe } = await importAuth();
    mockGetMe.mockRejectedValueOnce(
      new ConnectError("invalid credentials", Code.Unauthenticated)
    );

    await expect(getMe("TENANT001")).rejects.toMatchObject({
      code: Code.Unauthenticated,
    });
    expect(mockGetMe).toHaveBeenCalledOnce();
  });

  it("getMe: answers null when the API refuses the retry as well", async () => {
    const { getMe } = await importAuth();
    mockGetMe
      .mockRejectedValueOnce(
        new ConnectError("forbidden", Code.PermissionDenied)
      )
      .mockRejectedValueOnce(
        new ConnectError("forbidden", Code.PermissionDenied)
      );

    await expect(getMe("TENANT001")).resolves.toBeNull();
    expect(mockGetMe).toHaveBeenCalledTimes(2);
  });

  it("getMe: retries once when a new session is not visible to the read yet", async () => {
    const { getMe } = await importAuth();
    mockGetMe
      .mockRejectedValueOnce(new ConnectError("not found", Code.NotFound))
      .mockResolvedValueOnce({
        user: {
          birthDate: "1990-04-02",
          email: "alice@example.com",
          iconImageVariants: [],
          name: "Alice",
          publicId: "U001",
          role: "reader",
        },
      });

    await expect(getMe("TENANT001")).resolves.toEqual({
      birthDate: "1990-04-02",
      email: "alice@example.com",
      icon: null,
      iconPresetId: null,
      name: "Alice",
      publicId: "U001",
      role: "reader",
    });
    expect(mockGetMe).toHaveBeenCalledTimes(2);
  });

  it("getMe: passes an RPC error it cannot classify on without retrying", async () => {
    const { getMe } = await importAuth();
    const thrown = new ConnectError("boom", Code.Internal);
    mockGetMe.mockRejectedValueOnce(thrown);

    await expect(getMe("TENANT001")).rejects.toBe(thrown);
    expect(mockGetMe).toHaveBeenCalledOnce();
  });

  it("getMe: carries the icon the account shows", async () => {
    const { getMe } = await importAuth();
    mockGetMe.mockResolvedValueOnce({ user: ICON_USER });

    await expect(getMe("TENANT001")).resolves.toMatchObject({
      icon: { height: 512, url: ICON_URL, width: 512 },
    });
  });

  it("getMyAccount: reads the account under the tag the account Actions refresh", async () => {
    const { getMyAccount } = await importAuth();
    mockGetMe.mockResolvedValueOnce({ user: ICON_USER });

    await expect(getMyAccount("TENANT001")).resolves.toMatchObject({
      icon: { url: ICON_URL },
      name: "Alice",
    });
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:account");
    // The mobile app changes the name and the icon without this storefront,
    // so a browser asks again once its copy is a minute old.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
  });

  it("getMyAccount: answers null without asking when the browser holds no session", async () => {
    const { getMyAccount } = await importAuth();
    mockResolveAccessToken.mockResolvedValueOnce("");

    await expect(getMyAccount("TENANT001")).resolves.toBeNull();
    expect(mockGetMe).not.toHaveBeenCalled();
  });

  it("getMyAccount: answers null for a session the API turns away, kept out of the cache", async () => {
    const { getMyAccount } = await importAuth();
    mockGetMe.mockRejectedValueOnce(
      new ConnectError("expired", Code.Unauthenticated)
    );

    await expect(getMyAccount("TENANT001")).resolves.toBeNull();
    expect(mockCacheLife).toHaveBeenCalledWith(DROPPED_ENTRY);
  });

  it("getMyAccount: throws outside the cached read for an unclassified failure", async () => {
    const { getMyAccount } = await importAuth();
    mockGetMe.mockRejectedValueOnce(new ConnectError("boom", Code.Internal));

    await expect(getMyAccount("TENANT001")).rejects.toThrow(
      "The account could not be read."
    );
    expect(mockCacheLife).toHaveBeenCalledWith(DROPPED_ENTRY);
  });

  it("uploadMyIcon: sends the image and answers the account with its new icon", async () => {
    const { uploadMyIcon } = await importAuth();
    mockUploadMyIcon.mockResolvedValueOnce({ user: ICON_USER });
    const data = new Uint8Array([1, 2, 3]);

    await expect(
      uploadMyIcon("TENANT001", { contentType: "image/png", data }, "sid_001")
    ).resolves.toMatchObject({
      me: { icon: { url: ICON_URL } },
      ok: true,
    });
    expect(mockUploadMyIcon).toHaveBeenCalledWith(
      {
        iconContentType: "image/png",
        iconData: data,
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it.each([
    ["icon_data", "", "image"],
    ["icon_crop", "", "image"],
    ["icon_data", "IMAGE_ANIMATED", "animated-image"],
  ] as const)(
    "uploadMyIcon: names an image the API refuses (%s %s)",
    async (field, reason, refusal) => {
      const { uploadMyIcon } = await importAuth();
      mockUploadMyIcon.mockRejectedValueOnce(
        new ConnectError("refused", Code.InvalidArgument, undefined, [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field, reason }] },
          },
        ])
      );

      await expect(
        uploadMyIcon("TENANT001", ICON_UPLOAD, "sid_001")
      ).resolves.toEqual({ ok: false, refusal });
    }
  );

  it("uploadMyIcon: names an install with no object store", async () => {
    const { uploadMyIcon } = await importAuth();
    mockUploadMyIcon.mockRejectedValueOnce(
      new ConnectError("storage", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "STORAGE_NOT_CONFIGURED" },
        },
      ])
    );

    await expect(
      uploadMyIcon("TENANT001", ICON_UPLOAD, "sid_001")
    ).resolves.toEqual({ ok: false, refusal: "storage-not-configured" });
  });

  it("uploadMyIcon: hands any other refusal back by its disposition", async () => {
    const { uploadMyIcon } = await importAuth();
    mockUploadMyIcon.mockRejectedValueOnce(
      new ConnectError("slow down", Code.ResourceExhausted)
    );

    await expect(
      uploadMyIcon("TENANT001", ICON_UPLOAD, "sid_001")
    ).resolves.toEqual({ ok: false, refusal: "rate-limited" });
  });

  it("uploadMyIcon: lets an unclassified failure reach the error boundary", async () => {
    const { uploadMyIcon } = await importAuth();
    const thrown = new ConnectError("boom", Code.Internal);
    mockUploadMyIcon.mockRejectedValueOnce(thrown);

    await expect(
      uploadMyIcon("TENANT001", ICON_UPLOAD, "sid_001")
    ).rejects.toBe(thrown);
  });

  it("uploadMyIcon: names a change the tenant's icon policy no longer allows", async () => {
    const { uploadMyIcon } = await importAuth();
    mockUploadMyIcon.mockRejectedValueOnce(
      new ConnectError("not allowed", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "READER_ICON_NOT_ALLOWED" },
        },
      ])
    );

    await expect(
      uploadMyIcon("TENANT001", ICON_UPLOAD, "sid_001")
    ).resolves.toEqual({ ok: false, refusal: "not-allowed" });
  });

  it("selectMyIcon: sends the preset and answers the account showing it", async () => {
    const { selectMyIcon } = await importAuth();
    mockSelectMyIcon.mockResolvedValueOnce({
      user: { ...ICON_USER, iconPresetId: "PRESET_001" },
    });

    await expect(
      selectMyIcon("TENANT001", "PRESET_001", "sid_001")
    ).resolves.toMatchObject({
      me: { icon: { url: ICON_URL }, iconPresetId: "PRESET_001" },
      ok: true,
    });
    expect(mockSelectMyIcon).toHaveBeenCalledWith(
      { presetId: "PRESET_001", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it("selectMyIcon: hands a preset that is gone back by its disposition", async () => {
    const { selectMyIcon } = await importAuth();
    mockSelectMyIcon.mockRejectedValueOnce(
      new ConnectError("gone", Code.NotFound)
    );

    await expect(
      selectMyIcon("TENANT001", "PRESET_001", "sid_001")
    ).resolves.toEqual({
      ok: false,
      refusal: "not-found",
    });
  });

  it("deleteMyIcon: answers the account with no icon", async () => {
    const { deleteMyIcon } = await importAuth();
    mockDeleteMyIcon.mockResolvedValueOnce({
      user: { ...ICON_USER, iconImageVariants: [] },
    });

    await expect(deleteMyIcon("TENANT001", "sid_001")).resolves.toMatchObject({
      me: { icon: null },
      ok: true,
    });
    expect(mockDeleteMyIcon).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer sid_001" } }
    );
  });

  it.each([
    ["an ended session", new ConnectError("expired", Code.Unauthenticated)],
    [
      "an agreement the reader owes",
      new ConnectError("agree first", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "LEGAL_PAGE_AGREEMENT_REQUIRED" },
        },
      ]),
    ],
  ])("the icon changes throw %s", async (_name, thrown) => {
    const { deleteMyIcon, selectMyIcon, uploadMyIcon } = await importAuth();
    mockUploadMyIcon.mockRejectedValueOnce(thrown);
    mockSelectMyIcon.mockRejectedValueOnce(thrown);
    mockDeleteMyIcon.mockRejectedValueOnce(thrown);

    await expect(
      uploadMyIcon("TENANT001", ICON_UPLOAD, "sid_001")
    ).rejects.toBe(thrown);
    await expect(
      selectMyIcon("TENANT001", "PRESET_001", "sid_001")
    ).rejects.toBe(thrown);
    await expect(deleteMyIcon("TENANT001", "sid_001")).rejects.toBe(thrown);
  });

  it("updateMe: answers null when the API refuses the change", async () => {
    const { updateMe } = await importAuth();
    mockUpdateMe.mockRejectedValueOnce(
      new ConnectError("name too long", Code.InvalidArgument)
    );

    await expect(
      updateMe("TENANT001", { birthDate: "", name: "NewName" }, "sid_001")
    ).resolves.toBeNull();
  });

  it("deleteMe: rethrows a rejected session so the reader is asked to sign in again", async () => {
    const { deleteMe } = await importAuth();
    mockDeleteMe.mockRejectedValueOnce(
      new ConnectError("invalid credentials", Code.Unauthenticated)
    );

    await expect(
      deleteMe("TENANT001", { password: "pw" }, "sid_001")
    ).rejects.toMatchObject({
      code: Code.Unauthenticated,
    });
  });

  it("deleteMe: names the refusal of the tenant's last tenant admin", async () => {
    const { deleteMe } = await importAuth();
    mockDeleteMe.mockRejectedValueOnce(
      new ConnectError(
        "last tenant admin",
        Code.FailedPrecondition,
        undefined,
        [
          {
            desc: ErrorInfoSchema,
            value: { domain: "publira", reason: "LAST_TENANT_ADMIN" },
          },
        ]
      )
    );

    await expect(
      deleteMe("TENANT001", { password: "pw" }, "sid_001")
    ).resolves.toBe("last_tenant_admin");
  });

  it("deleteMe: reports a wrong password", async () => {
    const { deleteMe } = await importAuth();
    mockDeleteMe.mockRejectedValueOnce(passwordLengthError("password", ""));

    await expect(
      deleteMe("TENANT001", { password: "wrong-pass" }, "sid_001")
    ).resolves.toBe("wrong_password");
  });

  it("deleteMe: reports any other refusal without a reason", async () => {
    const { deleteMe } = await importAuth();
    mockDeleteMe.mockRejectedValueOnce(
      new ConnectError("invalid password", Code.InvalidArgument)
    );

    await expect(
      deleteMe("TENANT001", { password: "pw" }, "sid_001")
    ).resolves.toBe("failed");
  });

  it("deleteMe: lets a failure it cannot classify through", async () => {
    const { deleteMe } = await importAuth();
    mockDeleteMe.mockRejectedValueOnce(new Error("network"));

    await expect(
      deleteMe("TENANT001", { password: "pw" }, "sid_001")
    ).rejects.toThrow("network");
  });

  it("getNotificationSettings: answers null without a session", async () => {
    const { getNotificationSettings } = await importAuth();
    mockResolveAccessToken.mockResolvedValueOnce("");

    await expect(getNotificationSettings("TENANT001")).resolves.toBeNull();
  });

  it("getNotificationSettings: reads every cell of the grid", async () => {
    const { getNotificationSettings } = await importAuth();
    mockResolveAccessToken.mockResolvedValueOnce("session_abc");
    mockGetNotificationSettings.mockResolvedValueOnce({
      emailNotificationsEnabled: true,
      preferences: {
        ...NOTIFICATION_CELLS_UNSAVED,
        commentsEmailEnabled: false,
        commentsInboxEnabled: false,
        followedCreatorsWebPushEnabled: false,
      },
    });

    await expect(getNotificationSettings("TENANT001")).resolves.toEqual({
      ...NOTIFICATION_CELLS_UNSAVED,
      commentsEmailEnabled: false,
      commentsInboxEnabled: false,
      followedCreatorsWebPushEnabled: false,
    });
  });

  it("getNotificationSettings: reads the unsaved grid, announcement push cells off, when the response carries none", async () => {
    const { getNotificationSettings } = await importAuth();
    mockResolveAccessToken.mockResolvedValueOnce("session_abc");
    mockGetNotificationSettings.mockResolvedValueOnce({
      emailNotificationsEnabled: true,
    });

    await expect(getNotificationSettings("TENANT001")).resolves.toEqual(
      NOTIFICATION_CELLS_UNSAVED
    );
  });

  it("updateNotificationSettings: sends every cell, so none keeps a value the reader did not see", async () => {
    const { updateNotificationSettings } = await importAuth();

    const preferences = {
      ...NOTIFICATION_CELLS_UNSAVED,
      announcementsEmailEnabled: false,
      announcementsInboxEnabled: false,
      announcementsWebPushEnabled: true,
    };

    mockUpdateNotificationSettings.mockResolvedValueOnce({
      emailNotificationsEnabled: true,
      preferences,
    });

    await expect(
      updateNotificationSettings("TENANT001", preferences, "session_abc")
    ).resolves.toEqual(preferences);
    expect(mockUpdateNotificationSettings).toHaveBeenCalledWith(
      {
        ...preferences,
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session_abc" } }
    );
  });

  it("verifyPublicEmail: returns the API's answer", async () => {
    const { verifyPublicEmail } = await importAuth();
    mockVerifyUserEmail.mockResolvedValueOnce({ verified: true });

    await expect(verifyPublicEmail("token_abc", "TENANT001")).resolves.toBe(
      true
    );
    expect(mockVerifyUserEmail).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" }, token: "token_abc" },
      { headers: { "X-Forwarded-For": "203.0.113.7" } }
    );
  });

  it("verifyPublicEmail: answers false when the API refuses the token", async () => {
    const { verifyPublicEmail } = await importAuth();
    mockVerifyUserEmail.mockRejectedValueOnce(
      new ConnectError("expired", Code.InvalidArgument)
    );

    await expect(verifyPublicEmail("token_abc", "TENANT001")).resolves.toBe(
      false
    );
  });

  it("verifyPublicEmail: lets a failure no screen copy describes reach the error boundary", async () => {
    const { verifyPublicEmail } = await importAuth();
    const failure = new ConnectError("boom", Code.Internal);
    mockVerifyUserEmail.mockRejectedValueOnce(failure);

    await expect(verifyPublicEmail("token_abc", "TENANT001")).rejects.toBe(
      failure
    );
  });

  it("verifyPublicEmail: lets an unreachable API reach the error boundary instead of refusing the link", async () => {
    const { verifyPublicEmail } = await importAuth();
    const failure = new ConnectError("down", Code.Unavailable);
    mockVerifyUserEmail.mockRejectedValueOnce(failure);

    await expect(verifyPublicEmail("token_abc", "TENANT001")).rejects.toBe(
      failure
    );
  });

  it("confirmPublicEmailChange: returns the API's answer", async () => {
    const { confirmPublicEmailChange } = await importAuth();
    mockConfirmEmailChange.mockResolvedValueOnce({
      changed: false,
      confirmed: true,
      pendingConfirmationFor: "new_email",
    });

    await expect(
      confirmPublicEmailChange("token_abc", "TENANT001")
    ).resolves.toEqual({
      changed: false,
      confirmed: true,
      pendingConfirmationFor: "new_email",
    });
    expect(mockConfirmEmailChange).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" }, token: "token_abc" },
      { headers: { "X-Forwarded-For": "203.0.113.7" } }
    );
  });

  it("confirmPublicEmailChange: answers null when the API refuses the token", async () => {
    const { confirmPublicEmailChange } = await importAuth();
    mockConfirmEmailChange.mockRejectedValueOnce(
      new ConnectError("expired", Code.InvalidArgument)
    );

    await expect(
      confirmPublicEmailChange("token_abc", "TENANT001")
    ).resolves.toBeNull();
  });

  it("confirmPublicEmailChange: lets a failure the reader cannot act on reach the error boundary", async () => {
    const { confirmPublicEmailChange } = await importAuth();
    const failure = new ConnectError("down", Code.Unavailable);
    mockConfirmEmailChange.mockRejectedValueOnce(failure);

    await expect(
      confirmPublicEmailChange("token_abc", "TENANT001")
    ).rejects.toBe(failure);
  });
});
