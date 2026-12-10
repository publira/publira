import { beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/auth", () => ({
  accountCacheTag: (tenantId: string) => `tenant:${tenantId}:account`,
  deleteMe: mockDeleteMe,
  updateMe: mockUpdateMe,
}));

vi.mock("#lib/auth-session", () => ({
  clearPublicSessionCookie: mockClearPublicSessionCookie,
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: <Result>(
    _locale: string,
    _returnTo: string,
    run: () => Promise<Result>
  ) => run(),
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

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

const flashPath = (
  path: string,
  status: "success" | "error",
  message: string
): string =>
  `NEXT_REDIRECT:${path}?${new URLSearchParams({ message, status }).toString()}`;

const settingsPath = (status: "success" | "error", message: string): string =>
  flashPath("/settings", status, message);

const deletedPath = flashPath(
  "/login",
  "success",
  "Your account has been deleted. Thank you for using the site."
);

const deleteFailed =
  "Could not delete your account. Please check what you entered.";

const lastTenantAdmin =
  "This account is the last tenant admin of this site, so it cannot be deleted. Make another member a tenant admin first.";

const tenantMissing = "Tenant ID not found. Check the URL and try again.";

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
      settingsPath("success", "Your profile has been updated.")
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
    ["an empty display name", { name: "  " }, "Enter a display name."],
    [
      "a display name over 100 characters",
      { name: "a".repeat(101) },
      "Use 100 characters or fewer for the display name.",
    ],
    [
      "a date of birth in the future",
      { birthDate: "2999-01-01" },
      "Enter your date of birth as a past calendar date.",
    ],
    ["a malformed tenant ID", { tenantId: "not-a-tenant" }, tenantMissing],
  ])(
    "returns %s to settings with the reason, before the session is read",
    async (_case, values, message) => {
      const { updateProfileAction } = await importActions();

      await expect(updateProfileAction(profileForm(values))).rejects.toThrow(
        settingsPath("error", message)
      );
      expectNothingSent();
    }
  );

  it("returns a profile the API refused to settings without clearing the account read", async () => {
    mockUpdateMe.mockResolvedValueOnce(null);
    const { updateProfileAction } = await importActions();

    await expect(updateProfileAction(profileForm())).rejects.toThrow(
      settingsPath(
        "error",
        "Could not update your profile. Please try again later."
      )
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

  it.each([
    ["a missing password", { password: "" }, "Enter your password."],
    ["a malformed tenant ID", { tenantId: "not-a-tenant" }, tenantMissing],
  ])(
    "returns %s to settings with the reason, before the session is read",
    async (_case, values, message) => {
      const { deleteAccountAction } = await importActions();

      await expect(deleteAccountAction(passwordForm(values))).rejects.toThrow(
        settingsPath("error", message)
      );
      expectNothingSent();
    }
  );

  it("refuses a password longer than any the API accepts before the session is read", async () => {
    const { deleteAccountAction } = await importActions();

    await expect(
      deleteAccountAction(passwordForm({ password: "a".repeat(1025) }))
    ).rejects.toThrow(/^NEXT_REDIRECT:\/settings\?message=.+&status=error$/u);
    expectNothingSent();
  });

  it.each([
    ["a deletion the API refused", "failed", deleteFailed],
    ["the tenant's last admin", "last_tenant_admin", lastTenantAdmin],
  ])(
    "returns %s to settings and keeps the reader signed in",
    async (_case, outcome, message) => {
      mockDeleteMe.mockResolvedValueOnce(outcome);
      const { deleteAccountAction } = await importActions();

      await expect(deleteAccountAction(passwordForm())).rejects.toThrow(
        settingsPath("error", message)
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
