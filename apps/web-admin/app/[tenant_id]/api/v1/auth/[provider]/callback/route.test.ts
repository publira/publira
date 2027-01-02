import {
  IdentityProvider,
  MfaChallengeKind,
  MfaMethod,
} from "@publira/api-client/admin/auth";
import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  MFA_CHALLENGE_COOKIE_NAME,
  readMfaChallenge,
} from "#lib/mfa-challenge";
import { PENDING_LINK_COOKIE_NAME, writePendingLink } from "#lib/pending-link";
import {
  SIGN_IN_REQUEST_COOKIE_NAME,
  startProviderSignIn,
} from "#lib/provider-sign-in";
import type { SignInPurpose } from "#lib/provider-sign-in";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";

import { POST } from "./route";

const {
  cookieJar,
  mockAcceptInvitation,
  mockLinkIdentity,
  mockListSignInProviders,
  mockLoginWithIdToken,
  mockReauthenticate,
  mockWriteStepUpCookie,
} = vi.hoisted(() => ({
  cookieJar: new Map<string, string>(),
  mockAcceptInvitation: vi.fn(),
  mockLinkIdentity: vi.fn(),
  mockListSignInProviders: vi.fn(),
  mockLoginWithIdToken: vi.fn(),
  mockReauthenticate: vi.fn(),
  mockWriteStepUpCookie: vi.fn(),
}));

const CLIENT_ADDRESS_OPTIONS = {
  headers: { "X-Forwarded-For": "203.0.113.7" },
};

vi.mock("next/headers", () => ({
  cookies: () => ({
    delete: ({ name }: { name: string }) => {
      cookieJar.delete(name);
    },
    get: (name: string) => {
      const value = cookieJar.get(name);

      return value === undefined ? undefined : { name, value };
    },
    set: ({ name, value }: { name: string; value: string }) => {
      cookieJar.set(name, value);
    },
  }),
  headers: () => new Headers({ host: "admin.example.com" }),
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  updateTag: () => {
    throw new Error("updateTag() is rejected in a Route Handler");
  },
}));

