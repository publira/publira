import {
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { buildLoginPath } from "#lib/auth-shared";
import { PUBLIC_SESSION_COOKIE_NAME } from "#lib/auth-shared";
import { MFA_CHALLENGE_COOKIE_NAME } from "#lib/mfa-challenge";

const {
  cookieJar,
  mockBeginMyPasskeyRegistration,
  mockDeleteMe,
  mockDeleteMyPasskey,
  mockDisableMyMfa,
  mockGetTenantSignInClients,
  mockLinkMyIdentity,
  mockLoginWithIdToken,
  mockRequestPublicEmailChange,
  mockRequirePublicSession,
  mockSealPublicSessionCookie,
  mockUnlinkMyIdentity,
} = vi.hoisted(() => ({
  cookieJar: new Map<string, string>(),
  mockBeginMyPasskeyRegistration: vi.fn(),
  mockDeleteMe: vi.fn(),
  mockDeleteMyPasskey: vi.fn(),
  mockDisableMyMfa: vi.fn(),
  mockGetTenantSignInClients: vi.fn(),
  mockLinkMyIdentity: vi.fn(),
  mockLoginWithIdToken: vi.fn(),
  mockRequestPublicEmailChange: vi.fn(),
  mockRequirePublicSession: vi.fn(),
  mockSealPublicSessionCookie: vi.fn(),
  mockUnlinkMyIdentity: vi.fn(),
}));

const REDIRECT_PREFIX = "NEXT_REDIRECT:";

/** Whether `cookies().delete` was named the cookie rather than its options. */
const isCookieName = (options: string | { name: string }): options is string =>
  typeof options === "string";

vi.mock("next/headers", () => ({
  cookies: () => ({
    delete: (options: string | { name: string }) => {
      cookieJar.delete(isCookieName(options) ? options : options.name);
    },
    get: (name: string) => {
      const value = cookieJar.get(name);

      return value === undefined ? undefined : { name, value };
    },
    set: ({ name, value }: { name: string; value: string }) => {
      cookieJar.set(name, value);
    },
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: (location: string) => {
    throw new Error(`${REDIRECT_PREFIX}${location}`);
  },
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: vi.fn() }));

vi.mock("#lib/auth", () => ({
  beginMyPasskeyRegistration: mockBeginMyPasskeyRegistration,
  deleteMe: mockDeleteMe,
  deleteMyPasskey: mockDeleteMyPasskey,
  linkMyIdentity: mockLinkMyIdentity,
  loginWithIdToken: mockLoginWithIdToken,
  requestPublicEmailChange: mockRequestPublicEmailChange,
  unlinkMyIdentity: mockUnlinkMyIdentity,
}));

vi.mock("#lib/mfa", () => ({ disableMyMfa: mockDisableMyMfa }));

vi.mock("#lib/auth-session", () => ({
  buildRejectedSessionLoginPath: async (
    ...args: Parameters<typeof buildLoginPath>
  ) => {
    const { buildLoginPath } = await import("#lib/auth-shared");

    return buildLoginPath(args[0], args[1], args[2], { revoked: true });
  },
  requirePublicSession: mockRequirePublicSession,
}));

vi.mock("#lib/session-cookie", () => ({
  sealPublicSessionCookie: mockSealPublicSessionCookie,
}));

vi.mock("#lib/tenant", () => ({
  getTenantDefaultLocale: () => Promise.resolve("en"),
  getTenantPublicOrigin: () => Promise.resolve("https://reader.example"),
  getTenantSignInClients: mockGetTenantSignInClients,
}));

vi.mock("#lib/tenant-locale-path", () => ({
  tenantLocalePath: (_tenantId: string, locale: string, href: string) =>
    Promise.resolve(`/${locale}${href}`),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const startForm = (fields: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    intent: "login",
    locale: "en",
    provider: "google",
    returnTo: "/series",
    tenantId,
    ...fields,
  })) {
    data.set(name, value);
  }

  return data;
};

/** Where an Action sent the reader, read off the redirect it threw. */
const redirectedTo = async (action: Promise<void>): Promise<URL> => {
  try {
    await action;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(REDIRECT_PREFIX)) {
      return new URL(
        error.message.slice(REDIRECT_PREFIX.length),
        "https://reader.example"
      );
    }

    throw error;
  }

  throw new Error("the action did not redirect");
};

/** Start a sign-in and answer where the reader was sent. */
const startSignIn = async (fields: Record<string, string> = {}) => {
  const { startSocialSignInAction } =
    await import("#lib/social-sign-in-actions");

  return redirectedTo(startSocialSignInAction(startForm(fields)));
};

/** Ask for an email change from the security settings of an account without a password. */
const startEmailChange = async () => {
  const { confirmEmailChangeWithProviderAction } =
    await import("../../../../../[locale]/(site)/settings/security/_lib/actions");

  const data = new FormData();

  for (const [name, value] of Object.entries({
    currentEmail: "reader@example.com",
    locale: "en",
    newEmail: "moved@example.com",
    provider: "google",
    tenantId,
  })) {
    data.set(name, value);
  }

  return redirectedTo(confirmEmailChangeWithProviderAction(data));
};

/** Ask to link a provider from the security settings. */
const startLink = async (provider = "google") => {
  const { linkIdentityAction } =
    await import("../../../../../[locale]/(site)/settings/security/_lib/actions");

  const data = new FormData();

  for (const [name, value] of Object.entries({
    locale: "en",
    provider,
    tenantId,
  })) {
    data.set(name, value);
  }

  return redirectedTo(linkIdentityAction(data));
};

/** Ask to turn multi-factor authentication off from the security settings. */
const startMfaDisable = async (code = "abcde-12345") => {
  const { disableMfaWithProviderAction } =
    await import("../../../../../[locale]/(site)/settings/security/_lib/mfa-actions");

  const data = new FormData();

  for (const [name, value] of Object.entries({
    code,
    tenantId,
    locale: "en",
    provider: "google",
  })) {
    data.set(name, value);
  }

  return redirectedTo(disableMfaWithProviderAction(data));
};

/** Ask to add or remove a passkey from the security settings, confirmed at Google. */
const startPasskeyChange = async (fields: Record<string, string>) => {
  const { confirmPasskeyChangeWithProviderAction } =
    await import("../../../../../[locale]/(site)/settings/security/_lib/passkey-actions");

  const data = new FormData();

  for (const [name, value] of Object.entries({
    locale: "en",
    provider: "google",
    tenantId,
    ...fields,
  })) {
    data.set(name, value);
  }

  return redirectedTo(confirmPasskeyChangeWithProviderAction(data));
};

/** Ask to unlink Apple from the security settings, confirmed at Google. */
const startUnlink = async () => {
  const { unlinkIdentityWithProviderAction } =
    await import("../../../../../[locale]/(site)/settings/security/_lib/actions");

  const data = new FormData();

  for (const [name, value] of Object.entries({
    confirmationProvider: "google",
    locale: "en",
    provider: "apple",
    tenantId,
  })) {
    data.set(name, value);
  }

  return redirectedTo(unlinkIdentityWithProviderAction(data));
};

const postAnswer = async (
  provider: string,
  fields: Record<string, string>,
  callbackTenantId = tenantId
): Promise<Response> => {
  const { POST } = await import("./route");

  return POST(
    new Request(
      `https://reader.example/${callbackTenantId}/api/v1/auth/${provider}/callback`,
      {
        body: new URLSearchParams(fields),
        method: "POST",
      }
    ),
    { params: Promise.resolve({ provider, tenant_id: callbackTenantId }) }
  );
};

/** The handler forwards the session to the cookie writer without reading it. */
const session = { accessToken: "access-token" };

describe("provider sign-in round trip", () => {
  beforeEach(() => {
    cookieJar.clear();
    vi.stubEnv("PUBLIRA_AUTH_SECRET", "a".repeat(32));
    mockGetTenantSignInClients.mockResolvedValue({
      apple: "com.example.web",
      google: "web-client",
      microsoft: "microsoft-client",
    });
    mockRequirePublicSession.mockResolvedValue("access-token");
  });

  it("hands the API the nonce the provider was sent, and signs the reader in", async () => {
    const authorization = await startSignIn();
    const nonce = authorization.searchParams.get("nonce") ?? "";
    mockLoginWithIdToken.mockResolvedValueOnce({ kind: "signed_in", session });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    expect(authorization.origin).toBe("https://accounts.google.com");
    expect(authorization.searchParams.get("redirect_uri")).toBe(
      "https://reader.example/api/v1/auth/google/callback"
    );
    expect(nonce).not.toBe("");
    expect(mockLoginWithIdToken).toHaveBeenCalledWith(
      tenantId,
      {
        nonce,
        authorizationCode: "",
        idToken: "header.payload.signature",
        provider: "google",
        redirectUri: "https://reader.example/api/v1/auth/google/callback",
      },
      { agreedPageVersionIds: [], birthDate: "", name: "" }
    );
    expect(mockSealPublicSessionCookie).toHaveBeenCalledWith(session, tenantId);
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/en/series");
  });

  it("signs a reader in with Microsoft through its own callback", async () => {
    const authorization = await startSignIn({ provider: "microsoft" });
    mockLoginWithIdToken.mockResolvedValueOnce({ kind: "signed_in", session });

    const response = await postAnswer("microsoft", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    expect(authorization.origin).toBe("https://login.microsoftonline.com");
    expect(mockLoginWithIdToken).toHaveBeenCalledWith(
      tenantId,
      expect.objectContaining({
        idToken: "header.payload.signature",
        provider: "microsoft",
        redirectUri: "https://reader.example/api/v1/auth/microsoft/callback",
      }),
      expect.objectContaining({ name: "" })
    );
    expect(response.headers.get("Location")).toBe("/en/series");
  });

  it("keeps the challenge of an account with an authenticator and asks for its code", async () => {
    const authorization = await startSignIn();
    mockLoginWithIdToken.mockResolvedValueOnce({
      challenge: { expiresAt: "2999-01-01T00:05:00Z", token: "chl" },
      kind: "mfa_required",
    });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    expect(mockSealPublicSessionCookie).not.toHaveBeenCalled();
    expect(cookieJar.has(MFA_CHALLENGE_COOKIE_NAME)).toBe(true);
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/en/login/two-step");
  });

  it("sends Apple's code and the name it hands over once", async () => {
    const authorization = await startSignIn({ provider: "apple" });
    mockLoginWithIdToken.mockResolvedValueOnce({ kind: "consent_required" });

    const response = await postAnswer("apple", {
      code: "apple-code",
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
      user: JSON.stringify({ name: { firstName: "Ada", lastName: "Reader" } }),
    });

    expect(mockLoginWithIdToken).toHaveBeenCalledWith(
      tenantId,
      expect.objectContaining({
        authorizationCode: "apple-code",
        provider: "apple",
        redirectUri: "https://reader.example/api/v1/auth/apple/callback",
      }),
      expect.objectContaining({ name: "Ada Reader" })
    );
    expect(response.headers.get("Location")).toBe("/en/signup/continue");
    const { readPendingSignUp } = await import("#lib/social-sign-in");
    await expect(readPendingSignUp()).resolves.toMatchObject({
      authorizationCode: "apple-code",
      name: "Ada Reader",
      nonce: authorization.searchParams.get("nonce"),
      returnTo: "/series",
    });
  });

  it("names the account an Apple sign-in creates at once after the reader", async () => {
    const authorization = await startSignIn({ provider: "apple" });
    mockLoginWithIdToken.mockResolvedValueOnce({ kind: "signed_in", session });

    const response = await postAnswer("apple", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
      user: JSON.stringify({ name: { firstName: "Ada", lastName: "Reader" } }),
    });

    expect(mockLoginWithIdToken).toHaveBeenCalledWith(
      tenantId,
      expect.objectContaining({ provider: "apple" }),
      { agreedPageVersionIds: [], birthDate: "", name: "Ada Reader" }
    );
    expect(response.headers.get("Location")).toBe("/en/series");
  });

  it("cuts a name from Apple to the 100 characters the API accepts", async () => {
    const authorization = await startSignIn({ provider: "apple" });
    mockLoginWithIdToken.mockResolvedValueOnce({ kind: "signed_in", session });

    await postAnswer("apple", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
      user: JSON.stringify({ name: { firstName: "😀".repeat(101) } }),
    });

    expect(mockLoginWithIdToken).toHaveBeenCalledWith(
      tenantId,
      expect.anything(),
      expect.objectContaining({ name: "😀".repeat(100) })
    );
  });

  it("refuses an answer whose state is not the one this browser was given", async () => {
    await startSignIn();

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: "forged-state",
    });

    expect(mockLoginWithIdToken).not.toHaveBeenCalled();

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/login");
    expect(location.searchParams.get("notice")).toBe("social_failed");
  });

  it("refuses an answer once the request has been spent", async () => {
    const authorization = await startSignIn();
    const state = authorization.searchParams.get("state") ?? "";
    mockLoginWithIdToken.mockResolvedValue({ kind: "signed_in", session });
    await postAnswer("google", { id_token: "first.token.value", state });

    await postAnswer("google", { id_token: "second.token.value", state });

    expect(mockLoginWithIdToken).toHaveBeenCalledOnce();
  });

  it("refuses an answer posted to the other provider's callback", async () => {
    const authorization = await startSignIn({ provider: "apple" });

    await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    expect(mockLoginWithIdToken).not.toHaveBeenCalled();
  });

  it("refuses an answer posted to another tenant's callback", async () => {
    const authorization = await startSignIn();

    const response = await postAnswer(
      "google",
      {
        id_token: "header.payload.signature",
        state: authorization.searchParams.get("state") ?? "",
      },
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    );

    expect(mockLoginWithIdToken).not.toHaveBeenCalled();

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/login");
    expect(location.searchParams.get("notice")).toBe("social_failed");
  });

  it.each([
    ["provider", "not-a-provider", tenantId],
    ["tenant ID", "google", "not-a-tenant-id"],
  ])(
    "returns 404 for an invalid callback %s",
    async (_field, provider, callbackTenantId) => {
      const response = await postAnswer(
        provider,
        { id_token: "header.payload.signature", state: "state" },
        callbackTenantId
      );

      expect(response.status).toBe(404);
      expect(mockLoginWithIdToken).not.toHaveBeenCalled();
    }
  );

  it("refuses a form without state", async () => {
    await startSignIn();

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
    });

    expect(mockLoginWithIdToken).not.toHaveBeenCalled();

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/login");
    expect(location.searchParams.get("notice")).toBe("social_failed");
  });

  it("returns a reader who stopped at the provider without a message", async () => {
    const authorization = await startSignIn();

    const response = await postAnswer("google", {
      error: "access_denied",
      state: authorization.searchParams.get("state") ?? "",
    });

    expect(response.headers.get("Location")).toBe(
      "/en/login?returnTo=%2Fseries"
    );
  });

  it("words an account the API refuses", async () => {
    const authorization = await startSignIn();
    mockLoginWithIdToken.mockResolvedValueOnce({
      error: new ConnectError("refused", Code.FailedPrecondition),
      kind: "refused",
    });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.searchParams.get("notice")).toBe("social_refused");
  });

  it("says a suspended account is suspended rather than pointing to another sign-in", async () => {
    const authorization = await startSignIn();
    mockLoginWithIdToken.mockResolvedValueOnce({
      error: new ConnectError(
        "the account is suspended",
        Code.FailedPrecondition,
        undefined,
        [
          {
            desc: ErrorInfoSchema,
            value: {
              domain: "publira",
              reason: RPC_ERROR_REASON.accountSuspended,
            },
          },
        ]
      ),
      kind: "refused",
    });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/login");
    expect(location.searchParams.get("notice")).toBe("account_suspended");
  });

  it("says the sign-in failed, not that a session ended, for a token the API cannot verify", async () => {
    const authorization = await startSignIn();
    mockLoginWithIdToken.mockResolvedValueOnce({
      error: new ConnectError("invalid ID token", Code.Unauthenticated),
      kind: "refused",
    });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/login");
    expect(location.searchParams.get("notice")).toBe("social_failed");
    expect(mockSealPublicSessionCookie).not.toHaveBeenCalled();
  });

  it("tells a first sign-in that the tenant has closed sign-up", async () => {
    const authorization = await startSignIn();
    mockLoginWithIdToken.mockResolvedValueOnce({ kind: "sign_up_closed" });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    expect(response.headers.get("Location")).toBe(
      "/en/login?reason=sign_up_closed&returnTo=%2Fseries"
    );
  });

  it("confirms a deletion with the fresh sign-in", async () => {
    const authorization = await startSignIn({
      intent: "delete",
      returnTo: "/settings",
    });

    mockDeleteMe.mockResolvedValueOnce("deleted");

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/settings",
      tenantId
    );
    // The provider's POST carries no SameSite=Lax cookie, so the session the
    // deletion is for travels in the sealed request.
    expect(mockDeleteMe).toHaveBeenCalledWith(
      tenantId,
      {
        idToken: "header.payload.signature",
        nonce: authorization.searchParams.get("nonce"),
        provider: "google",
      },
      "access-token"
    );
    expect(mockLoginWithIdToken).not.toHaveBeenCalled();
    expect(response.headers.get("Location")).toBe(
      "/en/login?notice=account_deleted"
    );
  });

  it("sends a reader whose session ended to sign in again before deletion", async () => {
    const authorization = await startSignIn({
      intent: "delete",
      returnTo: "/settings",
    });

    mockDeleteMe.mockRejectedValueOnce(
      new ConnectError("session ended", Code.Unauthenticated)
    );

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("returnTo")).toBe("/settings");
  });

  it("rethrows a deletion error other than an ended session", async () => {
    const authorization = await startSignIn({
      intent: "delete",
      returnTo: "/settings",
    });

    mockDeleteMe.mockRejectedValueOnce(
      new ConnectError("unexpected failure", Code.Internal)
    );

    await expect(
      postAnswer("google", {
        id_token: "header.payload.signature",
        state: authorization.searchParams.get("state") ?? "",
      })
    ).rejects.toThrow("unexpected failure");
  });

  it("asks for an email change with the fresh sign-in", async () => {
    const authorization = await startEmailChange();
    mockRequestPublicEmailChange.mockResolvedValueOnce({ ok: true });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    expect(authorization.origin).toBe("https://accounts.google.com");
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/settings/security",
      tenantId
    );
    // The addresses wait in the sealed request while the reader is at Google.
    expect(mockRequestPublicEmailChange).toHaveBeenCalledWith(
      tenantId,
      "reader@example.com",
      "moved@example.com",
      {
        idToken: "header.payload.signature",
        nonce: authorization.searchParams.get("nonce"),
        provider: "google",
      },
      "access-token"
    );
    expect(mockLoginWithIdToken).not.toHaveBeenCalled();

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/settings/security");
    expect(location.searchParams.get("notice")).toBe("email_change_requested");
  });

  it("turns multi-factor authentication off with the code typed before the sign-in", async () => {
    const authorization = await startMfaDisable();
    mockDisableMyMfa.mockResolvedValueOnce({ ok: true });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    // The code waits in the sealed request while the reader is at Google.
    expect(mockDisableMyMfa).toHaveBeenCalledWith(
      tenantId,
      "abcde-12345",
      {
        idToken: "header.payload.signature",
        nonce: authorization.searchParams.get("nonce"),
        provider: "google",
      },
      "access-token"
    );

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/settings/security");
    expect(location.searchParams.get("notice")).toBe("mfa_disabled");
  });

  it("sends a reader whose session ended to sign in again before turning off multi-factor authentication", async () => {
    const authorization = await startMfaDisable();
    mockDisableMyMfa.mockRejectedValueOnce(
      new ConnectError("session ended", Code.Unauthenticated)
    );

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("returnTo")).toBe("/settings/security");
  });

  it("removes the passkey that waited while the reader confirmed at Google", async () => {
    const authorization = await startPasskeyChange({
      intent: "passkey_remove",
      passkeyId: "PasskeyAAAA1",
    });

    mockDeleteMyPasskey.mockResolvedValueOnce({ ok: true });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    expect(mockDeleteMyPasskey).toHaveBeenCalledWith(
      tenantId,
      "PasskeyAAAA1",
      {
        idToken: "header.payload.signature",
        nonce: authorization.searchParams.get("nonce"),
        provider: "google",
      },
      "access-token"
    );

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/settings/security");
    expect(location.searchParams.get("notice")).toBe("passkey_removed");
  });

  it("unlinks the provider that waited, confirmed by a sign-in to another", async () => {
    const authorization = await startUnlink();
    mockUnlinkMyIdentity.mockResolvedValueOnce({ ok: true });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    expect(mockUnlinkMyIdentity).toHaveBeenCalledWith(
      tenantId,
      "apple",
      {
        idToken: "header.payload.signature",
        nonce: authorization.searchParams.get("nonce"),
        provider: "google",
      },
      "access-token"
    );
    expect(
      new URL(
        response.headers.get("Location") ?? "",
        "https://reader.example"
      ).searchParams.get("notice")
    ).toBe("linked_account_unlinked");
  });

  it("leaves the sign-in that confirmed adding a passkey for the page", async () => {
    const authorization = await startPasskeyChange({ intent: "passkey_add" });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    // Only the page can ask the browser for a passkey, so nothing is begun
    // here.
    expect(mockBeginMyPasskeyRegistration).not.toHaveBeenCalled();
    expect(
      new URL(response.headers.get("Location") ?? "", "https://reader.example")
        .pathname
    ).toBe("/en/settings/security");

    const { readPendingPasskeyRegistration } =
      await import("#lib/pending-passkey-registration");

    await expect(readPendingPasskeyRegistration(tenantId)).resolves.toEqual({
      idToken: "header.payload.signature",
      nonce: authorization.searchParams.get("nonce"),
      provider: "google",
      tenantId,
    });
    await expect(
      readPendingPasskeyRegistration("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
    ).resolves.toBeNull();
  });

  it("returns a refused code to the security settings", async () => {
    const authorization = await startMfaDisable("000000");
    mockDisableMyMfa.mockResolvedValueOnce({ code: "invalid_code", ok: false });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/settings/security");
    expect(location.searchParams.get("notice")).toBe("mfa_invalid_code");
  });

  it("returns a refused email change to the security settings", async () => {
    const authorization = await startEmailChange();
    mockRequestPublicEmailChange.mockResolvedValueOnce({ ok: false });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/settings/security");
    expect(location.searchParams.get("notice")).toBe("email_change_failed");
  });

  it("says the tenant refuses the new address", async () => {
    const authorization = await startEmailChange();
    mockRequestPublicEmailChange.mockResolvedValueOnce({
      emailRefusal: "refused",
      ok: false,
    });

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.searchParams.get("notice")).toBe("email_refused");
  });

  it("sends a reader whose session ended to sign in again before the change", async () => {
    const authorization = await startEmailChange();
    mockRequestPublicEmailChange.mockRejectedValueOnce(
      new ConnectError("session ended", Code.Unauthenticated)
    );

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("returnTo")).toBe("/settings/security");
  });

  it("returns a refused deletion to the settings with the reader still signed in", async () => {
    const authorization = await startSignIn({
      intent: "delete",
      returnTo: "/settings",
    });

    cookieJar.set(PUBLIC_SESSION_COOKIE_NAME, "sealed-session");
    mockDeleteMe.mockResolvedValueOnce("failed");

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/settings");
    expect(location.searchParams.get("notice")).toBe("delete_failed");
    expect(cookieJar.get(PUBLIC_SESSION_COOKIE_NAME)).toBe("sealed-session");
  });

  it("tells the last tenant admin why the account stays", async () => {
    const authorization = await startSignIn({
      intent: "delete",
      returnTo: "/settings",
    });

    cookieJar.set(PUBLIC_SESSION_COOKIE_NAME, "sealed-session");
    mockDeleteMe.mockResolvedValueOnce("last_tenant_admin");

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/settings");
    expect(location.searchParams.get("notice")).toBe(
      "delete_last_tenant_admin"
    );
    expect(cookieJar.get(PUBLIC_SESSION_COOKIE_NAME)).toBe("sealed-session");
  });

  it("links the provider account to the session the link was asked from", async () => {
    const authorization = await startLink("apple");
    mockLinkMyIdentity.mockResolvedValueOnce({ kind: "linked" });

    const response = await postAnswer("apple", {
      code: "apple-code",
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    expect(authorization.origin).toBe("https://appleid.apple.com");
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/settings/security",
      tenantId
    );
    expect(mockLinkMyIdentity).toHaveBeenCalledWith(
      tenantId,
      {
        authorizationCode: "apple-code",
        idToken: "header.payload.signature",
        nonce: authorization.searchParams.get("nonce"),
        provider: "apple",
        redirectUri: "https://reader.example/api/v1/auth/apple/callback",
      },
      "access-token"
    );
    expect(mockLoginWithIdToken).not.toHaveBeenCalled();

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/settings/security");
    expect(location.searchParams.get("notice")).toBe("linked_account_linked");
    expect(location.searchParams.get("provider")).toBe("apple");
  });

  it.each([
    {
      notice: "linked_account_link_another_account",
      outcome: { kind: "linked_to_another_account" },
      refusal: "a provider account another reader signs in with",
    },
    {
      notice: "linked_account_link_already_linked",
      outcome: { kind: "provider_already_linked" },
      refusal: "a second account of a provider already linked",
    },
    {
      notice: "linked_account_link_unverified",
      outcome: {
        error: new ConnectError("invalid ID token", Code.InvalidArgument),
        kind: "refused",
      },
      refusal: "a sign-in the API could not verify",
    },
    {
      notice: "social_unavailable",
      outcome: {
        error: new ConnectError("provider disabled", Code.FailedPrecondition),
        kind: "refused",
      },
      refusal: "a provider the tenant stopped offering",
    },
  ])("says why it refused $refusal", async ({ notice, outcome }) => {
    const authorization = await startLink();
    cookieJar.set(PUBLIC_SESSION_COOKIE_NAME, "sealed-session");
    mockLinkMyIdentity.mockResolvedValueOnce(outcome);

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/en/settings/security");
    expect(location.searchParams.get("notice")).toBe(notice);
    expect(location.searchParams.get("provider")).toBe("google");
    expect(cookieJar.get(PUBLIC_SESSION_COOKIE_NAME)).toBe("sealed-session");
  });

  it("returns a reader who stopped at the provider to the security settings", async () => {
    const authorization = await startLink();

    const response = await postAnswer("google", {
      error: "access_denied",
      state: authorization.searchParams.get("state") ?? "",
    });

    expect(mockLinkMyIdentity).not.toHaveBeenCalled();
    expect(response.headers.get("Location")).toBe("/en/settings/security");
  });

  it("sends a reader whose session ended to sign in again before the link", async () => {
    const authorization = await startLink();
    mockLinkMyIdentity.mockRejectedValueOnce(
      new ConnectError("session ended", Code.Unauthenticated)
    );

    const response = await postAnswer("google", {
      id_token: "header.payload.signature",
      state: authorization.searchParams.get("state") ?? "",
    });

    const location = new URL(
      response.headers.get("Location") ?? "",
      "https://reader.example"
    );

    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("returnTo")).toBe("/settings/security");
  });

  it("offers no provider the tenant has not enabled", async () => {
    mockGetTenantSignInClients.mockResolvedValueOnce({ apple: "com.example" });

    const destination = await startSignIn();

    expect(destination.pathname).toBe("/en/login");
    expect(destination.searchParams.get("notice")).toBe("social_unavailable");
  });
});
