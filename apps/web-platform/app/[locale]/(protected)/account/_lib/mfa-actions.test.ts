import { beforeEach, describe, expect, it, vi } from "vitest";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import type * as LocaleModule from "#lib/locale";
import { getMessagesFor } from "#lib/messages";

const {
  mockBeginPlatformPasskeyRegistration,
  mockDeletePlatformPasskey,
  mockFinishPlatformPasskeyRegistration,
  mockRenamePlatformPasskey,
  mockAssertSameOrigin,
  mockConfirmPlatformMfaEnrollment,
  mockDisablePlatformMfa,
  mockRegeneratePlatformMfaRecoveryCodes,
  mockStartPlatformMfaEnrollment,
  mockToQrCodePath,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockBeginPlatformPasskeyRegistration: vi.fn(),
  mockDeletePlatformPasskey: vi.fn(),
  mockFinishPlatformPasskeyRegistration: vi.fn(),
  mockRenamePlatformPasskey: vi.fn(),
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

vi.mock("#lib/mfa", () => ({
  PLATFORM_MFA_STATUS_CACHE_TAG: "platform-mfa-status",
  beginPlatformPasskeyRegistration: mockBeginPlatformPasskeyRegistration,
  deletePlatformPasskey: mockDeletePlatformPasskey,
  finishPlatformPasskeyRegistration: mockFinishPlatformPasskeyRegistration,
  renamePlatformPasskey: mockRenamePlatformPasskey,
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

const formWith = (fields: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

const PASSKEY_ID = "SeedPSKYAAA1";

const NO_CONFIRMATION = { code: "", passkeyCredentialJson: "" };

const refused = { message: "The code is incorrect.", ok: false } as const;

beforeEach(() => {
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
    {
      action: "regenerateAccountMfaRecoveryCodesWithPasskeyAction",
      run: async (actions: typeof import("./mfa-actions")) =>
        await actions.regenerateAccountMfaRecoveryCodesWithPasskeyAction(
          formWith({ credential: "{}" })
        ),
    },
    {
      action: "beginAccountPasskeyRegistrationAction",
      run: async (actions: typeof import("./mfa-actions")) =>
        await actions.beginAccountPasskeyRegistrationAction(),
    },
    {
      action: "finishAccountPasskeyRegistrationAction",
      run: async (actions: typeof import("./mfa-actions")) =>
        await actions.finishAccountPasskeyRegistrationAction(
          formWith({ credential: "{}" })
        ),
    },
    {
      action: "renameAccountPasskeyAction",
      run: async (actions: typeof import("./mfa-actions")) =>
        await actions.renameAccountPasskeyAction(
          null,
          formWith({ name: "Phone", passkey_id: PASSKEY_ID })
        ),
    },
    {
      action: "deleteAccountPasskeyAction",
      run: async (actions: typeof import("./mfa-actions")) =>
        await actions.deleteAccountPasskeyAction(
          null,
          formWith({ passkey_id: PASSKEY_ID })
        ),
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
      expect(mockBeginPlatformPasskeyRegistration).not.toHaveBeenCalled();
      expect(mockDeletePlatformPasskey).not.toHaveBeenCalled();
      expect(mockFinishPlatformPasskeyRegistration).not.toHaveBeenCalled();
      expect(mockRenamePlatformPasskey).not.toHaveBeenCalled();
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
    expect(mockStartPlatformMfaEnrollment).toHaveBeenCalledWith(
      "",
      "en",
      NO_CONFIRMATION
    );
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
      { code: "654321" },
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

const expectAuditedReadsCleared = () => {
  expect(mockUpdateTag).toHaveBeenCalledWith("platform-mfa-status");
  expect(mockUpdateTag).toHaveBeenCalledWith(platformAuditLogsCacheTag);
};

describe("the passkey Actions", () => {
  it("sends the confirmation with the start of an authenticator app beside a passkey", async () => {
    mockStartPlatformMfaEnrollment.mockResolvedValueOnce({
      challengeExpired: false,
      message: "Refused.",
      ok: false,
    });

    const { startAccountMfaEnrollmentAction } = await import("./mfa-actions");
    await startAccountMfaEnrollmentAction(
      null,
      formWith({ confirmation_credential: '{"id":"assertion"}' })
    );

    expect(mockStartPlatformMfaEnrollment).toHaveBeenCalledWith("", "en", {
      code: "",
      passkeyCredentialJson: '{"id":"assertion"}',
    });
    // A refused confirmation is recorded in the audit log too.
    expectAuditedReadsCleared();
  });

  it("regenerates the recovery codes with the assertion", async () => {
    mockRegeneratePlatformMfaRecoveryCodes.mockResolvedValueOnce({
      ok: true,
      recoveryCodes: ["code-5"],
    });

    const { regenerateAccountMfaRecoveryCodesWithPasskeyAction } =
      await import("./mfa-actions");

    await expect(
      regenerateAccountMfaRecoveryCodesWithPasskeyAction(
        formWith({ credential: '{"id":"assertion"}' })
      )
    ).resolves.toEqual({
      message: "New recovery codes have been issued.",
      ok: true,
      recoveryCodes: ["code-5"],
    });
    expect(mockRegeneratePlatformMfaRecoveryCodes).toHaveBeenCalledWith(
      { passkeyCredentialJson: '{"id":"assertion"}' },
      "en"
    );
    expectAuditedReadsCleared();
  });

  it("answers the creation options for the signed-in operator", async () => {
    mockBeginPlatformPasskeyRegistration.mockResolvedValueOnce({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });

    const { beginAccountPasskeyRegistrationAction } =
      await import("./mfa-actions");

    await expect(beginAccountPasskeyRegistrationAction()).resolves.toEqual({
      message: "",
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
    // An empty challenge is what makes the call carry the session.
    expect(mockBeginPlatformPasskeyRegistration).toHaveBeenCalledWith("", "en");
  });

  it("answers the stored passkey and its recovery codes", async () => {
    mockFinishPlatformPasskeyRegistration.mockResolvedValueOnce({
      ok: true,
      passkeyId: "SeedPSKYAAA2",
      recoveryCodes: ["code-6"],
      session: null,
    });

    const { finishAccountPasskeyRegistrationAction } =
      await import("./mfa-actions");

    await expect(
      finishAccountPasskeyRegistrationAction(
        formWith({
          confirmation_code: "123456",
          credential: '{"id":"credential"}',
        })
      )
    ).resolves.toEqual({
      message: "The passkey has been added.",
      ok: true,
      passkeyId: "SeedPSKYAAA2",
      recoveryCodes: ["code-6"],
    });
    expect(mockFinishPlatformPasskeyRegistration).toHaveBeenCalledWith(
      "",
      '{"id":"credential"}',
      "en",
      { code: "123456", passkeyCredentialJson: "" }
    );
    expectAuditedReadsCleared();
  });

  it("names the passkey", async () => {
    mockRenamePlatformPasskey.mockResolvedValueOnce({ ok: true });

    const { renameAccountPasskeyAction } = await import("./mfa-actions");

    await expect(
      renameAccountPasskeyAction(
        null,
        formWith({ name: " Phone ", passkey_id: PASSKEY_ID })
      )
    ).resolves.toEqual({
      message: "The passkey's name has been saved.",
      ok: true,
    });
    expect(mockRenamePlatformPasskey).toHaveBeenCalledWith(
      PASSKEY_ID,
      "Phone",
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith("platform-mfa-status");
  });

  it("removes the passkey with its confirmation", async () => {
    mockDeletePlatformPasskey.mockResolvedValueOnce({ ok: true });

    const { deleteAccountPasskeyAction } = await import("./mfa-actions");

    await expect(
      deleteAccountPasskeyAction(
        null,
        formWith({
          confirmation_credential: '{"id":"assertion"}',
          passkey_id: PASSKEY_ID,
        })
      )
    ).resolves.toEqual({ message: "The passkey has been removed.", ok: true });
    expect(mockDeletePlatformPasskey).toHaveBeenCalledWith(
      PASSKEY_ID,
      { code: "", passkeyCredentialJson: '{"id":"assertion"}' },
      "en"
    );
  });

  it("keeps a refused removal on the row and clears the audit log", async () => {
    mockDeletePlatformPasskey.mockResolvedValueOnce(refused);

    const { deleteAccountPasskeyAction } = await import("./mfa-actions");

    await expect(
      deleteAccountPasskeyAction(
        null,
        formWith({ confirmation_code: "000000", passkey_id: PASSKEY_ID })
      )
    ).resolves.toEqual(refused);
    expectAuditedReadsCleared();
  });

  it.each([
    [
      "a ceremony with no credential",
      "finishAccountPasskeyRegistrationAction",
      {},
      "The passkey could not be used. Try again, or use another way to verify.",
    ],
    [
      "a rename of no passkey",
      "renameAccountPasskeyAction",
      { name: "Phone" },
      "That passkey is no longer registered to your account.",
    ],
    [
      "a name longer than the API keeps",
      "renameAccountPasskeyAction",
      { name: "x".repeat(65), passkey_id: PASSKEY_ID },
      "Use 64 characters or fewer for the name.",
    ],
    [
      "a removal of no passkey",
      "deleteAccountPasskeyAction",
      {},
      "That passkey is no longer registered to your account.",
    ],
  ] as const)(
    "refuses %s before calling the API",
    async (_case, name, fields, message) => {
      const actions = await import("./mfa-actions");
      const form = formWith(fields);

      await expect(
        name === "finishAccountPasskeyRegistrationAction"
          ? actions.finishAccountPasskeyRegistrationAction(form)
          : actions[name](null, form)
      ).resolves.toEqual({ message, ok: false });
      expect(mockFinishPlatformPasskeyRegistration).not.toHaveBeenCalled();
      expect(mockRenamePlatformPasskey).not.toHaveBeenCalled();
      expect(mockDeletePlatformPasskey).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});
