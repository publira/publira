import {
  BadRequestSchema,
  Code,
  ConnectError,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockChangePublicPassword,
  mockRedirect,
  mockRequestPublicEmailChange,
  mockRequirePublicSession,
  mockSendToProvider,
  mockUnlinkMyIdentity,
  mockWritePublicSessionCookie,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockChangePublicPassword: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockRequestPublicEmailChange: vi.fn(),
  mockRequirePublicSession: vi.fn(),
  mockSendToProvider: vi.fn(),
  mockUnlinkMyIdentity: vi.fn(),
  mockWritePublicSessionCookie: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("#lib/auth", () => ({
  changePublicPassword: mockChangePublicPassword,
  requestPublicEmailChange: mockRequestPublicEmailChange,
  unlinkMyIdentity: mockUnlinkMyIdentity,
}));

vi.mock("#lib/auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("#lib/session-cookie", () => ({
  writePublicSessionCookie: mockWritePublicSessionCookie,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/social-sign-in-start", () => ({
  sendToProvider: mockSendToProvider,
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

vi.mock("#lib/tenant", () => ({
  getTenantDefaultLocale: () => "en",
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const accessToken = "session-token";
const currentPassword = "current-pass";
const newPassword = "new-pass";

/**
 * What `changePublicPassword` answers with. The Action never reads the session
 * it hands back — it forwards it to the cookie writer — so the expiry a real
 * one carries is left out and the assertion is on identity.
 */
const REPLACEMENT_SESSION = { accessToken: "replacement-token" };

const changePasswordForm = (
  overrides: Record<string, string> = {}
): FormData => {
  const data = new FormData();

  const values = {
    confirmPassword: newPassword,
    currentPassword,
    locale: "en",
    newPassword,
    tenantId,
    ...overrides,
  };

  for (const [name, value] of Object.entries(values)) {
    data.set(name, value);
  }

  return data;
};

/** The notice the Action put on the `/settings/security` redirect it took. */
const lastNotice = (): string => {
  const path = mockRedirect.mock.calls.at(-1)?.[0] ?? "";

  return new URLSearchParams(path.slice(path.indexOf("?"))).get("notice") ?? "";
};

const importActions = () => import("./actions");

type ActionsModule = Awaited<ReturnType<typeof importActions>>;

describe("changePasswordAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockRequirePublicSession.mockResolvedValue(accessToken);
  });

  it("re-seals the session cookie with the token the change hands back", async () => {
    mockChangePublicPassword.mockResolvedValueOnce({
      ok: true,
      session: REPLACEMENT_SESSION,
    });

    const { changePasswordAction } = await importActions();
    await expect(changePasswordAction(changePasswordForm())).rejects.toThrow(
      /NEXT_REDIRECT/u
    );

    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockChangePublicPassword).toHaveBeenCalledWith(
      tenantId,
      currentPassword,
      newPassword,
      accessToken
    );
    expect(mockWritePublicSessionCookie).toHaveBeenCalledWith(
      REPLACEMENT_SESSION,
      tenantId
    );
    expect(lastNotice()).toBe("password_changed");
  });

  it("reports a rejected change without touching the session cookie", async () => {
    mockChangePublicPassword.mockResolvedValueOnce({ ok: false });

    const { changePasswordAction } = await importActions();
    await expect(changePasswordAction(changePasswordForm())).rejects.toThrow(
      /NEXT_REDIRECT/u
    );

    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
    expect(lastNotice()).toBe("password_change_failed");
  });

  it("says the current password was wrong", async () => {
    mockChangePublicPassword.mockResolvedValueOnce({
      ok: false,
      wrongPassword: true,
    });

    const { changePasswordAction } = await importActions();
    await expect(changePasswordAction(changePasswordForm())).rejects.toThrow(
      /NEXT_REDIRECT/u
    );

    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
    expect(lastNotice()).toBe("confirm_wrong_password");
  });

  it.each([
    ["too_short", "password_too_short"],
    ["too_long", "password_too_long"],
  ] as const)(
    "says why the API refused the new password (%s)",
    async (passwordRefusal, notice) => {
      mockChangePublicPassword.mockResolvedValueOnce({
        ok: false,
        passwordRefusal,
      });

      const { changePasswordAction } = await importActions();
      await expect(changePasswordAction(changePasswordForm())).rejects.toThrow(
        /NEXT_REDIRECT/u
      );

      expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
      expect(lastNotice()).toBe(notice);
    }
  );

  it.each([
    ["under the minimum", "short12", "password_too_short"],
    ["over the maximum", "a".repeat(73), "password_too_long"],
  ])(
    "refuses a new password %s before it reaches the API",
    async (_case, password, notice) => {
      const { changePasswordAction } = await importActions();
      await expect(
        changePasswordAction(
          changePasswordForm({
            confirmPassword: password,
            newPassword: password,
          })
        )
      ).rejects.toThrow(/NEXT_REDIRECT/u);

      expect(mockChangePublicPassword).not.toHaveBeenCalled();
      expect(lastNotice()).toBe(notice);
    }
  );

  it("refuses a confirmation that does not match the new password", async () => {
    const { changePasswordAction } = await importActions();
    await expect(
      changePasswordAction(
        changePasswordForm({ confirmPassword: "typed-something-else" })
      )
    ).rejects.toThrow(/NEXT_REDIRECT/u);

    expect(mockChangePublicPassword).not.toHaveBeenCalled();
    expect(lastNotice()).toBe("password_mismatch");
  });

  it("refuses a new password equal to the current one", async () => {
    const { changePasswordAction } = await importActions();
    await expect(
      changePasswordAction(
        changePasswordForm({
          confirmPassword: currentPassword,
          newPassword: currentPassword,
        })
      )
    ).rejects.toThrow(/NEXT_REDIRECT/u);

    expect(mockChangePublicPassword).not.toHaveBeenCalled();
    expect(lastNotice()).toBe("password_unchanged");
  });

  it("rejects an empty submission before it reaches the session", async () => {
    const { changePasswordAction } = await importActions();
    await expect(
      changePasswordAction(
        changePasswordForm({
          confirmPassword: "",
          currentPassword: "",
          newPassword: "",
        })
      )
    ).rejects.toThrow(/NEXT_REDIRECT/u);

    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockChangePublicPassword).not.toHaveBeenCalled();
    expect(lastNotice()).toBe("password_required");
  });
});

