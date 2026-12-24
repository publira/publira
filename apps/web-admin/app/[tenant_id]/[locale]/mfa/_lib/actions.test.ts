import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockBeginAdminPasskeyRegistration,
  mockBeginAdminPasskeyVerification,
  mockClearMfaChallenge,
  mockConfirmAdminMfaEnrollment,
  mockFinishAdminPasskeyRegistration,
  mockFinishAdminPasskeyVerification,
  mockFinishMfaChallenge,
  mockReadMfaChallenge,
  mockRedirect,
  mockStartAdminMfaEnrollment,
  mockToQrCodePath,
  mockVerifyAdminMfa,
  mockWriteAdminSessionCookie,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockBeginAdminPasskeyRegistration: vi.fn(),
  mockBeginAdminPasskeyVerification: vi.fn(),
  mockClearMfaChallenge: vi.fn(),
  mockConfirmAdminMfaEnrollment: vi.fn(),
  mockFinishAdminPasskeyRegistration: vi.fn(),
  mockFinishAdminPasskeyVerification: vi.fn(),
  mockFinishMfaChallenge: vi.fn(),
  mockReadMfaChallenge: vi.fn(),
  mockRedirect: vi.fn(),
  mockStartAdminMfaEnrollment: vi.fn(),
  mockToQrCodePath: vi.fn(),
  mockVerifyAdminMfa: vi.fn(),
  mockWriteAdminSessionCookie: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/action-messages", async () => {
  const { bindMessages } = await import("@publira/i18n");
  const { sharedCatalog } = await import("@publira/i18n/catalog");

  return {
    getActionLocale: () => Promise.resolve("en"),
    getActionMessages: () =>
      Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
  };
});

vi.mock("#lib/admin-mfa", () => ({
  beginAdminPasskeyRegistration: mockBeginAdminPasskeyRegistration,
  beginAdminPasskeyVerification: mockBeginAdminPasskeyVerification,
  confirmAdminMfaEnrollment: mockConfirmAdminMfaEnrollment,
  finishAdminPasskeyRegistration: mockFinishAdminPasskeyRegistration,
  finishAdminPasskeyVerification: mockFinishAdminPasskeyVerification,
  startAdminMfaEnrollment: mockStartAdminMfaEnrollment,
  verifyAdminMfa: mockVerifyAdminMfa,
}));

vi.mock("#lib/admin-session-cookie", () => ({
  writeAdminSessionCookie: mockWriteAdminSessionCookie,
}));

vi.mock("#lib/mfa-challenge", () => ({
  clearMfaChallenge: mockClearMfaChallenge,
  finishMfaChallenge: mockFinishMfaChallenge,
  readMfaChallenge: mockReadMfaChallenge,
}));

vi.mock("@publira/ui-components/qr-code", () => ({
  toQrCodePath: mockToQrCodePath,
}));

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const challenge = (kind: "enroll" | "verify") => ({
  kind,
  challengeToken: "challenge-token",
  expiresAt: Temporal.Now.instant().add({ seconds: 300 }).toString(),
  methods: kind === "verify" ? ["passkey" as const] : [],
  nextPath: "/series",
  tenantId: TENANT_ID,
});

/**
 * `redirect()` throws in Next.js, and every Action here relies on that to stop
 * where it is called. A mock that merely records the call would let execution
 * run on into code the redirect exists to skip.
 */
const redirectsTo = (path: string): string => `NEXT_REDIRECT:${path}`;

const formData = (values: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries(values)) {
    data.set(name, value);
  }

  return data;
};

