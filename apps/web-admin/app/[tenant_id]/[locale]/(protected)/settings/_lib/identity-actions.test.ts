import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as IdentitiesModule from "#lib/identities";

import {
  cancelLinkAction,
  linkIdentityAction,
  startLinkAction,
  startLinkConfirmAction,
} from "./identity-actions";

const {
  mockAssertSameOrigin,
  mockClearPendingLink,
  mockLinkIdentity,
  mockReadPendingLink,
  mockStartProviderSignIn,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockClearPendingLink: vi.fn(),
  mockLinkIdentity: vi.fn(),
  mockReadPendingLink: vi.fn(),
  mockStartProviderSignIn: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  updateTag: mockUpdateTag,
}));

vi.mock("next/navigation", () => ({
  redirect: (location: string) => {
    throw new Error(`redirect ${location}`);
  },
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/auth-session", () => ({
  requireAdminSession: () => Promise.resolve("session-token"),
  withAdminSessionReauth: <T>(run: () => Promise<T>) => run(),
}));

vi.mock("#lib/action-messages", () => ({
  getActionLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/identities", async (importOriginal) => {
  const actual = await importOriginal<typeof IdentitiesModule>();

  return { ...actual, linkIdentity: mockLinkIdentity };
});

vi.mock("#lib/pending-link", () => ({
  clearPendingLink: mockClearPendingLink,
  readPendingLink: mockReadPendingLink,
}));

vi.mock("#lib/provider-sign-in", () => ({
  startProviderSignIn: mockStartProviderSignIn,
}));

const IDENTITY = { idToken: "token", nonce: "nonce", provider: "google" };

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const refused = (code: Code, reason: string) =>
  new ConnectError("refused", code, undefined, [
    { desc: ErrorInfoSchema, value: { reason, domain: "publira" } },
  ]);

const formWith = (fields: Record<string, string>): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

const wrongPassword = new ConnectError(
  "wrong password",
  Code.InvalidArgument,
  undefined,
  [
    {
      desc: BadRequestSchema,
      value: { fieldViolations: [{ field: "password" }] },
    },
  ]
);

beforeEach(() => {
  vi.resetAllMocks();
  mockReadPendingLink.mockResolvedValue({
    email: "op@example.com",
    identity: IDENTITY,
  });
});

describe("linkIdentityAction", () => {
  it("links the waiting account with the password and the second factor, and clears what it changed", async () => {
    await expect(
      linkIdentityAction(
        null,
        formWith({
          confirmation_code: "123456",
          password: "correct horse",
          target: "google",
        })
      )
    ).rejects.toThrow(
      "redirect /settings/account?notice=linked&provider=google"
    );
    expect(mockLinkIdentity).toHaveBeenCalledWith(
      TENANT_ID,
      IDENTITY,
      {
        confirmation: { code: "123456", passkeyCredentialJson: "" },
        password: "correct horse",
      },
      "session-token"
    );
    expect(mockClearPendingLink).toHaveBeenCalledOnce();
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:admin-identities`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:admin-mfa-status`
    );
  });

  it("keeps the account waiting after a mistyped password", async () => {
    mockLinkIdentity.mockRejectedValueOnce(wrongPassword);

    await expect(
      linkIdentityAction(
        null,
        formWith({ password: "wrong", target: "google" })
      )
    ).resolves.toEqual({
      fieldErrors: { password: "The password is not correct." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockClearPendingLink).not.toHaveBeenCalled();
  });

  it("gives up on an account the API will not link", async () => {
    mockLinkIdentity.mockRejectedValueOnce(
      refused(Code.FailedPrecondition, "IDENTITY_LINKED_TO_ANOTHER_ACCOUNT")
    );

    await expect(
      linkIdentityAction(
        null,
        formWith({ password: "correct horse", target: "google" })
      )
    ).rejects.toThrow(
      "redirect /settings/account?notice=linked_elsewhere&provider=google"
    );
    expect(mockClearPendingLink).toHaveBeenCalledOnce();
    // A recovery code given as proof is spent all the same.
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:admin-mfa-status`
    );
  });

  it("asks to start again once the account no longer waits", async () => {
    mockReadPendingLink.mockResolvedValue(null);

    await expect(
      linkIdentityAction(
        null,
        formWith({ password: "correct horse", target: "microsoft" })
      )
    ).rejects.toThrow(
      "redirect /settings/account?notice=link_expired&provider=microsoft"
    );
    expect(mockLinkIdentity).not.toHaveBeenCalled();
  });

  it("asks for a password that was left out", async () => {
    await expect(
      linkIdentityAction(null, formWith({ password: "", target: "google" }))
    ).resolves.toMatchObject({
      fieldErrors: { password: "Enter your password." },
      ok: false,
    });
    expect(mockLinkIdentity).not.toHaveBeenCalled();
  });

  it("keeps the account waiting after a refused second factor, and the operator signed in", async () => {
    mockLinkIdentity.mockRejectedValueOnce(
      refused(Code.Unauthenticated, "MFA_INVALID_CODE")
    );

    await expect(
      linkIdentityAction(
        null,
        formWith({
          confirmation_code: "000000",
          password: "correct horse",
          target: "google",
        })
      )
    ).resolves.toEqual({
      message:
        "The code is incorrect. Check your authenticator app and try again.",
      ok: false,
    });
    expect(mockClearPendingLink).not.toHaveBeenCalled();
  });
});

describe("cancelLinkAction", () => {
  it("forgets the waiting account", async () => {
    await expect(cancelLinkAction()).rejects.toThrow(
      "redirect /settings/account"
    );
    expect(mockClearPendingLink).toHaveBeenCalledOnce();
  });
});

describe("leaving for a provider", () => {
  it.each([
    [startLinkAction, "link"],
    [startLinkConfirmAction, "link_confirm"],
  ] as const)("sends the operator to it (%#)", async (action, intent) => {
    mockStartProviderSignIn.mockResolvedValueOnce("https://provider.example/");

    await expect(action(formWith({ provider: "google" }))).rejects.toThrow(
      "redirect https://provider.example/"
    );
    expect(mockStartProviderSignIn).toHaveBeenCalledWith(TENANT_ID, "google", {
      intent,
      accessToken: "session-token",
    });
  });

  it("says so when the provider has no client any more", async () => {
    mockStartProviderSignIn.mockResolvedValueOnce(null);

    await expect(
      startLinkAction(formWith({ provider: "google" }))
    ).rejects.toThrow(
      "redirect /settings/account?notice=unavailable&provider=google"
    );
  });

  it("stays on the screen for a provider the console does not know", async () => {
    await expect(
      startLinkAction(formWith({ provider: "apple" }))
    ).rejects.toThrow("redirect /settings/account");
    expect(mockStartProviderSignIn).not.toHaveBeenCalled();
  });
});
