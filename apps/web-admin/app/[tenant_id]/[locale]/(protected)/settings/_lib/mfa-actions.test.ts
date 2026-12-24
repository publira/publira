import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockBeginAdminPasskeyConfirmation,
  mockBeginAdminPasskeyRegistration,
  mockConfirmAdminMfaEnrollment,
  mockDeleteAdminPasskey,
  mockDisableAdminMfa,
  mockFinishAdminPasskeyRegistration,
  mockGetAccessToken,
  mockRegenerateAdminMfaRecoveryCodes,
  mockRenameAdminPasskey,
  mockStartAdminMfaEnrollment,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockBeginAdminPasskeyConfirmation: vi.fn(),
  mockBeginAdminPasskeyRegistration: vi.fn(),
  mockConfirmAdminMfaEnrollment: vi.fn(),
  mockDeleteAdminPasskey: vi.fn(),
  mockDisableAdminMfa: vi.fn(),
  mockFinishAdminPasskeyRegistration: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockRegenerateAdminMfaRecoveryCodes: vi.fn(),
  mockRenameAdminPasskey: vi.fn(),
  mockStartAdminMfaEnrollment: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/action-messages", () => ({
  getActionLocale: () => Promise.resolve("en"),
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({ getAccessToken: mockGetAccessToken }));

