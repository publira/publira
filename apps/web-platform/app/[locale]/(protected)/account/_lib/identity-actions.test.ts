import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as IdentitiesModule from "#lib/identities";
import type * as LocaleModule from "#lib/locale";
import { PLATFORM_MFA_STATUS_CACHE_TAG } from "#lib/mfa";

import {
  cancelLinkAction,
  linkIdentityAction,
  startUnlinkAction,
  unlinkIdentityAction,
} from "./identity-actions";

const {
  mockAssertSameOrigin,
  mockClearPendingLink,
  mockLinkIdentity,
  mockReadPendingLink,
  mockStartProviderSignIn,
  mockUnlinkIdentity,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockClearPendingLink: vi.fn(),
  mockLinkIdentity: vi.fn(),
  mockReadPendingLink: vi.fn(),
  mockStartProviderSignIn: vi.fn(),
  mockUnlinkIdentity: vi.fn(),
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
  requirePlatformSession: () => Promise.resolve("session-token"),
  withPlatformSessionReauth: <T>(run: () => Promise<T>) => run(),
}));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return { ...actual, getPlatformLocale: () => Promise.resolve("en") };
});

vi.mock("#lib/identities", async (importOriginal) => {
  const actual = await importOriginal<typeof IdentitiesModule>();

  return {
    ...actual,
    linkIdentity: mockLinkIdentity,
    unlinkIdentity: mockUnlinkIdentity,
  };
});

vi.mock("#lib/pending-link", () => ({
  clearPendingLink: mockClearPendingLink,
  readPendingLink: mockReadPendingLink,
}));

vi.mock("#lib/provider-sign-in", () => ({
  startProviderSignIn: mockStartProviderSignIn,
}));

const IDENTITY = { idToken: "token", nonce: "nonce", provider: "google" };

const formWith = (fields: Record<string, string>): FormData => {
  const formData = new FormData();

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
  it("links the waiting account with the password, and clears what it changed", async () => {
    await expect(
      linkIdentityAction(
        null,
        formWith({ password: "correct horse", target: "google" })
      )
    ).rejects.toThrow("redirect /account?notice=linked&provider=google");
    expect(mockLinkIdentity).toHaveBeenCalledWith(IDENTITY, {
      password: "correct horse",
    });
    expect(mockClearPendingLink).toHaveBeenCalledOnce();
    expect(mockUpdateTag).toHaveBeenCalledWith("platform-identities");
    expect(mockUpdateTag).toHaveBeenCalledWith(PLATFORM_MFA_STATUS_CACHE_TAG);
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:audit-logs");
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
      message: "The password is not correct.",
      ok: false,
    });
    expect(mockClearPendingLink).not.toHaveBeenCalled();
  });

  it("gives up on an account the API will not link", async () => {
    mockLinkIdentity.mockRejectedValueOnce(
      new ConnectError("linked", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: {
            domain: "publira",
            reason: "IDENTITY_LINKED_TO_ANOTHER_ACCOUNT",
          },
        },
      ])
    );

    await expect(
      linkIdentityAction(null, formWith({ code: "123456", target: "google" }))
    ).rejects.toThrow(
      "redirect /account?notice=linked_elsewhere&provider=google"
    );
    expect(mockClearPendingLink).toHaveBeenCalledOnce();
    // The code can have been a recovery code, spent all the same.
    expect(mockUpdateTag).toHaveBeenCalledWith(PLATFORM_MFA_STATUS_CACHE_TAG);
  });

  it("asks to start again once the account no longer waits", async () => {
    mockReadPendingLink.mockResolvedValue(null);

    await expect(
      linkIdentityAction(
        null,
        formWith({ password: "correct horse", target: "microsoft" })
      )
    ).rejects.toThrow(
      "redirect /account?notice=link_expired&provider=microsoft"
    );
    expect(mockLinkIdentity).not.toHaveBeenCalled();
  });

  it("asks for a code when the form shows no password field", async () => {
    await expect(
      linkIdentityAction(null, formWith({ code: "", target: "google" }))
    ).resolves.toMatchObject({
      fieldErrors: { code: "Enter the code." },
      ok: false,
    });
    expect(mockLinkIdentity).not.toHaveBeenCalled();
  });
});

describe("cancelLinkAction", () => {
  it("forgets the waiting account", async () => {
    await expect(cancelLinkAction()).rejects.toThrow("redirect /account");
    expect(mockClearPendingLink).toHaveBeenCalledOnce();
  });
});

describe("unlinkIdentityAction", () => {
  it("unlinks the account with a code", async () => {
    await expect(
      unlinkIdentityAction(
        null,
        formWith({ code: "123456", password: "", target: "microsoft" })
      )
    ).rejects.toThrow("redirect /account?notice=unlinked&provider=microsoft");
    expect(mockUnlinkIdentity).toHaveBeenCalledWith("microsoft", {
      code: "123456",
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(PLATFORM_MFA_STATUS_CACHE_TAG);
  });

  it("says why the only way to sign in stays linked", async () => {
    mockUnlinkIdentity.mockRejectedValueOnce(
      new ConnectError("last one", Code.FailedPrecondition)
    );

    await expect(
      unlinkIdentityAction(null, formWith({ code: "123456", target: "google" }))
    ).resolves.toEqual({
      message:
        "This is the only account you can sign in with, so it stays linked. To unlink it, link another account first, or set a password if password sign-in is on.",
      ok: false,
    });
  });
});

describe("startUnlinkAction", () => {
  it("sends the operator to the provider they confirm with", async () => {
    mockStartProviderSignIn.mockResolvedValueOnce("https://provider.example/");

    await expect(
      startUnlinkAction(formWith({ provider: "google", target: "microsoft" }))
    ).rejects.toThrow("redirect https://provider.example/");
    expect(mockStartProviderSignIn).toHaveBeenCalledWith("google", {
      accessToken: "session-token",
      intent: "unlink",
      target: "microsoft",
    });
  });

  it("says so when the provider has no client any more", async () => {
    mockStartProviderSignIn.mockResolvedValueOnce(null);

    await expect(
      startUnlinkAction(formWith({ provider: "google", target: "google" }))
    ).rejects.toThrow("redirect /account?notice=unavailable&provider=google");
  });
});