/** A link or unlink row's form, which names the provider and nothing else. */
const providerForm = (provider = "google"): FormData => {
  const data = new FormData();
  data.set("locale", "en");
  data.set("provider", provider);
  data.set("tenantId", tenantId);

  return data;
};

describe("linkIdentityAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePublicSession.mockResolvedValue(accessToken);
  });

  it("sends the reader to the provider with the session to link to", async () => {
    const { linkIdentityAction } = await importActions();

    await linkIdentityAction(providerForm("apple"));

    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/settings/security",
      tenantId
    );
    expect(mockSendToProvider).toHaveBeenCalledWith({
      accessToken,
      tenantId,
      intent: "link",
      locale: "en",
      provider: "apple",
      returnTo: "/settings/security",
    });
  });

  it("refuses a provider the site does not know", async () => {
    const { linkIdentityAction } = await importActions();

    await expect(linkIdentityAction(providerForm("github"))).rejects.toThrow(
      /NEXT_REDIRECT/u
    );

    expect(mockSendToProvider).not.toHaveBeenCalled();
    expect(lastNotice()).toBe("linked_account_link_failed");
  });
});

/** A row's unlink form, with the confirmation its dialog adds. */
const unlinkForm = (fields: Record<string, string>): FormData => {
  const data = providerForm();

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

describe("unlinkIdentityAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePublicSession.mockResolvedValue(accessToken);
  });

  it("unlinks the provider with the password the dialog asked for, and says so", async () => {
    mockUnlinkMyIdentity.mockResolvedValueOnce({ ok: true });
    const { unlinkIdentityAction } = await import("./actions");

    await expect(
      unlinkIdentityAction(null, unlinkForm({ password: currentPassword }))
    ).rejects.toThrow("NEXT_REDIRECT");

    expect(mockUnlinkMyIdentity).toHaveBeenCalledWith(
      tenantId,
      "google",
      { password: currentPassword },
      accessToken
    );
    expect(lastNotice()).toBe("linked_account_unlinked");
  });

  it("keeps the dialog open on a wrong password", async () => {
    mockUnlinkMyIdentity.mockResolvedValueOnce({
      error: new ConnectError(
        "invalid password",
        Code.InvalidArgument,
        undefined,
        [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field: "password" }] },
          },
        ]
      ),
      ok: false,
    });
    const { unlinkIdentityAction } = await import("./actions");

    await expect(
      unlinkIdentityAction(null, unlinkForm({ password: "not-it" }))
    ).resolves.toEqual({ message: "The password is incorrect.", ok: false });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("explains why the last way in stays linked", async () => {
    mockUnlinkMyIdentity.mockResolvedValueOnce({
      error: new ConnectError("last", Code.FailedPrecondition),
      ok: false,
    });
    const { unlinkIdentityWithPasskeyAction } = await import("./actions");

    await expect(
      unlinkIdentityWithPasskeyAction(
        unlinkForm({ passkeyCredential: '{"id":"credential"}' })
      )
    ).resolves.toEqual({
      message:
        "Your account has no password or passkey, so the last linked account stays linked.",
      ok: false,
    });
    expect(mockUnlinkMyIdentity).toHaveBeenCalledWith(
      tenantId,
      "google",
      { passkeyCredential: '{"id":"credential"}' },
      accessToken
    );
  });

  it("refuses an unlink the form did not confirm", async () => {
    const { unlinkIdentityAction } = await import("./actions");

    await expect(
      unlinkIdentityAction(null, providerForm())
    ).resolves.toMatchObject({ ok: false });
    expect(mockUnlinkMyIdentity).not.toHaveBeenCalled();
  });

  it("refuses a provider the site does not know", async () => {
    const { unlinkIdentityAction } = await import("./actions");

    await expect(
      unlinkIdentityAction(
        null,
        (() => {
          const data = providerForm("github");
          data.set("password", currentPassword);

          return data;
        })()
      )
    ).resolves.toMatchObject({ ok: false });
    expect(mockUnlinkMyIdentity).not.toHaveBeenCalled();
  });
});

describe("unlinkIdentityWithProviderAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePublicSession.mockResolvedValue(accessToken);
  });

  it("turns a form that names no tenant away without looking one up", async () => {
    const { unlinkIdentityWithProviderAction } = await import("./actions");
    const data = providerForm("google");
    data.set("tenantId", "not-a-tenant");

    await expect(
      unlinkIdentityWithProviderAction(data)
    ).resolves.toBeUndefined();
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(mockSendToProvider).not.toHaveBeenCalled();
  });

  it("sends the reader to the provider they confirm with, with the one to unlink waiting", async () => {
    const { unlinkIdentityWithProviderAction } = await import("./actions");
    const data = providerForm("google");
    data.set("confirmationProvider", "apple");

    await unlinkIdentityWithProviderAction(data);

    expect(mockSendToProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken,
        tenantId,
        intent: "identity_unlink",
        provider: "apple",
        target: "google",
      })
    );
  });
});

const emailChangeForm = (overrides: Record<string, string> = {}): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    currentEmail: "reader@example.com",
    locale: "en",
    newEmail: "moved@example.com",
    tenantId,
    ...overrides,
  })) {
    data.set(name, value);
  }

  return data;
};

describe("requestEmailChangeAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePublicSession.mockResolvedValue(accessToken);
  });

  it("confirms the change with the account's password", async () => {
    mockRequestPublicEmailChange.mockResolvedValueOnce({ ok: true });
    const { requestEmailChangeAction } = await importActions();

    await expect(
      requestEmailChangeAction(emailChangeForm({ currentPassword }))
    ).rejects.toThrow(/NEXT_REDIRECT/u);

    expect(mockRequestPublicEmailChange).toHaveBeenCalledWith(
      tenantId,
      "reader@example.com",
      "moved@example.com",
      { password: currentPassword },
      accessToken
    );
    expect(lastNotice()).toBe("email_change_requested");
  });

  it("says the tenant refuses the new address", async () => {
    mockRequestPublicEmailChange.mockResolvedValueOnce({
      emailRefusal: "disposable_domain",
      ok: false,
    });
    const { requestEmailChangeAction } = await importActions();

    await expect(
      requestEmailChangeAction(emailChangeForm({ currentPassword }))
    ).rejects.toThrow(/NEXT_REDIRECT/u);

    expect(lastNotice()).toBe("email_disposable_domain");
  });

  it("says the current password was wrong", async () => {
    mockRequestPublicEmailChange.mockResolvedValueOnce({
      ok: false,
      wrongPassword: true,
    });
    const { requestEmailChangeAction } = await importActions();

    await expect(
      requestEmailChangeAction(emailChangeForm({ currentPassword }))
    ).rejects.toThrow(/NEXT_REDIRECT/u);

    expect(lastNotice()).toBe("confirm_wrong_password");
  });

  it("keeps the general failure for a refusal of neither the address nor the password", async () => {
    mockRequestPublicEmailChange.mockResolvedValueOnce({ ok: false });
    const { requestEmailChangeAction } = await importActions();

    await expect(
      requestEmailChangeAction(emailChangeForm({ currentPassword }))
    ).rejects.toThrow(/NEXT_REDIRECT/u);

    expect(lastNotice()).toBe("email_change_failed");
  });
});

describe("confirmEmailChangeWithProviderAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePublicSession.mockResolvedValue(accessToken);
  });

  it("sends the reader to the provider with the addresses and the session", async () => {
    const { confirmEmailChangeWithProviderAction } = await importActions();

    await confirmEmailChangeWithProviderAction(
      emailChangeForm({ provider: "google" })
    );

    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockSendToProvider).toHaveBeenCalledWith({
      accessToken,
      tenantId,
      emailChange: {
        currentEmail: "reader@example.com",
        newEmail: "moved@example.com",
      },
      intent: "email_change",
      locale: "en",
      provider: "google",
      returnTo: "/settings/security",
    });
    expect(mockRequestPublicEmailChange).not.toHaveBeenCalled();
  });

  it("refuses an address it cannot send to before the reader leaves the site", async () => {
    const { confirmEmailChangeWithProviderAction } = await importActions();

    await expect(
      confirmEmailChangeWithProviderAction(
        emailChangeForm({ newEmail: "not-an-address", provider: "google" })
      )
    ).rejects.toThrow(/NEXT_REDIRECT/u);

    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockSendToProvider).not.toHaveBeenCalled();
    expect(lastNotice()).toBe("email_invalid");
  });

  it("refuses a provider the site does not know", async () => {
    const { confirmEmailChangeWithProviderAction } = await importActions();

    await expect(
      confirmEmailChangeWithProviderAction(
        emailChangeForm({ provider: "github" })
      )
    ).rejects.toThrow(/NEXT_REDIRECT/u);

    expect(mockSendToProvider).not.toHaveBeenCalled();
    expect(lastNotice()).toBe("invalid");
  });
});