vi.mock("#lib/mfa", () => ({
  adminMfaStatusCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:admin-mfa-status`,
  beginAdminPasskeyConfirmation: mockBeginAdminPasskeyConfirmation,
  beginAdminPasskeyRegistration: mockBeginAdminPasskeyRegistration,
  confirmAdminMfaEnrollment: mockConfirmAdminMfaEnrollment,
  deleteAdminPasskey: mockDeleteAdminPasskey,
  disableAdminMfa: mockDisableAdminMfa,
  finishAdminPasskeyRegistration: mockFinishAdminPasskeyRegistration,
  regenerateAdminMfaRecoveryCodes: mockRegenerateAdminMfaRecoveryCodes,
  renameAdminPasskey: mockRenameAdminPasskey,
  startAdminMfaEnrollment: mockStartAdminMfaEnrollment,
}));

vi.mock("@publira/ui-components/qr-code", () => ({
  toQrCodePath: (uri: string) => `qr:${uri}`,
}));

type MfaActions = typeof import("./mfa-actions");

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STATUS_TAG = `tenant:${TENANT_ID}:admin-mfa-status`;
const TENANT_MISSING = "The tenant ID is missing.";
const CODE_REQUIRED = "Enter the code.";

const PASSKEY_FAILED =
  "The passkey could not be used. Try again, or use another way to verify.";

const PASSKEY_NOT_FOUND =
  "That passkey is no longer registered to your account.";

const formData = (values: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries(values)) {
    data.set(name, value);
  }

  return data;
};

/** Every Action, the form it accepts, and the `lib/` call it makes. */
const ACTIONS: {
  name: string;
  form: Record<string, string>;
  run: (
    actions: MfaActions,
    form: FormData
  ) => Promise<{ message: string; ok: boolean } | null>;
  call: Mock;
}[] = [
  {
    call: mockStartAdminMfaEnrollment,
    form: { tenant_id: TENANT_ID },
    name: "startAccountMfaEnrollmentAction",
    run: (actions, form) => actions.startAccountMfaEnrollmentAction(null, form),
  },
  {
    call: mockConfirmAdminMfaEnrollment,
    form: { code: "123456", tenant_id: TENANT_ID },
    name: "confirmAccountMfaEnrollmentAction",
    run: (actions, form) =>
      actions.confirmAccountMfaEnrollmentAction(null, form),
  },
  {
    call: mockRegenerateAdminMfaRecoveryCodes,
    form: { code: "123456", tenant_id: TENANT_ID },
    name: "regenerateAccountMfaRecoveryCodesAction",
    run: (actions, form) =>
      actions.regenerateAccountMfaRecoveryCodesAction(null, form),
  },
  {
    call: mockBeginAdminPasskeyConfirmation,
    form: { tenant_id: TENANT_ID },
    name: "beginAccountPasskeyConfirmationAction",
    run: (actions, form) => actions.beginAccountPasskeyConfirmationAction(form),
  },
  {
    call: mockRegenerateAdminMfaRecoveryCodes,
    form: { credential: '{"id":"assertion"}', tenant_id: TENANT_ID },
    name: "regenerateAccountMfaRecoveryCodesWithPasskeyAction",
    run: (actions, form) =>
      actions.regenerateAccountMfaRecoveryCodesWithPasskeyAction(form),
  },
  {
    call: mockDisableAdminMfa,
    form: { code: "123456", tenant_id: TENANT_ID },
    name: "disableAccountMfaAction",
    run: (actions, form) => actions.disableAccountMfaAction(null, form),
  },
  {
    call: mockBeginAdminPasskeyRegistration,
    form: { tenant_id: TENANT_ID },
    name: "beginAccountPasskeyRegistrationAction",
    run: (actions, form) => actions.beginAccountPasskeyRegistrationAction(form),
  },
  {
    call: mockFinishAdminPasskeyRegistration,
    form: { credential: '{"id":"credential"}', tenant_id: TENANT_ID },
    name: "finishAccountPasskeyRegistrationAction",
    run: (actions, form) =>
      actions.finishAccountPasskeyRegistrationAction(form),
  },
  {
    call: mockRenameAdminPasskey,
    form: { name: "Phone", passkey_id: "PASSKEY00001", tenant_id: TENANT_ID },
    name: "renameAccountPasskeyAction",
    run: (actions, form) => actions.renameAccountPasskeyAction(null, form),
  },
  {
    call: mockDeleteAdminPasskey,
    form: {
      confirmation_code: "123456",
      passkey_id: "PASSKEY00001",
      tenant_id: TENANT_ID,
    },
    name: "deleteAccountPasskeyAction",
    run: (actions, form) => actions.deleteAccountPasskeyAction(null, form),
  },
];

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./mfa-actions");
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  // `withAdminSessionReauth` resolves the session before the call runs;
  // without a token every Action under test would redirect to /login.
  mockGetAccessToken.mockResolvedValue("session-token");
});

describe("every account two-step verification Action", () => {
  it.each(ACTIONS)(
    "$name is refused before anything is sent when the request is cross-origin",
    async ({ form, run }) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(
        run(await import("./mfa-actions"), formData(form))
      ).rejects.toThrow("cross-origin request");

      for (const { call } of ACTIONS) {
        expect(call).not.toHaveBeenCalled();
      }

      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it.each(ACTIONS)(
    "$name goes to sign-in for a request without a session",
    async ({ call, form, run }) => {
      await endSessionOnce(mockGetAccessToken);

      await expectSignInRedirect(
        run(await import("./mfa-actions"), formData(form))
      );

      expect(call).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it.each(ACTIONS)(
    "$name refuses a form whose tenant ID is not one",
    async ({ call, form, run }) => {
      await expect(
        run(
          await import("./mfa-actions"),
          formData({ ...form, tenant_id: "TENANT001" })
        )
      ).resolves.toEqual({ message: TENANT_MISSING, ok: false });

      expect(call).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it.each(ACTIONS)(
    "$name answers the refusal it was given, and keeps the cached status",
    async ({ call, form, run }) => {
      call.mockResolvedValueOnce({
        challengeExpired: false,
        message: "refused",
        ok: false,
      });

      await expect(
        run(await import("./mfa-actions"), formData(form))
      ).resolves.toEqual({ message: "refused", ok: false });

      expect(call).toHaveBeenCalledOnce();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});

describe("the Actions that take a code", () => {
  it.each(
    ACTIONS.filter(({ form }) => "code" in form).flatMap((action) => [
      { ...action, code: undefined, missing: "no code" },
      { ...action, code: "   ", missing: "a blank code" },
      { ...action, code: "1".repeat(65), missing: "a code no factor issues" },
    ])
  )("$name refuses $missing", async ({ call, code, form, run }) => {
    const { code: _code, ...rest } = form;

    await expect(
      run(
        await import("./mfa-actions"),
        formData(code === undefined ? rest : { ...rest, code })
      )
    ).resolves.toEqual({ message: CODE_REQUIRED, ok: false });

    expect(call).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("the Actions that finish a passkey ceremony", () => {
  it.each(ACTIONS.filter(({ form }) => "credential" in form))(
    "$name refuses a submission the ceremony did not make",
    async ({ call, run }) => {
      await expect(
        run(
          await import("./mfa-actions"),
          formData({ credential: " ", tenant_id: TENANT_ID })
        )
      ).resolves.toEqual({ message: PASSKEY_FAILED, ok: false });

      expect(call).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});

describe("the Actions on one passkey", () => {
  it.each(
    ACTIONS.filter(({ form }) => "passkey_id" in form).flatMap((action) => [
      { ...action, id: undefined, missing: "no passkey" },
      { ...action, id: " ", missing: "a blank passkey" },
      { ...action, id: "P".repeat(65), missing: "a passkey no row names" },
    ])
  )("$name answers $missing as one that is gone", async (action) => {
    const { passkey_id: _id, ...rest } = action.form;

    await expect(
      action.run(
        await import("./mfa-actions"),
        formData(
          action.id === undefined ? rest : { ...rest, passkey_id: action.id }
        )
      )
    ).resolves.toEqual({ message: PASSKEY_NOT_FOUND, ok: false });

    expect(action.call).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("startAccountMfaEnrollmentAction", () => {
  it("answers the secret and its QR code, sent with the session and the confirmation", async () => {
    mockStartAdminMfaEnrollment.mockResolvedValueOnce({
      ok: true,
      otpauthUri: "otpauth://totp/Publira:admin?secret=ABC",
      secret: "ABC",
    });

    const { startAccountMfaEnrollmentAction } = await import("./mfa-actions");

    await expect(
      startAccountMfaEnrollmentAction(
        null,
        formData({
          confirmation_credential: '{"id":"assertion"}',
          tenant_id: TENANT_ID,
        })
      )
    ).resolves.toEqual({
      message: "",
      ok: true,
      qr: "qr:otpauth://totp/Publira:admin?secret=ABC",
      secret: "ABC",
    });
    expect(mockStartAdminMfaEnrollment).toHaveBeenCalledWith(
      TENANT_ID,
      "",
      "en",
      { code: "", passkeyCredentialJson: '{"id":"assertion"}' }
    );
    // Nothing is enabled until the code confirms it.
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("confirmAccountMfaEnrollmentAction", () => {
  it("answers the recovery codes and drops the cached status", async () => {
    mockConfirmAdminMfaEnrollment.mockResolvedValueOnce({
      ok: true,
      recoveryCodes: ["ABCDE-FGHJK"],
      session: null,
    });

    const { confirmAccountMfaEnrollmentAction } = await import("./mfa-actions");

    await expect(
      confirmAccountMfaEnrollmentAction(
        null,
        formData({ code: " 123456 ", tenant_id: TENANT_ID })
      )
    ).resolves.toEqual({
      message: "Two-step verification is now on.",
      ok: true,
      recoveryCodes: ["ABCDE-FGHJK"],
      signedIn: true,
    });
    expect(mockConfirmAdminMfaEnrollment).toHaveBeenCalledWith(
      TENANT_ID,
      "",
      "123456",
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(STATUS_TAG);
  });
});

describe("regenerateAccountMfaRecoveryCodesAction", () => {
  it("answers the new batch and drops the cached status", async () => {
    mockRegenerateAdminMfaRecoveryCodes.mockResolvedValueOnce({
      ok: true,
      recoveryCodes: ["AAAAA-BBBBB"],
    });

    const { regenerateAccountMfaRecoveryCodesAction } =
      await import("./mfa-actions");

    await expect(
      regenerateAccountMfaRecoveryCodesAction(
        null,
        formData({ code: "123456", tenant_id: TENANT_ID })
      )
    ).resolves.toEqual({
      message: "New recovery codes have been issued.",
      ok: true,
      recoveryCodes: ["AAAAA-BBBBB"],
    });
    expect(mockRegenerateAdminMfaRecoveryCodes).toHaveBeenCalledWith(
      TENANT_ID,
      { code: "123456" },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(STATUS_TAG);
  });
});

describe("beginAccountPasskeyConfirmationAction", () => {
  it("answers the request options for the browser's ceremony", async () => {
    mockBeginAdminPasskeyConfirmation.mockResolvedValueOnce({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });

    const { beginAccountPasskeyConfirmationAction } =
      await import("./mfa-actions");

    await expect(
      beginAccountPasskeyConfirmationAction(formData({ tenant_id: TENANT_ID }))
    ).resolves.toEqual({
      message: "",
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
    expect(mockBeginAdminPasskeyConfirmation).toHaveBeenCalledWith(
      TENANT_ID,
      "en"
    );
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("regenerateAccountMfaRecoveryCodesWithPasskeyAction", () => {
  it("answers the batch the assertion replaced the codes with and drops the cached status", async () => {
    mockRegenerateAdminMfaRecoveryCodes.mockResolvedValueOnce({
      ok: true,
      recoveryCodes: ["AAAAA-BBBBB"],
    });

    const { regenerateAccountMfaRecoveryCodesWithPasskeyAction } =
      await import("./mfa-actions");

    await expect(
      regenerateAccountMfaRecoveryCodesWithPasskeyAction(
        formData({ credential: '{"id":"assertion"}', tenant_id: TENANT_ID })
      )
    ).resolves.toEqual({
      message: "New recovery codes have been issued.",
      ok: true,
      recoveryCodes: ["AAAAA-BBBBB"],
    });
    expect(mockRegenerateAdminMfaRecoveryCodes).toHaveBeenCalledWith(
      TENANT_ID,
      { passkeyCredentialJson: '{"id":"assertion"}' },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(STATUS_TAG);
  });
});

describe("disableAccountMfaAction", () => {
  it("turns the authenticator off with the code and drops the cached status", async () => {
    mockDisableAdminMfa.mockResolvedValueOnce({ ok: true });

    const { disableAccountMfaAction } = await import("./mfa-actions");

    await expect(
      disableAccountMfaAction(
        null,
        formData({ code: "ABCDE-FGHJK", tenant_id: TENANT_ID })
      )
    ).resolves.toEqual({
      message: "The authenticator app has been turned off.",
      ok: true,
    });
    expect(mockDisableAdminMfa).toHaveBeenCalledWith(
      TENANT_ID,
      "ABCDE-FGHJK",
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(STATUS_TAG);
  });
});

describe("beginAccountPasskeyRegistrationAction", () => {
  it("answers the creation options for the signed-in account", async () => {
    mockBeginAdminPasskeyRegistration.mockResolvedValueOnce({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });

    const { beginAccountPasskeyRegistrationAction } =
      await import("./mfa-actions");

    await expect(
      beginAccountPasskeyRegistrationAction(formData({ tenant_id: TENANT_ID }))
    ).resolves.toEqual({
      message: "",
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
    // An empty challenge is what makes the call carry the session.
    expect(mockBeginAdminPasskeyRegistration).toHaveBeenCalledWith(
      TENANT_ID,
      "",
      "en"
    );
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("finishAccountPasskeyRegistrationAction", () => {
  it("answers the stored passkey and its recovery codes, and drops the cached status", async () => {
    mockFinishAdminPasskeyRegistration.mockResolvedValueOnce({
      ok: true,
      passkeyId: "PASSKEY00002",
      recoveryCodes: ["ABCDE-FGHJK"],
      session: null,
    });

    const { finishAccountPasskeyRegistrationAction } =
      await import("./mfa-actions");

    await expect(
      finishAccountPasskeyRegistrationAction(
        formData({
          confirmation_code: "123456",
          credential: '{"id":"credential"}',
          tenant_id: TENANT_ID,
        })
      )
    ).resolves.toEqual({
      message: "The passkey has been added.",
      ok: true,
      passkeyId: "PASSKEY00002",
      recoveryCodes: ["ABCDE-FGHJK"],
    });
    expect(mockFinishAdminPasskeyRegistration).toHaveBeenCalledWith(
      TENANT_ID,
      "",
      '{"id":"credential"}',
      "en",
      { code: "123456", passkeyCredentialJson: "" }
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(STATUS_TAG);
  });
});

describe("renameAccountPasskeyAction", () => {
  it("names the passkey and drops the cached status", async () => {
    mockRenameAdminPasskey.mockResolvedValueOnce({ ok: true });

    const { renameAccountPasskeyAction } = await import("./mfa-actions");

    await expect(
      renameAccountPasskeyAction(
        null,
        formData({
          name: " Phone ",
          passkey_id: "PASSKEY00001",
          tenant_id: TENANT_ID,
        })
      )
    ).resolves.toEqual({
      message: "The passkey's name has been saved.",
      ok: true,
    });
    expect(mockRenameAdminPasskey).toHaveBeenCalledWith(
      TENANT_ID,
      "PASSKEY00001",
      "Phone",
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(STATUS_TAG);
  });

  it.each([
    [
      "a name longer than the API keeps",
      "x".repeat(65),
      "Use 64 characters or fewer for the name.",
    ],
    [
      "a form with no name field",
      undefined,
      "Could not rename the passkey. Please try again later.",
    ],
  ])("refuses %s", async (_case, name, message) => {
    const { renameAccountPasskeyAction } = await import("./mfa-actions");
    const form = { passkey_id: "PASSKEY00001", tenant_id: TENANT_ID };

    await expect(
      renameAccountPasskeyAction(
        null,
        formData(name === undefined ? form : { ...form, name })
      )
    ).resolves.toEqual({ message, ok: false });
    expect(mockRenameAdminPasskey).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("deleteAccountPasskeyAction", () => {
  it("removes the passkey with its confirmation and drops the cached status", async () => {
    mockDeleteAdminPasskey.mockResolvedValueOnce({ ok: true });

    const { deleteAccountPasskeyAction } = await import("./mfa-actions");

    await expect(
      deleteAccountPasskeyAction(
        null,
        formData({
          confirmation_credential: '{"id":"assertion"}',
          passkey_id: "PASSKEY00001",
          tenant_id: TENANT_ID,
        })
      )
    ).resolves.toEqual({ message: "The passkey has been removed.", ok: true });
    expect(mockDeleteAdminPasskey).toHaveBeenCalledWith(
      TENANT_ID,
      "PASSKEY00001",
      { code: "", passkeyCredentialJson: '{"id":"assertion"}' },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(STATUS_TAG);
  });
});