vi.mock("#lib/api-client", () => ({
  apiClient: {
    auth: {
      acceptTenantAdminInvitation: mockAcceptInvitation,
      linkIdentity: mockLinkIdentity,
      listSignInProviders: mockListSignInProviders,
      loginWithIdToken: mockLoginWithIdToken,
      reauthenticate: mockReauthenticate,
    },
  },
  withClientAddressHeaders: () => Promise.resolve(CLIENT_ADDRESS_OPTIONS),
  withSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("#lib/auth-session", () => ({
  buildRejectedSessionLoginPath: (returnTo: string) =>
    Promise.resolve(
      `/login?reason=session_revoked&next=${encodeURIComponent(returnTo)}`
    ),
}));

vi.mock("#lib/session", () => ({
  getAccessToken: () => Promise.resolve(""),
}));

vi.mock("#lib/step-up", () => ({
  writeStepUpCookie: mockWriteStepUpCookie,
}));

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";
const ACCESS_TOKEN = "session-token";

const SESSION_OPTIONS = {
  headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
};

const refused = (code: Code, reason: string) =>
  new ConnectError("refused", code, undefined, [
    { desc: ErrorInfoSchema, value: { reason, domain: "publira" } },
  ]);

const violated = (field: string) =>
  new ConnectError("refused", Code.InvalidArgument, undefined, [
    { desc: BadRequestSchema, value: { fieldViolations: [{ field }] } },
  ]);

/** Start a sign-in as the console does, and answer what the provider echoes. */
const start = async (
  provider: ConsoleSignInProvider,
  purpose: SignInPurpose
) => {
  const url = new URL(
    (await startProviderSignIn(TENANT_ID, provider, purpose)) ?? ""
  );

  return {
    nonce: url.searchParams.get("nonce") ?? "",
    state: url.searchParams.get("state") ?? "",
  };
};

/** The path the callback sends the operator to for a provider's `answer`. */
const answerWith = async (
  provider: string,
  answer: Record<string, string>
): Promise<string | null> => {
  const response = await POST(
    new Request(`https://admin.example.com/api/v1/auth/${provider}/callback`, {
      body: new URLSearchParams(answer),
      method: "POST",
    }),
    { params: Promise.resolve({ provider, tenant_id: TENANT_ID }) }
  );

  return response.headers.get("Location");
};

beforeEach(() => {
  vi.resetAllMocks();
  cookieJar.clear();
  vi.stubEnv("PUBLIRA_AUTH_SECRET", "a".repeat(64));
  mockListSignInProviders.mockResolvedValue({
    providers: [
      {
        clientId: "1-a.apps.googleusercontent.com",
        directoryId: "",
        provider: IdentityProvider.GOOGLE,
      },
      {
        clientId: "11111111-2222-3333-4444-555555555555",
        directoryId: "66666666-7777-8888-9999-000000000000",
        provider: IdentityProvider.MICROSOFT,
      },
    ],
  });
});

describe("the sign-in callback", () => {
  it("answers 404 for a provider the console does not know", async () => {
    const response = await POST(
      new Request("https://admin.example.com/api/v1/auth/apple/callback", {
        body: new URLSearchParams({ state: "s" }),
        method: "POST",
      }),
      { params: Promise.resolve({ provider: "apple", tenant_id: TENANT_ID }) }
    );

    expect(response.status).toBe(404);
  });

  it("refuses an answer this browser did not ask for", async () => {
    await start("google", { intent: "login", nextPath: "/series" });

    await expect(
      answerWith("google", { id_token: "token", state: "forged" })
    ).resolves.toBe("/login?notice=failed&provider=google");
    expect(mockLoginWithIdToken).not.toHaveBeenCalled();
  });

  it("leaves a later sign-in under way when an earlier one's answer arrives", async () => {
    mockLoginWithIdToken.mockResolvedValueOnce({
      accessToken: { expiresAt: "2099-01-01T00:00:00Z", token: "new-session" },
    });
    const login = { intent: "login", nextPath: "/series" } as const;
    const earlier = await start("google", login);
    const later = await start("google", login);

    await expect(
      answerWith("google", { id_token: "token", state: earlier.state })
    ).resolves.toBe("/login?notice=failed&provider=google");
    await expect(
      answerWith("google", { id_token: "token", state: later.state })
    ).resolves.toBe("/series");
    expect(cookieJar.has(SIGN_IN_REQUEST_COOKIE_NAME)).toBe(false);
  });

  it("refuses an answer from another provider than the one asked", async () => {
    const { state } = await start("google", {
      intent: "login",
      nextPath: "/",
    });

    await expect(
      answerWith("microsoft", { state, id_token: "token" })
    ).resolves.toBe("/login?notice=failed&provider=microsoft");
    expect(mockLoginWithIdToken).not.toHaveBeenCalled();
  });
});

describe("signing in", () => {
  const login = { intent: "login", nextPath: "/series" } as const;

  it("starts the session and goes on to the page asked for", async () => {
    mockLoginWithIdToken.mockResolvedValueOnce({
      accessToken: { expiresAt: "2099-01-01T00:00:00Z", token: "new-session" },
    });
    const { nonce, state } = await start("google", login);

    await expect(
      answerWith("google", { state, id_token: "google-token" })
    ).resolves.toBe("/series");
    expect(mockLoginWithIdToken).toHaveBeenCalledWith(
      {
        acceptsMfaChallenge: true,
        identity: {
          nonce,
          idToken: "google-token",
          provider: IdentityProvider.GOOGLE,
        },
        tenant: { tenantId: TENANT_ID },
      },
      CLIENT_ADDRESS_OPTIONS
    );
    expect(cookieJar.size).toBe(1);
  });

  it.each([
    ["verify", MfaChallengeKind.VERIFY],
    ["enroll", MfaChallengeKind.ENROLL],
  ])(
    "holds an account owing a second factor at the %s step, remembering the page asked for",
    async (kind, rpcKind) => {
      mockLoginWithIdToken.mockResolvedValueOnce({
        mfaChallenge: {
          expiresAt: "2099-01-01T00:05:00Z",
          kind: rpcKind,
          methods: [MfaMethod.PASSKEY],
          token: "challenge",
        },
      });
      const { state } = await start("google", login);

      await expect(
        answerWith("google", { state, id_token: "google-token" })
      ).resolves.toBe("/mfa");
      await expect(readMfaChallenge()).resolves.toEqual({
        kind,
        challengeToken: "challenge",
        expiresAt: "2099-01-01T00:05:00Z",
        methods: ["passkey"],
        nextPath: "/series",
        tenantId: TENANT_ID,
      });
      expect([...cookieJar.keys()]).toEqual([MFA_CHALLENGE_COOKIE_NAME]);
    }
  );

  it("fails a sign-in whose challenge the console has no screen for", async () => {
    mockLoginWithIdToken.mockResolvedValueOnce({
      mfaChallenge: {
        expiresAt: "2099-01-01T00:05:00Z",
        kind: MfaChallengeKind.UNSPECIFIED,
        methods: [MfaMethod.PASSKEY],
        token: "challenge",
      },
    });
    const { state } = await start("google", login);

    await expect(
      answerWith("google", { state, id_token: "google-token" })
    ).resolves.toBe("/login?next=%2Fseries&notice=failed&provider=google");
    expect(cookieJar.size).toBe(0);
  });

  it.each([
    [
      "not_linked",
      refused(Code.FailedPrecondition, RPC_ERROR_REASON.identityNotLinked),
    ],
    ["unavailable", new ConnectError("no client", Code.FailedPrecondition)],
    ["failed", new ConnectError("bad token", Code.Unauthenticated)],
    ["rate_limited", new ConnectError("slow down", Code.ResourceExhausted)],
  ])("says %s on the sign-in screen", async (notice, error) => {
    mockLoginWithIdToken.mockRejectedValueOnce(error);
    const { state } = await start("google", login);

    await expect(
      answerWith("google", { state, id_token: "google-token" })
    ).resolves.toBe(`/login?next=%2Fseries&notice=${notice}&provider=google`);
    expect(cookieJar.size).toBe(0);
  });

  it("says nothing to an operator who stopped at the provider", async () => {
    const { state } = await start("google", login);

    await expect(
      answerWith("google", { state, error: "access_denied" })
    ).resolves.toBe("/login?next=%2Fseries");
  });

  it("says a provider's own refusal failed, and logs its code", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    const { state } = await start("microsoft", login);

    await expect(
      answerWith("microsoft", { state, error: "unsupported_response_type" })
    ).resolves.toBe("/login?next=%2Fseries&notice=failed&provider=microsoft");
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      "unsupported_response_type"
    );
  });
});

describe("accepting an invitation", () => {
  const accept = { intent: "accept_invite", token: "mailed-token" } as const;

  it("accepts it with the account and asks the member to sign in", async () => {
    mockAcceptInvitation.mockResolvedValueOnce({});
    const { nonce, state } = await start("microsoft", accept);

    await expect(
      answerWith("microsoft", { state, id_token: "ms-token" })
    ).resolves.toBe("/login?notice=accepted&provider=microsoft");
    expect(mockAcceptInvitation).toHaveBeenCalledWith(
      {
        identity: {
          nonce,
          idToken: "ms-token",
          provider: IdentityProvider.MICROSOFT,
        },
        tenant: { tenantId: TENANT_ID },
        token: "mailed-token",
      },
      CLIENT_ADDRESS_OPTIONS
    );
  });

  it.each([
    [
      "linked_elsewhere",
      refused(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.identityLinkedToAnotherAccount
      ),
    ],
    [
      "already_linked",
      refused(Code.FailedPrecondition, RPC_ERROR_REASON.providerAlreadyLinked),
    ],
    [
      "link_after_sign_in",
      refused(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.linkIdentityAfterSignIn
      ),
    ],
  ])("says %s on the invitation screen", async (notice, error) => {
    mockAcceptInvitation.mockRejectedValueOnce(error);
    const { state } = await start("google", accept);

    await expect(
      answerWith("google", { state, id_token: "google-token" })
    ).resolves.toBe(
      `/accept-invite?token=mailed-token&notice=${notice}&provider=google`
    );
  });

  it("returns an invitee who stopped at the provider to the invitation", async () => {
    const { state } = await start("google", accept);

    await expect(
      answerWith("google", { state, error: "access_denied" })
    ).resolves.toBe("/accept-invite?token=mailed-token");
  });
});

describe("linking an account", () => {
  const google = {
    idToken: "google-token",
    nonce: "google-nonce",
    provider: "google",
  } as const;

  it("keeps the account to link and links nothing yet", async () => {
    const { state } = await start("google", {
      accessToken: ACCESS_TOKEN,
      intent: "link",
    });

    await expect(
      answerWith("google", { state, id_token: "google-token" })
    ).resolves.toBe("/settings/account");
    expect(cookieJar.has(PENDING_LINK_COOKIE_NAME)).toBe(true);
    expect(mockLinkIdentity).not.toHaveBeenCalled();
  });

  it("says the link failed when the account's token is too large to keep", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();

    const { state } = await start("microsoft", {
      accessToken: ACCESS_TOKEN,
      intent: "link",
    });

    await expect(
      answerWith("microsoft", { state, id_token: "t".repeat(8000) })
    ).resolves.toBe("/settings/account?notice=failed&provider=microsoft");
    expect(cookieJar.has(PENDING_LINK_COOKIE_NAME)).toBe(false);
    expect(warn).toHaveBeenCalledOnce();
  });

  it("links the waiting account with a sign-in to a linked one as the proof", async () => {
    mockLinkIdentity.mockResolvedValueOnce({});
    await writePendingLink(google, ACCESS_TOKEN);

    const { nonce, state } = await start("microsoft", {
      accessToken: ACCESS_TOKEN,
      intent: "link_confirm",
    });

    await expect(
      answerWith("microsoft", { state, id_token: "ms-token" })
    ).resolves.toBe("/settings/account?notice=linked&provider=google");
    expect(mockLinkIdentity).toHaveBeenCalledWith(
      {
        linkedIdentity: {
          nonce,
          idToken: "ms-token",
          provider: IdentityProvider.MICROSOFT,
        },
        identity: { ...google, provider: IdentityProvider.GOOGLE },
        tenant: { tenantId: TENANT_ID },
      },
      SESSION_OPTIONS
    );
    expect(cookieJar.has(PENDING_LINK_COOKIE_NAME)).toBe(false);
  });

  it("links nothing another session asked for", async () => {
    await writePendingLink(google, "another-session");

    const { state } = await start("microsoft", {
      accessToken: ACCESS_TOKEN,
      intent: "link_confirm",
    });

    await expect(
      answerWith("microsoft", { state, id_token: "ms-token" })
    ).resolves.toBe("/settings/account?notice=link_expired&provider=microsoft");
    expect(mockLinkIdentity).not.toHaveBeenCalled();
  });

  it("lets the operator try again when the proof was not to a linked account", async () => {
    mockLinkIdentity.mockRejectedValueOnce(
      violated("linked_identity.id_token")
    );
    await writePendingLink(google, ACCESS_TOKEN);

    const { state } = await start("microsoft", {
      accessToken: ACCESS_TOKEN,
      intent: "link_confirm",
    });

    await expect(
      answerWith("microsoft", { state, id_token: "ms-token" })
    ).resolves.toBe("/settings/account?notice=unconfirmed&provider=google");
    expect(cookieJar.has(PENDING_LINK_COOKIE_NAME)).toBe(true);
  });

  it("sends an operator whose session ended meanwhile to sign in", async () => {
    mockLinkIdentity.mockRejectedValueOnce(
      new ConnectError("invalid token", Code.Unauthenticated)
    );
    await writePendingLink(google, ACCESS_TOKEN);

    const { state } = await start("microsoft", {
      accessToken: ACCESS_TOKEN,
      intent: "link_confirm",
    });

    await expect(
      answerWith("microsoft", { state, id_token: "ms-token" })
    ).resolves.toBe("/login?reason=session_revoked&next=%2Fsettings%2Faccount");
  });
});

