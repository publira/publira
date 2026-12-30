import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { tenantSiteCacheTag } from "#lib/tenant-resolution";

const {
  mockAssertSameOrigin,
  mockClearPendingSignUp,
  mockLoginWithIdToken,
  mockReadConsentPageVersionIds,
  mockReadPendingSignUp,
  mockRedirect,
  mockUpdateTag,
  mockWriteMfaChallenge,
  mockWritePublicSessionCookie,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockClearPendingSignUp: vi.fn(),
  mockLoginWithIdToken: vi.fn(),
  mockReadConsentPageVersionIds: vi.fn(),
  mockReadPendingSignUp: vi.fn(),
  mockRedirect: vi.fn((location: string) => {
    throw new Error(`redirect to ${location}`);
  }),
  mockUpdateTag: vi.fn(),
  mockWriteMfaChallenge: vi.fn(),
  mockWritePublicSessionCookie: vi.fn(),
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/auth", () => ({ loginWithIdToken: mockLoginWithIdToken }));

vi.mock("#lib/session-cookie", () => ({
  writePublicSessionCookie: mockWritePublicSessionCookie,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/mfa-challenge", async (importOriginal) => ({
  ...(await importOriginal<typeof import("#lib/mfa-challenge")>()),
  writeMfaChallenge: mockWriteMfaChallenge,
}));

vi.mock("#lib/social-sign-in", () => ({
  clearPendingSignUp: mockClearPendingSignUp,
  readPendingSignUp: mockReadPendingSignUp,
}));

vi.mock("#lib/tenant", () => ({
  readConsentPageVersionIds: mockReadConsentPageVersionIds,
}));

vi.mock("#lib/tenant-locale-path", () => ({
  tenantLocalePath: (_tenantId: string, locale: string, href: string) =>
    Promise.resolve(`/${locale}${href}`),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const termsVersionId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const pending = {
  authorizationCode: "",
  idToken: "header.payload.signature",
  locale: "en",
  name: "",
  nonce: "nonce-value",
  provider: "google",
  redirectUri: "https://reader.example/api/v1/auth/google/callback",
  returnTo: "/series",
  tenantId,
};

/** The Action forwards the session to the cookie writer without reading it. */
const session = { accessToken: "access-token" };

const form = (fields: Record<string, string> = {}): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    agreedPageVersionIds: termsVersionId,
    birthDate: "",
    consent: "on",
    locale: "en",
    tenantId,
    ...fields,
  })) {
    data.set(name, value);
  }

  return data;
};

const submit = async (data: FormData) => {
  const { continueSignUpAction } = await import("./actions");

  return continueSignUpAction(null, data);
};

const redirectedTo = async (data: FormData): Promise<URL> => {
  try {
    await submit(data);
  } catch (error) {
    const location = error instanceof Error ? error.message : "";

    return new URL(
      location.replace("redirect to ", ""),
      "https://reader.example"
    );
  }

  throw new Error("the Action did not redirect");
};

