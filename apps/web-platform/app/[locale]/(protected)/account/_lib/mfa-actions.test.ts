import { beforeEach, describe, expect, it, vi } from "vitest";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import type * as LocaleModule from "#lib/locale";
import { getMessagesFor } from "#lib/messages";

const {
  mockAssertSameOrigin,
  mockConfirmPlatformMfaEnrollment,
  mockDisablePlatformMfa,
  mockRegeneratePlatformMfaRecoveryCodes,
  mockStartPlatformMfaEnrollment,
  mockToQrCodePath,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockConfirmPlatformMfaEnrollment: vi.fn(),
  mockDisablePlatformMfa: vi.fn(),
  mockRegeneratePlatformMfaRecoveryCodes: vi.fn(),
  mockStartPlatformMfaEnrollment: vi.fn(),
  mockToQrCodePath: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/auth-session", () => ({
  withPlatformSessionReauth: <T>(run: () => Promise<T>) => run(),
}));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return { ...actual, getPlatformLocale: () => Promise.resolve("en") };
});

vi.mock("#lib/platform-mfa", () => ({
  PLATFORM_MFA_STATUS_CACHE_TAG: "platform-mfa-status",
  confirmPlatformMfaEnrollment: mockConfirmPlatformMfaEnrollment,
  disablePlatformMfa: mockDisablePlatformMfa,
  regeneratePlatformMfaRecoveryCodes: mockRegeneratePlatformMfaRecoveryCodes,
  startPlatformMfaEnrollment: mockStartPlatformMfaEnrollment,
}));

vi.mock("@publira/ui-components/qr-code", () => ({
  toQrCodePath: mockToQrCodePath,
}));

const codeForm = (code: string): FormData => {
  const data = new FormData();
  data.set("code", code);

  return data;
};

const refused = { message: "The code is incorrect.", ok: false } as const;

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
});

/**
 * Each of these presents a code, and the API records the attempt in the audit
 * log whatever it came to. The status read changes only on success, but the
 * two are cleared together, as the other audited Actions clear theirs after
 * the call rather than after its success.
 */
