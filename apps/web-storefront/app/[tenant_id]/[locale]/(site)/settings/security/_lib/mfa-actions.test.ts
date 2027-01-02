import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";
import { getMessagesFor } from "#lib/messages";
import type * as MfaModule from "#lib/mfa";

const {
  mockAssertSameOrigin,
  mockConfirmMyMfaEnrollment,
  mockDisableMyMfa,
  mockRedirect,
  mockRefresh,
  mockRegenerateMyMfaRecoveryCodes,
  mockRequirePublicSession,
  mockSendToProvider,
  mockStartMyMfaEnrollment,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockConfirmMyMfaEnrollment: vi.fn(),
  mockDisableMyMfa: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockRefresh: vi.fn(),
  mockRegenerateMyMfaRecoveryCodes: vi.fn(),
  mockRequirePublicSession: vi.fn(),
  mockSendToProvider: vi.fn(),
  mockStartMyMfaEnrollment: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/cache", () => ({ refresh: mockRefresh }));

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/mfa", async (importOriginal) => ({
  ...(await importOriginal<typeof MfaModule>()),
  confirmMyMfaEnrollment: mockConfirmMyMfaEnrollment,
  disableMyMfa: mockDisableMyMfa,
  regenerateMyMfaRecoveryCodes: mockRegenerateMyMfaRecoveryCodes,
  startMyMfaEnrollment: mockStartMyMfaEnrollment,
}));