describe("requestEmailChangeWithPasskeyAction", () => {
  const passkeyCredential = '{"id":"credential","type":"public-key"}';

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePublicSession.mockResolvedValue(accessToken);
  });

  it("asks for the change with the assertion and reports it on the page", async () => {
    mockRequestPublicEmailChange.mockResolvedValueOnce({ ok: true });
    const { requestEmailChangeWithPasskeyAction } = await importActions();

    await expect(
      requestEmailChangeWithPasskeyAction(
        emailChangeForm({ passkeyCredential })
      )
    ).rejects.toThrow(/NEXT_REDIRECT/u);

    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockRequestPublicEmailChange).toHaveBeenCalledWith(
      tenantId,
      "reader@example.com",
      "moved@example.com",
      { passkeyCredential },
      accessToken
    );
    expect(lastNotice()).toBe("email_change_requested");
  });

  it("keeps a refused change on the form, with the addresses still typed", async () => {
    mockRequestPublicEmailChange.mockResolvedValueOnce({ ok: false });
    const { requestEmailChangeWithPasskeyAction } = await importActions();

    await expect(
      requestEmailChangeWithPasskeyAction(
        emailChangeForm({ passkeyCredential })
      )
    ).resolves.toEqual({
      message:
        "Could not request the email change. Please check what you entered.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a submission without an assertion before it reaches the session", async () => {
    const { requestEmailChangeWithPasskeyAction } = await importActions();

    const state = await requestEmailChangeWithPasskeyAction(emailChangeForm());

    expect(state?.ok).toBe(false);
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockRequestPublicEmailChange).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  const passkeyCredential = '{"id":"credential","type":"public-key"}';

  beforeEach(() => {
    vi.clearAllMocks();
    mockRequirePublicSession.mockResolvedValue(accessToken);
    mockChangePublicPassword.mockResolvedValue(REPLACEMENT_SESSION);
    mockRequestPublicEmailChange.mockResolvedValue({ ok: true });
    mockUnlinkMyIdentity.mockResolvedValue({ ok: true });
  });

  it.each([
    [
      "requestEmailChangeAction",
      (loaded: ActionsModule) =>
        loaded.requestEmailChangeAction(emailChangeForm({ currentPassword })),
    ],
    [
      "confirmEmailChangeWithProviderAction",
      (loaded: ActionsModule) =>
        loaded.confirmEmailChangeWithProviderAction(
          emailChangeForm({ provider: "google" })
        ),
    ],
    [
      "requestEmailChangeWithPasskeyAction",
      (loaded: ActionsModule) =>
        loaded.requestEmailChangeWithPasskeyAction(
          emailChangeForm({ passkeyCredential })
        ),
    ],
    [
      "changePasswordAction",
      (loaded: ActionsModule) =>
        loaded.changePasswordAction(changePasswordForm()),
    ],
    [
      "linkIdentityAction",
      (loaded: ActionsModule) => loaded.linkIdentityAction(providerForm()),
    ],
    [
      "unlinkIdentityAction",
      (loaded: ActionsModule) =>
        loaded.unlinkIdentityAction(
          null,
          unlinkForm({ password: currentPassword })
        ),
    ],
    [
      "unlinkIdentityWithPasskeyAction",
      (loaded: ActionsModule) =>
        loaded.unlinkIdentityWithPasskeyAction(
          unlinkForm({ passkeyCredential })
        ),
    ],
    [
      "unlinkIdentityWithProviderAction",
      (loaded: ActionsModule) =>
        loaded.unlinkIdentityWithProviderAction(
          unlinkForm({ confirmationProvider: "apple" })
        ),
    ],
  ])("%s is refused before anything is sent", async (_name, run) => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );
    const loaded = await importActions();

    await expect(run(loaded)).rejects.toThrow("cross-origin request");
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockChangePublicPassword).not.toHaveBeenCalled();
    expect(mockRequestPublicEmailChange).not.toHaveBeenCalled();
    expect(mockUnlinkMyIdentity).not.toHaveBeenCalled();
    expect(mockSendToProvider).not.toHaveBeenCalled();
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("a session the API turns away", () => {
  it.each([
    [
      "requestEmailChangeAction",
      (loaded: ActionsModule) =>
        loaded.requestEmailChangeAction(emailChangeForm({ currentPassword })),
      mockRequestPublicEmailChange,
    ],
    [
      "requestEmailChangeWithPasskeyAction",
      (loaded: ActionsModule) =>
        loaded.requestEmailChangeWithPasskeyAction(
          emailChangeForm({ passkeyCredential: '{"id":"credential"}' })
        ),
      mockRequestPublicEmailChange,
    ],
    [
      "changePasswordAction",
      (loaded: ActionsModule) =>
        loaded.changePasswordAction(changePasswordForm()),
      mockChangePublicPassword,
    ],
    [
      "unlinkIdentityAction",
      (loaded: ActionsModule) =>
        loaded.unlinkIdentityAction(
          null,
          unlinkForm({ password: currentPassword })
        ),
      mockUnlinkMyIdentity,
    ],
    [
      "unlinkIdentityWithPasskeyAction",
      (loaded: ActionsModule) =>
        loaded.unlinkIdentityWithPasskeyAction(
          unlinkForm({ passkeyCredential: '{"id":"credential"}' })
        ),
      mockUnlinkMyIdentity,
    ],
  ])(
    "%s sends the reader to sign in and back to the screen",
    async (_name, run, change) => {
      change.mockRejectedValueOnce(endedSessionError());
      await runRealSessionReauthOnce(mockWithPublicSessionReauth);
      const loaded = await importActions();

      await expect(run(loaded)).rejects.toThrow(
        "NEXT_REDIRECT:/login?returnTo=%2Fsettings%2Fsecurity&reason=session_revoked"
      );
      expect(mockWithPublicSessionReauth).toHaveBeenCalledExactlyOnceWith(
        "en",
        "/settings/security",
        expect.any(Function),
        tenantId
      );
    }
  );
});