describe("confirming the operator", () => {
  const reauthenticate = {
    accessToken: ACCESS_TOKEN,
    attempt: "attempt-1",
    intent: "reauthenticate",
  } as const;

  it("keeps the step-up token the sign-in earned and reports it", async () => {
    mockReauthenticate.mockResolvedValueOnce({
      stepUpToken: { expiresAt: "2099-01-01T00:00:00Z", token: "step-up" },
    });
    const { nonce, state } = await start("google", reauthenticate);

    await expect(
      answerWith("google", { state, id_token: "google-token" })
    ).resolves.toBe("/reauthenticated?attempt=attempt-1&outcome=confirmed");
    expect(mockReauthenticate).toHaveBeenCalledWith(
      {
        identity: {
          nonce,
          idToken: "google-token",
          provider: IdentityProvider.GOOGLE,
        },
        tenant: { tenantId: TENANT_ID },
      },
      SESSION_OPTIONS
    );
    expect(mockWriteStepUpCookie).toHaveBeenCalledWith(
      expect.objectContaining({ token: "step-up" })
    );
  });

  it.each([
    ["unconfirmed", violated("identity.id_token")],
    ["failed", new ConnectError("down", Code.Unavailable)],
  ])("reports %s for a refused sign-in", async (outcome, error) => {
    mockReauthenticate.mockRejectedValueOnce(error);
    const { state } = await start("google", reauthenticate);

    await expect(
      answerWith("google", { state, id_token: "google-token" })
    ).resolves.toBe(`/reauthenticated?attempt=attempt-1&outcome=${outcome}`);
    expect(mockWriteStepUpCookie).not.toHaveBeenCalled();
  });

  it("reports an operator who stopped at the provider", async () => {
    const { state } = await start("google", reauthenticate);

    await expect(
      answerWith("google", { state, error: "access_denied" })
    ).resolves.toBe("/reauthenticated?attempt=attempt-1&outcome=cancelled");
  });
});