describe("account MFA Actions", () => {
  it.each([
    [
      "confirmAccountMfaEnrollmentAction",
      () =>
        mockConfirmPlatformMfaEnrollment.mockResolvedValueOnce({
          ok: true,
          recoveryCodes: ["code-1"],
          session: null,
        }),
      () => mockConfirmPlatformMfaEnrollment.mockResolvedValueOnce(refused),
    ],
    [
      "regenerateAccountMfaRecoveryCodesAction",
      () =>
        mockRegeneratePlatformMfaRecoveryCodes.mockResolvedValueOnce({
          ok: true,
          recoveryCodes: ["code-1"],
        }),
      () =>
        mockRegeneratePlatformMfaRecoveryCodes.mockResolvedValueOnce(refused),
    ],
    [
      "disableAccountMfaAction",
      () => mockDisablePlatformMfa.mockResolvedValueOnce({ ok: true }),
      () => mockDisablePlatformMfa.mockResolvedValueOnce(refused),
    ],
  ] as const)(
    "%s clears the status and the audit log whether or not the code was right",
    async (name, succeed, refuse) => {
      const actions = await import("./mfa-actions");

      // SAFETY: each named Action takes the form state and the form data and
      // answers a result carrying `ok`; their state types differ, which is all
      // that keeps the union of them from being called directly.
      const action = actions[name] as (
        state: null,
        formData: FormData
      ) => Promise<{ ok: boolean }>;

      succeed();
      await expect(action(null, codeForm("123456"))).resolves.toMatchObject({
        ok: true,
      });
      expect(mockUpdateTag).toHaveBeenCalledWith("platform-mfa-status");
      expect(mockUpdateTag).toHaveBeenCalledWith(platformAuditLogsCacheTag);

      mockUpdateTag.mockClear();
      refuse();
      await expect(action(null, codeForm("000000"))).resolves.toEqual(refused);
      expect(mockUpdateTag).toHaveBeenCalledWith(platformAuditLogsCacheTag);
    }
  );

  it("clears nothing when no code was typed, since nothing reached the API", async () => {
    const { disableAccountMfaAction } = await import("./mfa-actions");

    await expect(
      disableAccountMfaAction(null, codeForm("  "))
    ).resolves.toMatchObject({ ok: false });
    expect(mockDisablePlatformMfa).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it.each([
    {
      action: "startAccountMfaEnrollmentAction",
      run: async (actions: typeof import("./mfa-actions")) =>
        await actions.startAccountMfaEnrollmentAction(null, new FormData()),
    },
    {
      action: "confirmAccountMfaEnrollmentAction",
      run: async (actions: typeof import("./mfa-actions")) =>
        await actions.confirmAccountMfaEnrollmentAction(
          null,
          codeForm("123456")
        ),
    },
    {
      action: "regenerateAccountMfaRecoveryCodesAction",
      run: async (actions: typeof import("./mfa-actions")) =>
        await actions.regenerateAccountMfaRecoveryCodesAction(
          null,
          codeForm("123456")
        ),
    },
    {
      action: "disableAccountMfaAction",
      run: async (actions: typeof import("./mfa-actions")) =>
        await actions.disableAccountMfaAction(null, codeForm("123456")),
    },
  ])(
    "$action refuses a cross-origin submission before calling the API",
    async ({ run }) => {
      mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

      await expect(run(await import("./mfa-actions"))).rejects.toThrow(
        "forbidden"
      );
      expect(mockStartPlatformMfaEnrollment).not.toHaveBeenCalled();
      expect(mockConfirmPlatformMfaEnrollment).not.toHaveBeenCalled();
      expect(mockRegeneratePlatformMfaRecoveryCodes).not.toHaveBeenCalled();
      expect(mockDisablePlatformMfa).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});

/**
 * The operator is already signed in, so these hand the lib the code they
 * typed and no challenge token, and show what the API answered rather than
 * anything of their own.
 */
describe("what the account MFA Actions send and show", () => {
  it("starts an enrollment with no challenge token and draws its QR code", async () => {
    mockStartPlatformMfaEnrollment.mockResolvedValueOnce({
      ok: true,
      otpauthUri: "otpauth://totp/x",
      secret: "SECRET",
    });
    mockToQrCodePath.mockReturnValueOnce({ path: "M0 0", size: 21 });

    const { startAccountMfaEnrollmentAction } = await import("./mfa-actions");
    await expect(
      startAccountMfaEnrollmentAction(null, new FormData())
    ).resolves.toEqual({
      message: "",
      ok: true,
      qr: { path: "M0 0", size: 21 },
      secret: "SECRET",
    });
    expect(mockStartPlatformMfaEnrollment).toHaveBeenCalledWith("", "en");
    expect(mockToQrCodePath).toHaveBeenCalledWith("otpauth://totp/x");
  });

  it("keeps a refused start on the screen without drawing a QR code", async () => {
    mockStartPlatformMfaEnrollment.mockResolvedValueOnce({
      challengeExpired: false,
      message: "Could not start.",
      ok: false,
    });

    const { startAccountMfaEnrollmentAction } = await import("./mfa-actions");
    await expect(
      startAccountMfaEnrollmentAction(null, new FormData())
    ).resolves.toEqual({ message: "Could not start.", ok: false });
    expect(mockToQrCodePath).not.toHaveBeenCalled();
  });

  it("confirms the enrollment with the typed code and shows the API's recovery codes", async () => {
    mockConfirmPlatformMfaEnrollment.mockResolvedValueOnce({
      ok: true,
      recoveryCodes: ["code-1", "code-2"],
      session: null,
    });
    const t = await getMessagesFor("en");

    const { confirmAccountMfaEnrollmentAction } = await import("./mfa-actions");

    await expect(
      confirmAccountMfaEnrollmentAction(null, codeForm("123456"))
    ).resolves.toEqual({
      message: t("platform.settings.mfa.enabled_done"),
      ok: true,
      recoveryCodes: ["code-1", "code-2"],
      signedIn: true,
    });
    expect(mockConfirmPlatformMfaEnrollment).toHaveBeenCalledWith(
      "",
      "123456",
      "en"
    );
  });

  it("regenerates with the typed code and shows the API's recovery codes", async () => {
    mockRegeneratePlatformMfaRecoveryCodes.mockResolvedValueOnce({
      ok: true,
      recoveryCodes: ["code-3", "code-4"],
    });
    const t = await getMessagesFor("en");

    const { regenerateAccountMfaRecoveryCodesAction } =
      await import("./mfa-actions");

    await expect(
      regenerateAccountMfaRecoveryCodesAction(null, codeForm("654321"))
    ).resolves.toEqual({
      message: t("platform.settings.mfa.regenerate_done"),
      ok: true,
      recoveryCodes: ["code-3", "code-4"],
    });
    expect(mockRegeneratePlatformMfaRecoveryCodes).toHaveBeenCalledWith(
      "654321",
      "en"
    );
  });

  it("turns the authenticator off with the typed code", async () => {
    mockDisablePlatformMfa.mockResolvedValueOnce({ ok: true });
    const t = await getMessagesFor("en");

    const { disableAccountMfaAction } = await import("./mfa-actions");
    await expect(
      disableAccountMfaAction(null, codeForm("abcd-efgh"))
    ).resolves.toEqual({
      message: t("platform.settings.mfa.disable_done"),
      ok: true,
    });
    expect(mockDisablePlatformMfa).toHaveBeenCalledWith("abcd-efgh", "en");
  });
});