describe("continueSignUpAction", () => {
  beforeEach(() => {
    mockReadPendingSignUp.mockResolvedValue(pending);
    mockReadConsentPageVersionIds.mockResolvedValue([termsVersionId]);
  });

  it("sends the held token again with the versions the reader agreed to", async () => {
    mockLoginWithIdToken.mockResolvedValueOnce({ kind: "signed_in", session });

    await expect(submit(form({ birthDate: "2000-01-02" }))).rejects.toThrow(
      "redirect to /en/series"
    );

    expect(mockLoginWithIdToken).toHaveBeenCalledWith(tenantId, pending, {
      agreedPageVersionIds: [termsVersionId],
      birthDate: "2000-01-02",
      name: "",
    });
    expect(mockClearPendingSignUp).toHaveBeenCalledOnce();
    expect(mockWritePublicSessionCookie).toHaveBeenCalledWith(
      session,
      tenantId
    );
  });

  it("asks again without spending the token when the box is not ticked", async () => {
    // An unticked checkbox submits nothing at all.
    const data = form();
    data.delete("consent");

    const state = await submit(data);

    expect(state).toEqual({
      message: "Agree to the listed pages to create an account.",
      ok: false,
    });
    expect(mockLoginWithIdToken).not.toHaveBeenCalled();
  });

  it("continues without a checkbox once the tenant stops asking for consent", async () => {
    mockReadConsentPageVersionIds.mockResolvedValueOnce([]);
    mockLoginWithIdToken.mockResolvedValueOnce({ kind: "signed_in", session });
    const data = form();
    data.delete("agreedPageVersionIds");
    data.delete("consent");

    await expect(submit(data)).rejects.toThrow("redirect to /en/series");

    expect(mockLoginWithIdToken).toHaveBeenCalledWith(
      tenantId,
      pending,
      expect.objectContaining({ agreedPageVersionIds: [] })
    );
  });

  it("continues without the versions once the tenant names no page any more", async () => {
    mockReadConsentPageVersionIds.mockResolvedValueOnce([]);
    mockLoginWithIdToken.mockResolvedValueOnce({ kind: "signed_in", session });

    await expect(submit(form())).rejects.toThrow("redirect to /en/series");

    expect(mockLoginWithIdToken).toHaveBeenCalledWith(
      tenantId,
      pending,
      expect.objectContaining({ agreedPageVersionIds: [] })
    );
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("keeps the held sign-in and says so on the form when the published versions cannot be read", async () => {
    mockReadConsentPageVersionIds.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const state = await submit(form());

    expect(state).toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
    expect(mockLoginWithIdToken).not.toHaveBeenCalled();
    expect(mockClearPendingSignUp).not.toHaveBeenCalled();
  });

  it("refuses a version sent twice in place of two pages", async () => {
    const privacyVersionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    mockReadConsentPageVersionIds.mockResolvedValueOnce([
      termsVersionId,
      privacyVersionId,
    ]);
    const data = form();
    data.append("agreedPageVersionIds", termsVersionId);

    const state = await submit(data);

    expect(state).toEqual({
      message:
        "The pages to agree to have been updated. Read them and agree again.",
      ok: false,
    });
    expect(mockLoginWithIdToken).not.toHaveBeenCalled();
  });

  it("starts over when the held sign-in is gone", async () => {
    mockReadPendingSignUp.mockResolvedValueOnce(null);

    await expect(submit(form())).rejects.toThrow("redirect to /en/login?");

    expect(mockLoginWithIdToken).not.toHaveBeenCalled();
  });

  it("starts over without sending the token when the held sign-in belongs to another tenant", async () => {
    mockReadPendingSignUp.mockResolvedValueOnce({
      ...pending,
      tenantId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    });

    const destination = await redirectedTo(form());

    expect(destination.pathname).toBe("/en/login");
    expect(destination.searchParams.get("notice")).toBe("social_expired");
    expect(mockLoginWithIdToken).not.toHaveBeenCalled();
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
  });

  it("drops the cached pages when the API still asks for consent", async () => {
    mockLoginWithIdToken.mockResolvedValueOnce({ kind: "consent_required" });

    const state = await submit(form());

    expect(state).toEqual({
      message:
        "The pages to agree to have been updated. Read them and agree again.",
      ok: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(tenantSiteCacheTag(tenantId));
    expect(mockClearPendingSignUp).not.toHaveBeenCalled();
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
  });

  it("ends the sign-in on a refusal the reader cannot correct", async () => {
    mockLoginWithIdToken.mockResolvedValueOnce({
      error: new ConnectError("account suspended", Code.PermissionDenied),
      kind: "refused",
    });

    const destination = await redirectedTo(form());

    expect(destination.pathname).toBe("/en/login");
    expect(destination.searchParams.get("returnTo")).toBe("/series");
    expect(destination.searchParams.get("notice")).toBe("forbidden");
    expect(mockClearPendingSignUp).toHaveBeenCalledOnce();
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
  });

  it("says the sign-in failed, not that a session ended, for a held token the API no longer verifies", async () => {
    mockLoginWithIdToken.mockResolvedValueOnce({
      error: new ConnectError("invalid ID token", Code.Unauthenticated),
      kind: "refused",
    });

    const destination = await redirectedTo(form());

    expect(destination.pathname).toBe("/en/login");
    expect(destination.searchParams.get("notice")).toBe("social_failed");
    expect(mockClearPendingSignUp).toHaveBeenCalledOnce();
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
  });

  it("asks for the code before writing a session when the account has an authenticator", async () => {
    mockLoginWithIdToken.mockResolvedValueOnce({
      challenge: { expiresAt: "2030-01-01T00:05:00Z", token: "chl" },
      kind: "mfa_required",
    });

    const destination = await redirectedTo(form());

    expect(destination.pathname).toBe("/en/login/two-step");
    expect(mockWriteMfaChallenge).toHaveBeenCalledWith({
      challengeToken: "chl",
      expiresAt: "2030-01-01T00:05:00Z",
      locale: "en",
      returnTo: "/series",
      tenantId,
    });
    expect(mockClearPendingSignUp).toHaveBeenCalledOnce();
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
  });

  it("keeps the held sign-in for a birth date the API refused", async () => {
    mockLoginWithIdToken.mockResolvedValueOnce({
      error: new ConnectError("birth date", Code.InvalidArgument),
      kind: "refused",
    });

    const state = await submit(form({ birthDate: "2000-01-02" }));

    expect(state?.ok).toBe(false);
    expect(mockClearPendingSignUp).not.toHaveBeenCalled();
  });

  it("ends the sign-in on the notice when the tenant has closed sign-up", async () => {
    mockLoginWithIdToken.mockResolvedValueOnce({ kind: "sign_up_closed" });

    await expect(submit(form())).rejects.toThrow(
      "redirect to /en/login?reason=sign_up_closed&returnTo=%2Fseries"
    );

    expect(mockClearPendingSignUp).toHaveBeenCalledOnce();
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
  });

  it("drops the cached pages when the reader agreed to superseded ones", async () => {
    mockReadConsentPageVersionIds.mockResolvedValueOnce([
      "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    ]);

    const state = await submit(form());

    expect(state?.ok).toBe(false);
    expect(mockUpdateTag).toHaveBeenCalledWith(tenantSiteCacheTag(tenantId));
    expect(mockLoginWithIdToken).not.toHaveBeenCalled();
  });

  describe("a request from another origin", () => {
    it("is refused before the held token is sent", async () => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(submit(form())).rejects.toThrow("cross-origin request");

      expect(mockReadPendingSignUp).not.toHaveBeenCalled();
      expect(mockReadConsentPageVersionIds).not.toHaveBeenCalled();
      expect(mockLoginWithIdToken).not.toHaveBeenCalled();
      expect(mockClearPendingSignUp).not.toHaveBeenCalled();
      expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });
});
