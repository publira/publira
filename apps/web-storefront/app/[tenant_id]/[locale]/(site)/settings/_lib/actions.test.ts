import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockClearPublicSessionCookie,
  mockDeleteMe,
  mockRedirect,
  mockRequirePublicSession,
  mockUpdateMe,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockClearPublicSessionCookie: vi.fn(),
  mockDeleteMe: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockRequirePublicSession: vi.fn(),
  mockUpdateMe: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/auth", () => ({
  accountCacheTag: (tenantId: string) => `tenant:${tenantId}:account`,
  deleteMe: mockDeleteMe,
  updateMe: mockUpdateMe,
}));

vi.mock("#lib/auth-session", () => ({
  clearPublicSessionCookie: mockClearPublicSessionCookie,
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

vi.mock("#lib/tenant", () => ({
  getTenantDefaultLocale: () => "en",
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const accessToken = "session-token";
const passkeyCredential = '{"id":"credential","type":"public-key"}';
const loginRedirect = "NEXT_REDIRECT:/login?returnTo=%2Fsettings";

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    locale: "en",
    tenantId,
    ...values,
  })) {
    data.set(name, value);
  }

  return data;
};

const noticePath = (path: string, notice: string): string =>
  `NEXT_REDIRECT:${path}?${new URLSearchParams({ notice }).toString()}`;

const settingsPath = (notice: string): string =>
  noticePath("/settings", notice);

const deletedPath = noticePath("/login", "account_deleted");

const deleteFailed =
  "Could not delete your account. Please check what you entered.";

const lastTenantAdmin =
  "This account is the last tenant admin of this site, so it cannot be deleted. Make another member a tenant admin first.";

const profileForm = (values: Record<string, string> = {}): FormData =>
  form({ birthDate: "1990-04-01", name: "Reader", ...values });

const passwordForm = (values: Record<string, string> = {}): FormData =>
  form({ password: "correct horse battery staple", ...values });

const passkeyForm = (values: Record<string, string> = {}): FormData =>
  form({ passkeyCredential, ...values });

const importActions = () => import("./actions");

type ActionsModule = Awaited<ReturnType<typeof importActions>>;

const expectNothingSent = () => {
  expect(mockRequirePublicSession).not.toHaveBeenCalled();
  expect(mockUpdateMe).not.toHaveBeenCalled();
  expect(mockDeleteMe).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
  expect(mockClearPublicSessionCookie).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequirePublicSession.mockResolvedValue(accessToken);
  mockUpdateMe.mockResolvedValue({ name: "Reader" });
  mockDeleteMe.mockResolvedValue("deleted");
});

describe("a request from another origin", () => {
  it.each([
    [
      "updateProfileAction",
      (loaded: ActionsModule) => loaded.updateProfileAction(profileForm()),
    ],
    [
      "deleteAccountAction",
      (loaded: ActionsModule) => loaded.deleteAccountAction(passwordForm()),
    ],
    [
      "deleteAccountWithPasskeyAction",
      (loaded: ActionsModule) =>
        loaded.deleteAccountWithPasskeyAction(passkeyForm()),
    ],
  ])("%s is refused before anything is sent", async (_name, run) => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );
    const loaded = await importActions();

    await expect(run(loaded)).rejects.toThrow("cross-origin request");
    expectNothingSent();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("updateProfileAction", () => {
  it("saves the profile, clears the account read, and returns to settings with a confirmation", async () => {
    const { updateProfileAction } = await importActions();

    await expect(updateProfileAction(profileForm())).rejects.toThrow(
      settingsPath("profile_updated")
    );
    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/settings",
      tenantId
    );
    expect(mockUpdateMe).toHaveBeenCalledWith(
      tenantId,
      { birthDate: "1990-04-01", name: "Reader" },
      accessToken
    );
    expect(mockUpdateTag).toHaveBeenCalledTimes(1);
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${tenantId}:account`);
  });

  it("sends a reader without a session to sign in before the profile is saved", async () => {
    mockRequirePublicSession.mockRejectedValueOnce(new Error(loginRedirect));
    const { updateProfileAction } = await importActions();

    await expect(updateProfileAction(profileForm())).rejects.toThrow(
      loginRedirect
    );
    expect(mockUpdateMe).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty display name", { name: "  " }, "name_required"],
    [
      "a display name over 100 characters",
      { name: "a".repeat(101) },
      "name_too_long",
    ],
    [
      "a date of birth in the future",
      { birthDate: "2999-01-01" },
      "birth_date_invalid",
    ],
  ])(
    "returns %s to settings with the reason, before the session is read",
    async (_case, values, notice) => {
      const { updateProfileAction } = await importActions();

      await expect(updateProfileAction(profileForm(values))).rejects.toThrow(
        settingsPath(notice)
      );
      expectNothingSent();
    }
  );

  it("returns a malformed tenant ID to settings in the form's language, before the session is read", async () => {
    const { updateProfileAction } = await importActions();

    await expect(
      updateProfileAction(profileForm({ tenantId: "not-a-tenant" }))
    ).rejects.toThrow(noticePath("/en/settings", "invalid"));
    expectNothingSent();
  });

  it("returns a profile the API refused to settings without clearing the account read", async () => {
    mockUpdateMe.mockResolvedValueOnce(null);
    const { updateProfileAction } = await importActions();

    await expect(updateProfileAction(profileForm())).rejects.toThrow(
      settingsPath("profile_update_failed")
    );
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("deleteAccountAction", () => {
  it("deletes the account with the password, signs the reader out, and ends on the sign-in page", async () => {
    const { deleteAccountAction } = await importActions();

    await expect(deleteAccountAction(passwordForm())).rejects.toThrow(
      deletedPath
    );
    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/settings",
      tenantId
    );
    expect(mockDeleteMe).toHaveBeenCalledWith(
      tenantId,
      { password: "correct horse battery staple" },
      accessToken
    );
    expect(mockClearPublicSessionCookie).toHaveBeenCalledTimes(1);
  });

  it("sends a reader without a session to sign in before anything is deleted", async () => {
    mockRequirePublicSession.mockRejectedValueOnce(new Error(loginRedirect));
    const { deleteAccountAction } = await importActions();

    await expect(deleteAccountAction(passwordForm())).rejects.toThrow(
      loginRedirect
    );
    expect(mockDeleteMe).not.toHaveBeenCalled();
    expect(mockClearPublicSessionCookie).not.toHaveBeenCalled();
  });

  it.each([["a missing password", { password: "" }, "password_required"]])(
    "returns %s to settings with the reason, before the session is read",
    async (_case, values, notice) => {
      const { deleteAccountAction } = await importActions();

      await expect(deleteAccountAction(passwordForm(values))).rejects.toThrow(
        settingsPath(notice)
      );
      expectNothingSent();
    }
  );

  it("returns a malformed tenant ID to settings in the form's language, before the session is read", async () => {
    const { deleteAccountAction } = await importActions();

    await expect(
      deleteAccountAction(passwordForm({ tenantId: "not-a-tenant" }))
    ).rejects.toThrow(noticePath("/en/settings", "invalid"));
    expectNothingSent();
  });

  it("refuses a password longer than any the API accepts before the session is read", async () => {
    const { deleteAccountAction } = await importActions();

    await expect(
      deleteAccountAction(passwordForm({ password: "a".repeat(1025) }))
    ).rejects.toThrow(settingsPath("invalid"));
    expectNothingSent();
  });

  it.each([
    ["a deletion the API refused", "failed", "delete_failed"],
    ["a wrong password", "wrong_password", "confirm_wrong_password"],
    [
      "the tenant's last admin",
      "last_tenant_admin",
      "delete_last_tenant_admin",
    ],
  ])(
    "returns %s to settings and keeps the reader signed in",
    async (_case, outcome, notice) => {
      mockDeleteMe.mockResolvedValueOnce(outcome);
      const { deleteAccountAction } = await importActions();

      await expect(deleteAccountAction(passwordForm())).rejects.toThrow(
        settingsPath(notice)
      );
      expect(mockClearPublicSessionCookie).not.toHaveBeenCalled();
    }
  );
});

describe("deleteAccountWithPasskeyAction", () => {
  it("deletes the account with the assertion, signs the reader out, and ends on the sign-in page", async () => {
    const { deleteAccountWithPasskeyAction } = await importActions();

    await expect(deleteAccountWithPasskeyAction(passkeyForm())).rejects.toThrow(
      deletedPath
    );
    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/settings",
      tenantId
    );
    expect(mockDeleteMe).toHaveBeenCalledWith(
      tenantId,
      { passkeyCredential },
      accessToken
    );
    expect(mockClearPublicSessionCookie).toHaveBeenCalledTimes(1);
  });

  it("sends a reader without a session to sign in before anything is deleted", async () => {
    mockRequirePublicSession.mockRejectedValueOnce(new Error(loginRedirect));
    const { deleteAccountWithPasskeyAction } = await importActions();

    await expect(deleteAccountWithPasskeyAction(passkeyForm())).rejects.toThrow(
      loginRedirect
    );
    expect(mockDeleteMe).not.toHaveBeenCalled();
    expect(mockClearPublicSessionCookie).not.toHaveBeenCalled();
  });

  it.each([
    ["without an assertion", { passkeyCredential: "" }],
    [
      "with an assertion larger than any authenticator writes",
      { passkeyCredential: "a".repeat(64 * 1024 + 1) },
    ],
    ["with a malformed tenant ID", { tenantId: "not-a-tenant" }],
  ])(
    "refuses a submission %s in the dialog, before the session is read",
    async (_case, values) => {
      const { deleteAccountWithPasskeyAction } = await importActions();

      await expect(
        deleteAccountWithPasskeyAction(passkeyForm(values))
      ).resolves.toEqual({ message: deleteFailed, ok: false });
      expectNothingSent();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["a deletion the API refused", "failed", deleteFailed],
    ["the tenant's last admin", "last_tenant_admin", lastTenantAdmin],
  ])(
    "keeps %s in the dialog and the reader signed in",
    async (_case, outcome, message) => {
      mockDeleteMe.mockResolvedValueOnce(outcome);
      const { deleteAccountWithPasskeyAction } = await importActions();

      await expect(
        deleteAccountWithPasskeyAction(passkeyForm())
      ).resolves.toEqual({ message, ok: false });
      expect(mockClearPublicSessionCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );
});

describe("a session the API turns away", () => {
  it.each([
    [
      "updateProfileAction",
      (loaded: ActionsModule) => loaded.updateProfileAction(profileForm()),
      mockUpdateMe,
    ],
    [
      "deleteAccountAction",
      (loaded: ActionsModule) => loaded.deleteAccountAction(passwordForm()),
      mockDeleteMe,
    ],
    [
      "deleteAccountWithPasskeyAction",
      (loaded: ActionsModule) =>
        loaded.deleteAccountWithPasskeyAction(passkeyForm()),
      mockDeleteMe,
    ],
  ])(
    "%s sends the reader to sign in and back to the screen",
    async (_name, run, change) => {
      change.mockRejectedValueOnce(endedSessionError());
      await runRealSessionReauthOnce(mockWithPublicSessionReauth);
      const loaded = await importActions();

      await expect(run(loaded)).rejects.toThrow(
        "NEXT_REDIRECT:/login?returnTo=%2Fsettings&reason=session_revoked"
      );
      expect(mockWithPublicSessionReauth).toHaveBeenCalledExactlyOnceWith(
        "en",
        "/settings",
        expect.any(Function),
        tenantId
      );
    }
  );
});