vi.mock("#lib/auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/social-sign-in-start", () => ({
  sendToProvider: mockSendToProvider,
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

vi.mock("#lib/tenant", () => ({ getTenantDefaultLocale: () => "en" }));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const accessToken = "session-token";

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

/** The notice the Action put on the `/settings/security` redirect it took. */
const lastNotice = () => {
  const path = mockRedirect.mock.calls.at(-1)?.[0] ?? "";
  const params = new URLSearchParams(path.slice(path.indexOf("?")));

  return {
    notice: params.get("notice"),
    path: path.slice(0, path.indexOf("?")),
  };
};

const actions = () => import("./mfa-actions");

type ActionsModule = Awaited<ReturnType<typeof actions>>;

describe("multi-factor authentication under Security", () => {
  beforeEach(() => {
    mockRequirePublicSession.mockResolvedValue(accessToken);
  });

  it("starts an enrollment with the code to scan and the key to type", async () => {
    const { startMfaEnrollmentAction } = await actions();
    mockStartMyMfaEnrollment.mockResolvedValueOnce({
      ok: true,
      otpauthUri: "otpauth://totp/Site:reader%40example.com?secret=ABCDEF",
      secret: "ABCDEF",
    });

    const state = await startMfaEnrollmentAction(null, form({}));

    expect(state).toMatchObject({ message: "", ok: true, secret: "ABCDEF" });
    expect(state?.ok && state.qr.size).toBeGreaterThan(0);
    expect(mockStartMyMfaEnrollment).toHaveBeenCalledWith(
      tenantId,
      accessToken
    );
  });

  it("sends a member of staff with a console passkey to the console", async () => {
    const { startMfaEnrollmentAction } = await actions();
    const t = await getMessagesFor("en");
    mockStartMyMfaEnrollment.mockResolvedValueOnce({
      error: new ConnectError("console", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "MFA_SET_UP_IN_CONSOLE" },
        },
      ]),
      ok: false,
    });

    await expect(startMfaEnrollmentAction(null, form({}))).resolves.toEqual({
      message: t("storefront.settings.errors.mfa_set_up_in_console"),
      ok: false,
    });
  });

  it("says turning it on failed for any other refusal to start", async () => {
    const { startMfaEnrollmentAction } = await actions();
    const t = await getMessagesFor("en");
    mockStartMyMfaEnrollment.mockResolvedValueOnce({
      error: new ConnectError("refused", Code.FailedPrecondition),
      ok: false,
    });

    await expect(startMfaEnrollmentAction(null, form({}))).resolves.toEqual({
      message: t("storefront.settings.mfa_enable_failed"),
      ok: false,
    });
  });

  it("turns it on with a code and answers the recovery codes once", async () => {
    const { confirmMfaEnrollmentAction } = await actions();
    const t = await getMessagesFor("en");
    mockConfirmMyMfaEnrollment.mockResolvedValueOnce({
      ok: true,
      recoveryCodes: ["aaaaa-11111"],
    });

    await expect(
      confirmMfaEnrollmentAction(null, form({ code: " 123456 " }))
    ).resolves.toEqual({
      message: t("storefront.settings.mfa_enabled"),
      ok: true,
      recoveryCodes: ["aaaaa-11111"],
    });
    expect(mockConfirmMyMfaEnrollment).toHaveBeenCalledWith(
      tenantId,
      "123456",
      accessToken
    );
    expect(mockRefresh).toHaveBeenCalled();
  });

  it("stays on the confirm step on a wrong code", async () => {
    const { confirmMfaEnrollmentAction } = await actions();
    const t = await getMessagesFor("en");
    mockConfirmMyMfaEnrollment.mockResolvedValueOnce({
      code: "invalid_code",
      ok: false,
    });

    await expect(
      confirmMfaEnrollmentAction(null, form({ code: "000000" }))
    ).resolves.toEqual({
      message: t("storefront.auth.two_step.errors.invalid_code"),
      ok: false,
    });
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("regenerates the recovery codes with a code from the authenticator", async () => {
    const { regenerateMfaRecoveryCodesAction } = await actions();
    const t = await getMessagesFor("en");
    mockRegenerateMyMfaRecoveryCodes.mockResolvedValueOnce({
      ok: true,
      recoveryCodes: ["ccccc-33333"],
    });

    await expect(
      regenerateMfaRecoveryCodesAction(null, form({ code: "123456" }))
    ).resolves.toEqual({
      message: t("storefront.settings.mfa_regenerated"),
      ok: true,
      recoveryCodes: ["ccccc-33333"],
    });
  });

  it("keeps the recovery codes on a wrong code from the authenticator", async () => {
    const { regenerateMfaRecoveryCodesAction } = await actions();
    const t = await getMessagesFor("en");
    mockRegenerateMyMfaRecoveryCodes.mockResolvedValueOnce({
      code: "invalid_code",
      ok: false,
    });

    await expect(
      regenerateMfaRecoveryCodesAction(null, form({ code: "000000" }))
    ).resolves.toEqual({
      message: t("storefront.auth.two_step.errors.invalid_code"),
      ok: false,
    });
    expect(mockRegenerateMyMfaRecoveryCodes).toHaveBeenCalledWith(
      tenantId,
      "000000",
      accessToken
    );
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("turns it off with the password and a code, back on Security", async () => {
    const { disableMfaAction } = await actions();
    mockDisableMyMfa.mockResolvedValueOnce({ ok: true });

    await expect(
      disableMfaAction(null, form({ code: "abcde-12345", password: "pw" }))
    ).rejects.toThrow("NEXT_REDIRECT:");
    expect(mockDisableMyMfa).toHaveBeenCalledWith(
      tenantId,
      "abcde-12345",
      { password: "pw" },
      accessToken
    );
    expect(lastNotice()).toEqual({
      notice: "mfa_disabled",
      path: "/settings/security",
    });
  });

  it("says the password is wrong", async () => {
    const { disableMfaAction } = await actions();
    const t = await getMessagesFor("en");
    mockDisableMyMfa.mockResolvedValueOnce({
      error: new ConnectError("password", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "password" }] },
        },
      ]),
      ok: false,
    });

    await expect(
      disableMfaAction(null, form({ code: "123456", password: "wrong" }))
    ).resolves.toEqual({
      message: t("storefront.settings.errors.mfa_disable_wrong_password"),
      ok: false,
    });
  });

  it("sends a tenant admin the tenant requires it of to the console", async () => {
    const { disableMfaAction } = await actions();
    const t = await getMessagesFor("en");
    mockDisableMyMfa.mockResolvedValueOnce({
      error: new ConnectError("required", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "MFA_LAST_REQUIRED_FACTOR" },
        },
      ]),
      ok: false,
    });

    await expect(
      disableMfaAction(null, form({ code: "123456", password: "pw" }))
    ).resolves.toEqual({
      message: t("storefront.settings.errors.mfa_disable_in_console"),
      ok: false,
    });
  });

  it("turns it off with a passkey for an account without a password", async () => {
    const { disableMfaWithPasskeyAction } = await actions();
    mockDisableMyMfa.mockResolvedValueOnce({ ok: true });

    await expect(
      disableMfaWithPasskeyAction(
        form({ code: "123456", passkeyCredential: '{"id":"cred"}' })
      )
    ).rejects.toThrow("NEXT_REDIRECT:");
    expect(mockDisableMyMfa).toHaveBeenCalledWith(
      tenantId,
      "123456",
      { passkeyCredential: '{"id":"cred"}' },
      accessToken
    );
    expect(lastNotice()).toEqual({
      notice: "mfa_disabled",
      path: "/settings/security",
    });
  });

  it("sends a provider confirmation to the provider with the code to turn it off", async () => {
    const { disableMfaWithProviderAction } = await actions();

    await disableMfaWithProviderAction(
      form({ code: " abcde-12345 ", provider: "google" })
    );

    expect(mockSendToProvider).toHaveBeenCalledWith({
      accessToken,
      tenantId,
      intent: "mfa_disable",
      locale: "en",
      mfaCode: "abcde-12345",
      provider: "google",
      returnTo: "/settings/security",
    });
    expect(mockDisableMyMfa).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("turns away a provider confirmation that names no tenant, without looking one up", async () => {
    const { disableMfaWithProviderAction } = await actions();

    await expect(
      disableMfaWithProviderAction(
        form({ code: "123456", provider: "google", tenantId: "not-a-tenant" })
      )
    ).resolves.toBeUndefined();
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockSendToProvider).not.toHaveBeenCalled();
  });

  it("returns a provider confirmation without a code to Security", async () => {
    const { disableMfaWithProviderAction } = await actions();

    await expect(
      disableMfaWithProviderAction(form({ code: "", provider: "google" }))
    ).rejects.toThrow("NEXT_REDIRECT:");
    expect(lastNotice()).toEqual({
      notice: "mfa_disable_failed",
      path: "/settings/security",
    });
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockSendToProvider).not.toHaveBeenCalled();
  });

  it("asks for another passkey confirmation after a wrong code", async () => {
    const { disableMfaWithPasskeyAction } = await actions();
    const t = await getMessagesFor("en");
    mockDisableMyMfa.mockResolvedValueOnce({ code: "locked", ok: false });

    await expect(
      disableMfaWithPasskeyAction(
        form({ code: "123456", passkeyCredential: '{"id":"cred"}' })
      )
    ).resolves.toEqual({
      message: t("storefront.auth.two_step.errors.locked"),
      ok: false,
    });
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    mockRequirePublicSession.mockResolvedValue(accessToken);
    mockStartMyMfaEnrollment.mockResolvedValue({
      ok: true,
      otpauthUri: "otpauth://totp/Site:reader%40example.com?secret=ABCDEF",
      secret: "ABCDEF",
    });
    mockConfirmMyMfaEnrollment.mockResolvedValue({
      ok: true,
      recoveryCodes: ["aaaaa-11111"],
    });
    mockRegenerateMyMfaRecoveryCodes.mockResolvedValue({
      ok: true,
      recoveryCodes: ["ccccc-33333"],
    });
    mockDisableMyMfa.mockResolvedValue({ ok: true });
  });

  it.each([
    [
      "startMfaEnrollmentAction",
      (loaded: ActionsModule) =>
        loaded.startMfaEnrollmentAction(null, form({})),
    ],
    [
      "confirmMfaEnrollmentAction",
      (loaded: ActionsModule) =>
        loaded.confirmMfaEnrollmentAction(null, form({ code: "123456" })),
    ],
    [
      "regenerateMfaRecoveryCodesAction",
      (loaded: ActionsModule) =>
        loaded.regenerateMfaRecoveryCodesAction(null, form({ code: "123456" })),
    ],
    [
      "disableMfaAction",
      (loaded: ActionsModule) =>
        loaded.disableMfaAction(null, form({ code: "123456", password: "pw" })),
    ],
    [
      "disableMfaWithPasskeyAction",
      (loaded: ActionsModule) =>
        loaded.disableMfaWithPasskeyAction(
          form({ code: "123456", passkeyCredential: '{"id":"cred"}' })
        ),
    ],
    [
      "disableMfaWithProviderAction",
      (loaded: ActionsModule) =>
        loaded.disableMfaWithProviderAction(
          form({ code: "123456", provider: "google" })
        ),
    ],
  ])("%s is refused before anything is sent", async (_name, run) => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );
    const loaded = await actions();

    await expect(run(loaded)).rejects.toThrow("cross-origin request");
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockStartMyMfaEnrollment).not.toHaveBeenCalled();
    expect(mockConfirmMyMfaEnrollment).not.toHaveBeenCalled();
    expect(mockRegenerateMyMfaRecoveryCodes).not.toHaveBeenCalled();
    expect(mockDisableMyMfa).not.toHaveBeenCalled();
    expect(mockSendToProvider).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("a session the API turns away", () => {
  it.each([
    [
      "startMfaEnrollmentAction",
      (loaded: ActionsModule) =>
        loaded.startMfaEnrollmentAction(null, form({})),
      mockStartMyMfaEnrollment,
    ],
    [
      "confirmMfaEnrollmentAction",
      (loaded: ActionsModule) =>
        loaded.confirmMfaEnrollmentAction(null, form({ code: "123456" })),
      mockConfirmMyMfaEnrollment,
    ],
    [
      "regenerateMfaRecoveryCodesAction",
      (loaded: ActionsModule) =>
        loaded.regenerateMfaRecoveryCodesAction(null, form({ code: "123456" })),
      mockRegenerateMyMfaRecoveryCodes,
    ],
    [
      "disableMfaAction",
      (loaded: ActionsModule) =>
        loaded.disableMfaAction(null, form({ code: "123456", password: "pw" })),
      mockDisableMyMfa,
    ],
    [
      "disableMfaWithPasskeyAction",
      (loaded: ActionsModule) =>
        loaded.disableMfaWithPasskeyAction(
          form({ code: "123456", passkeyCredential: '{"id":"cred"}' })
        ),
      mockDisableMyMfa,
    ],
  ])(
    "%s sends the reader to sign in and back to the screen",
    async (_name, run, change) => {
      change.mockRejectedValueOnce(endedSessionError());
      await runRealSessionReauthOnce(mockWithPublicSessionReauth);
      const loaded = await actions();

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