/** What `lib/admin-mfa.ts` hands back on success. */
const session = {
  accessToken: "session-token",
  expiresAt: Temporal.Instant.from("2026-09-03T00:00:00Z"),
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("verifyMfaAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockReadMfaChallenge.mockResolvedValue(challenge("verify"));
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(redirectsTo(path));
    });
  });

  it("takes the session an authenticator code earned and resumes the login", async () => {
    mockVerifyAdminMfa.mockResolvedValueOnce({
      ok: true,
      recoveryCodeUsed: false,
      remainingRecoveryCodes: 10,
      session,
    });

    const { verifyMfaAction } = await import("./actions");
    await expect(
      verifyMfaAction(null, formData({ code: "123456", tenant_id: TENANT_ID }))
    ).rejects.toThrow(redirectsTo("/series"));

    expect(mockAssertSameOrigin).toHaveBeenCalledOnce();
    expect(mockVerifyAdminMfa).toHaveBeenCalledWith(
      TENANT_ID,
      "challenge-token",
      "123456",
      "en"
    );
    expect(mockWriteAdminSessionCookie).toHaveBeenCalledWith(
      TENANT_ID,
      session
    );
    expect(mockClearMfaChallenge).toHaveBeenCalledOnce();
    expect(mockFinishMfaChallenge).not.toHaveBeenCalled();
    expect(mockRedirect).toHaveBeenCalledWith("/series");
  });

  it("stops on a spent recovery code to report how many are left", async () => {
    mockVerifyAdminMfa.mockResolvedValueOnce({
      ok: true,
      recoveryCodeUsed: true,
      remainingRecoveryCodes: 9,
      session,
    });

    const { verifyMfaAction } = await import("./actions");

    const result = await verifyMfaAction(
      null,
      formData({ code: "ABCDE-FGHJK", tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      message:
        "9 recovery codes are left. Regenerate them from your account settings once your authenticator is back.",
      ok: true,
    });
    expect(mockWriteAdminSessionCookie).toHaveBeenCalledOnce();
    // Clearing the challenge would send the render that carries this answer to
    // the sign-in screen.
    expect(mockFinishMfaChallenge).toHaveBeenCalledWith(
      expect.objectContaining({
        challengeToken: "challenge-token",
        kind: "verify",
      })
    );
    expect(mockClearMfaChallenge).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("keeps a refused code on the form instead of ending the login", async () => {
    mockVerifyAdminMfa.mockResolvedValueOnce({
      challengeExpired: false,
      message: "The code is incorrect.",
      ok: false,
    });

    const { verifyMfaAction } = await import("./actions");

    const result = await verifyMfaAction(
      null,
      formData({ code: "000000", tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      message: "The code is incorrect.",
      ok: false,
    });
    expect(mockClearMfaChallenge).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("drops a challenge the API no longer honours and asks for the password again", async () => {
    mockVerifyAdminMfa.mockResolvedValueOnce({
      challengeExpired: true,
      message: "This sign-in has expired.",
      ok: false,
    });

    const { verifyMfaAction } = await import("./actions");
    await expect(
      verifyMfaAction(null, formData({ code: "123456", tenant_id: TENANT_ID }))
    ).rejects.toThrow(
      redirectsTo("/login?next=%2Fseries&reason=session_revoked")
    );

    expect(mockClearMfaChallenge).toHaveBeenCalledOnce();
  });

  it("sends a submission with no challenge behind it back to the sign-in screen", async () => {
    mockReadMfaChallenge.mockResolvedValue(null);

    const { verifyMfaAction } = await import("./actions");
    await expect(
      verifyMfaAction(null, formData({ code: "123456", tenant_id: TENANT_ID }))
    ).rejects.toThrow(redirectsTo("/login?next=%2F&reason=session_revoked"));

    expect(mockVerifyAdminMfa).not.toHaveBeenCalled();
  });

  it("refuses a form naming a tenant the challenge was not issued for", async () => {
    const { verifyMfaAction } = await import("./actions");
    await expect(
      verifyMfaAction(
        null,
        formData({
          code: "123456",
          tenant_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        })
      )
    ).rejects.toThrow(
      redirectsTo("/login?next=%2Fseries&reason=session_revoked")
    );

    expect(mockVerifyAdminMfa).not.toHaveBeenCalled();
  });

  it("rejects an empty code without calling the API", async () => {
    const { verifyMfaAction } = await import("./actions");

    const result = await verifyMfaAction(
      null,
      formData({ code: "  ", tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      message: "Enter the code.",
      ok: false,
    });
    expect(mockVerifyAdminMfa).not.toHaveBeenCalled();
  });

  it("reports a session it could not store rather than resuming the login", async () => {
    mockVerifyAdminMfa.mockResolvedValueOnce({
      ok: true,
      recoveryCodeUsed: false,
      remainingRecoveryCodes: 10,
      session,
    });
    mockWriteAdminSessionCookie.mockRejectedValueOnce(new Error("no secret"));

    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const { verifyMfaAction } = await import("./actions");

    const result = await verifyMfaAction(
      null,
      formData({ code: "123456", tenant_id: TENANT_ID })
    );

    expect(result).toMatchObject({ ok: false });
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(mockClearMfaChallenge).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

describe("enrollment actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockReadMfaChallenge.mockResolvedValue(challenge("enroll"));
    mockToQrCodePath.mockReturnValue({ path: "M4 4h1v1h-1z", size: 49 });
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(redirectsTo(path));
    });
  });

  it("hands the screen the QR geometry for the secret the API minted", async () => {
    mockStartAdminMfaEnrollment.mockResolvedValueOnce({
      ok: true,
      otpauthUri: "otpauth://totp/Publira:admin@example.com?secret=ABC",
      secret: "ABC",
    });

    const { startMfaEnrollmentAction } = await import("./actions");

    const result = await startMfaEnrollmentAction(
      null,
      formData({ tenant_id: TENANT_ID })
    );

    expect(mockAssertSameOrigin).toHaveBeenCalledOnce();
    expect(mockToQrCodePath).toHaveBeenCalledWith(
      "otpauth://totp/Publira:admin@example.com?secret=ABC"
    );
    expect(result).toEqual({
      message: "",
      ok: true,
      qr: { path: "M4 4h1v1h-1z", size: 49 },
      secret: "ABC",
    });
  });

  it("refuses a verify challenge on the enrollment path", async () => {
    mockReadMfaChallenge.mockResolvedValue(challenge("verify"));

    const { startMfaEnrollmentAction } = await import("./actions");
    await expect(
      startMfaEnrollmentAction(null, formData({ tenant_id: TENANT_ID }))
    ).rejects.toThrow(
      redirectsTo("/login?next=%2Fseries&reason=session_revoked")
    );

    expect(mockStartAdminMfaEnrollment).not.toHaveBeenCalled();
  });

  it("keeps a refused start on the form instead of ending the enrollment", async () => {
    mockStartAdminMfaEnrollment.mockResolvedValueOnce({
      challengeExpired: false,
      message: "Two-step verification could not be set up.",
      ok: false,
    });

    const { startMfaEnrollmentAction } = await import("./actions");

    const result = await startMfaEnrollmentAction(
      null,
      formData({ tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      message: "Two-step verification could not be set up.",
      ok: false,
    });
    expect(mockToQrCodePath).not.toHaveBeenCalled();
    expect(mockClearMfaChallenge).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("drops a challenge the API no longer honours before minting a secret", async () => {
    mockStartAdminMfaEnrollment.mockResolvedValueOnce({
      challengeExpired: true,
      message: "This sign-in has expired.",
      ok: false,
    });

    const { startMfaEnrollmentAction } = await import("./actions");
    await expect(
      startMfaEnrollmentAction(null, formData({ tenant_id: TENANT_ID }))
    ).rejects.toThrow(
      redirectsTo("/login?next=%2Fseries&reason=session_revoked")
    );

    expect(mockClearMfaChallenge).toHaveBeenCalledOnce();
    expect(mockToQrCodePath).not.toHaveBeenCalled();
  });

  it("keeps the recovery codes and signs the operator in", async () => {
    mockConfirmAdminMfaEnrollment.mockResolvedValueOnce({
      ok: true,
      recoveryCodes: ["ABCDE-FGHJK"],
      session,
    });

    const { confirmMfaEnrollmentAction } = await import("./actions");

    const result = await confirmMfaEnrollmentAction(
      null,
      formData({ code: "123456", tenant_id: TENANT_ID })
    );

    expect(mockAssertSameOrigin).toHaveBeenCalledOnce();
    expect(result).toEqual({
      message: "",
      ok: true,
      recoveryCodes: ["ABCDE-FGHJK"],
      signedIn: true,
    });
    expect(mockWriteAdminSessionCookie).toHaveBeenCalledWith(
      TENANT_ID,
      session
    );
    expect(mockFinishMfaChallenge).toHaveBeenCalledWith(
      expect.objectContaining({
        challengeToken: "challenge-token",
        kind: "enroll",
      })
    );
    expect(mockClearMfaChallenge).not.toHaveBeenCalled();
  });

  it("still shows the recovery codes when no session came back with them", async () => {
    mockConfirmAdminMfaEnrollment.mockResolvedValueOnce({
      ok: true,
      recoveryCodes: ["ABCDE-FGHJK"],
      session: null,
    });

    const { confirmMfaEnrollmentAction } = await import("./actions");

    const result = await confirmMfaEnrollmentAction(
      null,
      formData({ code: "123456", tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      message: "",
      ok: true,
      recoveryCodes: ["ABCDE-FGHJK"],
      signedIn: false,
    });
    expect(mockWriteAdminSessionCookie).not.toHaveBeenCalled();
  });

  it("still shows the recovery codes when the session could not be stored", async () => {
    mockConfirmAdminMfaEnrollment.mockResolvedValueOnce({
      ok: true,
      recoveryCodes: ["ABCDE-FGHJK"],
      session,
    });
    mockWriteAdminSessionCookie.mockRejectedValueOnce(new Error("no secret"));

    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    const { confirmMfaEnrollmentAction } = await import("./actions");

    const result = await confirmMfaEnrollmentAction(
      null,
      formData({ code: "123456", tenant_id: TENANT_ID })
    );

    // The codes are answered only this once, so a session that could not be
    // written must not take them with it: the screen shows them and sends the
    // operator back to sign in instead.
    expect(result).toEqual({
      message: "",
      ok: true,
      recoveryCodes: ["ABCDE-FGHJK"],
      signedIn: false,
    });
    expect(mockWriteAdminSessionCookie).toHaveBeenCalledWith(
      TENANT_ID,
      session
    );
    expect(mockFinishMfaChallenge).toHaveBeenCalledOnce();
    expect(mockRedirect).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("keeps a refused code on the form instead of ending the enrollment", async () => {
    mockConfirmAdminMfaEnrollment.mockResolvedValueOnce({
      challengeExpired: false,
      message: "The code is incorrect.",
      ok: false,
    });

    const { confirmMfaEnrollmentAction } = await import("./actions");

    const result = await confirmMfaEnrollmentAction(
      null,
      formData({ code: "000000", tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      message: "The code is incorrect.",
      ok: false,
    });
    expect(mockWriteAdminSessionCookie).not.toHaveBeenCalled();
    expect(mockFinishMfaChallenge).not.toHaveBeenCalled();
    expect(mockClearMfaChallenge).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("drops a challenge the API no longer honours and asks for the password again", async () => {
    mockConfirmAdminMfaEnrollment.mockResolvedValueOnce({
      challengeExpired: true,
      message: "This sign-in has expired.",
      ok: false,
    });

    const { confirmMfaEnrollmentAction } = await import("./actions");
    await expect(
      confirmMfaEnrollmentAction(
        null,
        formData({ code: "123456", tenant_id: TENANT_ID })
      )
    ).rejects.toThrow(
      redirectsTo("/login?next=%2Fseries&reason=session_revoked")
    );

    expect(mockClearMfaChallenge).toHaveBeenCalledOnce();
    expect(mockFinishMfaChallenge).not.toHaveBeenCalled();
    expect(mockWriteAdminSessionCookie).not.toHaveBeenCalled();
  });

  it("rejects an empty code without calling the API", async () => {
    const { confirmMfaEnrollmentAction } = await import("./actions");

    const result = await confirmMfaEnrollmentAction(
      null,
      formData({ code: "  ", tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      message: "Enter the code.",
      ok: false,
    });
    expect(mockConfirmAdminMfaEnrollment).not.toHaveBeenCalled();
    expect(mockClearMfaChallenge).not.toHaveBeenCalled();
  });

  it("refuses a form naming a tenant the challenge was not issued for", async () => {
    const { confirmMfaEnrollmentAction } = await import("./actions");
    await expect(
      confirmMfaEnrollmentAction(
        null,
        formData({
          code: "123456",
          tenant_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        })
      )
    ).rejects.toThrow(
      redirectsTo("/login?next=%2Fseries&reason=session_revoked")
    );

    expect(mockConfirmAdminMfaEnrollment).not.toHaveBeenCalled();
    expect(mockWriteAdminSessionCookie).not.toHaveBeenCalled();
    expect(mockFinishMfaChallenge).not.toHaveBeenCalled();
  });

  it("refuses a tenant ID posted as a file", async () => {
    const data = formData({ code: "123456" });
    data.set("tenant_id", new File([TENANT_ID], "tenant.txt"));

    const { confirmMfaEnrollmentAction } = await import("./actions");
    await expect(confirmMfaEnrollmentAction(null, data)).rejects.toThrow(
      redirectsTo("/login?next=%2Fseries&reason=session_revoked")
    );

    expect(mockConfirmAdminMfaEnrollment).not.toHaveBeenCalled();
  });
});

const CREDENTIAL = JSON.stringify({ id: "credential-id", type: "public-key" });

describe("passkey verification actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockReadMfaChallenge.mockResolvedValue(challenge("verify"));
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(redirectsTo(path));
    });
  });

  it("hands the browser the options the API began the ceremony with", async () => {
    mockBeginAdminPasskeyVerification.mockResolvedValueOnce({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });

    const { beginPasskeyVerificationAction } = await import("./actions");

    const result = await beginPasskeyVerificationAction(
      formData({ tenant_id: TENANT_ID })
    );

    expect(mockAssertSameOrigin).toHaveBeenCalledOnce();
    expect(mockBeginAdminPasskeyVerification).toHaveBeenCalledWith(
      TENANT_ID,
      "challenge-token",
      "en"
    );
    expect(result).toEqual({
      message: "",
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
  });

  it("drops a challenge the API no longer honours before any ceremony runs", async () => {
    mockBeginAdminPasskeyVerification.mockResolvedValueOnce({
      challengeExpired: true,
      message: "This sign-in has expired.",
      ok: false,
    });

    const { beginPasskeyVerificationAction } = await import("./actions");
    await expect(
      beginPasskeyVerificationAction(formData({ tenant_id: TENANT_ID }))
    ).rejects.toThrow(
      redirectsTo("/login?next=%2Fseries&reason=session_revoked")
    );

    expect(mockClearMfaChallenge).toHaveBeenCalledOnce();
  });

  it("refuses an enroll challenge on the verify path", async () => {
    mockReadMfaChallenge.mockResolvedValue(challenge("enroll"));

    const { beginPasskeyVerificationAction } = await import("./actions");
    await expect(
      beginPasskeyVerificationAction(formData({ tenant_id: TENANT_ID }))
    ).rejects.toThrow(
      redirectsTo("/login?next=%2Fseries&reason=session_revoked")
    );

    expect(mockBeginAdminPasskeyVerification).not.toHaveBeenCalled();
  });

  it("takes the session the assertion earned and resumes the login", async () => {
    mockFinishAdminPasskeyVerification.mockResolvedValueOnce({
      ok: true,
      session,
    });

    const { finishPasskeyVerificationAction } = await import("./actions");
    await expect(
      finishPasskeyVerificationAction(
        formData({ credential: CREDENTIAL, tenant_id: TENANT_ID })
      )
    ).rejects.toThrow(redirectsTo("/series"));

    expect(mockFinishAdminPasskeyVerification).toHaveBeenCalledWith(
      TENANT_ID,
      "challenge-token",
      CREDENTIAL,
      "en"
    );
    expect(mockWriteAdminSessionCookie).toHaveBeenCalledWith(
      TENANT_ID,
      session
    );
    expect(mockClearMfaChallenge).toHaveBeenCalledOnce();
  });

  it("keeps a refused assertion on the form instead of ending the login", async () => {
    mockFinishAdminPasskeyVerification.mockResolvedValueOnce({
      challengeExpired: false,
      message: "That passkey was not accepted.",
      ok: false,
    });

    const { finishPasskeyVerificationAction } = await import("./actions");

    const result = await finishPasskeyVerificationAction(
      formData({ credential: CREDENTIAL, tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      message: "That passkey was not accepted.",
      ok: false,
    });
    expect(mockClearMfaChallenge).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a submission carrying no credential without calling the API", async () => {
    const { finishPasskeyVerificationAction } = await import("./actions");

    const result = await finishPasskeyVerificationAction(
      formData({ tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      message:
        "The passkey could not be used. Try again, or use another way to verify.",
      ok: false,
    });
    expect(mockFinishAdminPasskeyVerification).not.toHaveBeenCalled();
  });
});

describe("passkey enrollment actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockReadMfaChallenge.mockResolvedValue(challenge("enroll"));
    mockRedirect.mockImplementation((path: string) => {
      throw new Error(redirectsTo(path));
    });
  });

  it("hands the browser the options the API began the registration with", async () => {
    mockBeginAdminPasskeyRegistration.mockResolvedValueOnce({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });

    const { beginPasskeyRegistrationAction } = await import("./actions");

    const result = await beginPasskeyRegistrationAction(
      formData({ tenant_id: TENANT_ID })
    );

    expect(mockBeginAdminPasskeyRegistration).toHaveBeenCalledWith(
      TENANT_ID,
      "challenge-token",
      "en"
    );
    expect(result).toEqual({
      message: "",
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
  });

  it("keeps the recovery codes and signs the operator in, as confirming an authenticator does", async () => {
    mockFinishAdminPasskeyRegistration.mockResolvedValueOnce({
      ok: true,
      recoveryCodes: ["ABCDE-FGHJK"],
      session,
    });

    const { finishPasskeyRegistrationAction } = await import("./actions");

    const result = await finishPasskeyRegistrationAction(
      formData({ credential: CREDENTIAL, tenant_id: TENANT_ID })
    );

    expect(mockFinishAdminPasskeyRegistration).toHaveBeenCalledWith(
      TENANT_ID,
      "challenge-token",
      CREDENTIAL,
      "en"
    );
    expect(result).toEqual({
      message: "",
      ok: true,
      recoveryCodes: ["ABCDE-FGHJK"],
      signedIn: true,
    });
    expect(mockFinishMfaChallenge).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "enroll" })
    );
    expect(mockClearMfaChallenge).not.toHaveBeenCalled();
  });

  it("keeps a refused registration on the form", async () => {
    mockFinishAdminPasskeyRegistration.mockResolvedValueOnce({
      challengeExpired: false,
      message: "The passkey could not be registered. Try again.",
      ok: false,
    });

    const { finishPasskeyRegistrationAction } = await import("./actions");

    const result = await finishPasskeyRegistrationAction(
      formData({ credential: CREDENTIAL, tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      message: "The passkey could not be registered. Try again.",
      ok: false,
    });
    expect(mockFinishMfaChallenge).not.toHaveBeenCalled();
    expect(mockClearMfaChallenge).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("drops a challenge the API no longer honours and asks for the password again", async () => {
    mockFinishAdminPasskeyRegistration.mockResolvedValueOnce({
      challengeExpired: true,
      message: "This sign-in has expired.",
      ok: false,
    });

    const { finishPasskeyRegistrationAction } = await import("./actions");
    await expect(
      finishPasskeyRegistrationAction(
        formData({ credential: CREDENTIAL, tenant_id: TENANT_ID })
      )
    ).rejects.toThrow(
      redirectsTo("/login?next=%2Fseries&reason=session_revoked")
    );

    expect(mockClearMfaChallenge).toHaveBeenCalledOnce();
    expect(mockFinishMfaChallenge).not.toHaveBeenCalled();
    expect(mockWriteAdminSessionCookie).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockAssertSameOrigin.mockRejectedValue(new Error("cross-origin request"));
  });

  it.each([
    [
      "verifyMfaAction",
      "verify",
      async (actions: typeof import("./actions")) =>
        await actions.verifyMfaAction(
          null,
          formData({ code: "123456", tenant_id: TENANT_ID })
        ),
    ],
    [
      "beginPasskeyVerificationAction",
      "verify",
      async (actions: typeof import("./actions")) =>
        await actions.beginPasskeyVerificationAction(
          formData({ tenant_id: TENANT_ID })
        ),
    ],
    [
      "finishPasskeyVerificationAction",
      "verify",
      async (actions: typeof import("./actions")) =>
        await actions.finishPasskeyVerificationAction(
          formData({ credential: CREDENTIAL, tenant_id: TENANT_ID })
        ),
    ],
    [
      "startMfaEnrollmentAction",
      "enroll",
      async (actions: typeof import("./actions")) =>
        await actions.startMfaEnrollmentAction(
          null,
          formData({ tenant_id: TENANT_ID })
        ),
    ],
    [
      "confirmMfaEnrollmentAction",
      "enroll",
      async (actions: typeof import("./actions")) =>
        await actions.confirmMfaEnrollmentAction(
          null,
          formData({ code: "123456", tenant_id: TENANT_ID })
        ),
    ],
    [
      "beginPasskeyRegistrationAction",
      "enroll",
      async (actions: typeof import("./actions")) =>
        await actions.beginPasskeyRegistrationAction(
          formData({ tenant_id: TENANT_ID })
        ),
    ],
    [
      "finishPasskeyRegistrationAction",
      "enroll",
      async (actions: typeof import("./actions")) =>
        await actions.finishPasskeyRegistrationAction(
          formData({ credential: CREDENTIAL, tenant_id: TENANT_ID })
        ),
    ],
  ] as const)(
    "%s is refused before the challenge is read or anything is sent",
    async (_name, kind, run) => {
      mockReadMfaChallenge.mockResolvedValue(challenge(kind));

      await expect(run(await import("./actions"))).rejects.toThrow(
        "cross-origin request"
      );

      expect(mockReadMfaChallenge).not.toHaveBeenCalled();
      expect(mockVerifyAdminMfa).not.toHaveBeenCalled();
      expect(mockBeginAdminPasskeyVerification).not.toHaveBeenCalled();
      expect(mockFinishAdminPasskeyVerification).not.toHaveBeenCalled();
      expect(mockStartAdminMfaEnrollment).not.toHaveBeenCalled();
      expect(mockConfirmAdminMfaEnrollment).not.toHaveBeenCalled();
      expect(mockBeginAdminPasskeyRegistration).not.toHaveBeenCalled();
      expect(mockFinishAdminPasskeyRegistration).not.toHaveBeenCalled();
      expect(mockWriteAdminSessionCookie).not.toHaveBeenCalled();
      expect(mockFinishMfaChallenge).not.toHaveBeenCalled();
      expect(mockClearMfaChallenge).not.toHaveBeenCalled();
    }
  );
});
