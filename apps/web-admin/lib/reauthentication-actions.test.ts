import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { endSessionOnce, expectSignInRedirect } from "./auth-session.testing";

const {
  mockAssertSameOrigin,
  mockBeginAdminPasskeyConfirmation,
  mockGetAccessToken,
  mockReauthenticateAdmin,
  mockStartProviderSignIn,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockBeginAdminPasskeyConfirmation: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockReauthenticateAdmin: vi.fn(),
  mockStartProviderSignIn: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("./auth-session.testing");

  return requestWithoutSession;
});

vi.mock("./action-messages", () => ({
  getActionLocale: () => Promise.resolve("en"),
}));

vi.mock("./mfa", () => ({
  beginAdminPasskeyConfirmation: mockBeginAdminPasskeyConfirmation,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("./reauthentication", () => ({
  reauthenticateAdmin: mockReauthenticateAdmin,
}));

vi.mock("./provider-sign-in", () => ({
  startProviderSignIn: mockStartProviderSignIn,
}));

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const proofFormData = (fields: Record<string, string> = {}): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./reauthentication-actions");
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("reauthenticateAction", () => {
  it("proves the operator with the password typed in", async () => {
    mockReauthenticateAdmin.mockResolvedValueOnce({ ok: true });
    const { reauthenticateAction } = await import("./reauthentication-actions");

    const result = await reauthenticateAction(
      null,
      proofFormData({ password: "correct horse battery staple" })
    );

    expect(result).toEqual({ message: "", ok: true });
    expect(mockReauthenticateAdmin).toHaveBeenCalledWith(
      TENANT_ID,
      { password: "correct horse battery staple" },
      "en"
    );
  });

  it("sends a write without a session to sign-in", async () => {
    await endSessionOnce(mockGetAccessToken);
    const { reauthenticateAction } = await import("./reauthentication-actions");

    await expectSignInRedirect(
      reauthenticateAction(
        null,
        proofFormData({ password: "correct horse battery staple" })
      )
    );
    expect(mockReauthenticateAdmin).not.toHaveBeenCalled();
  });

  it("sends the code in place of a password, and not the passkey beside it", async () => {
    mockReauthenticateAdmin.mockResolvedValueOnce({ ok: true });
    const { reauthenticateAction } = await import("./reauthentication-actions");

    await reauthenticateAction(
      null,
      proofFormData({
        confirmation_code: " 123456 ",
        confirmation_credential: '{"id":"credential"}',
      })
    );

    expect(mockReauthenticateAdmin).toHaveBeenCalledWith(
      TENANT_ID,
      { confirmation: { code: "123456", passkeyCredentialJson: "" } },
      "en"
    );
  });

  it("sends the passkey's assertion when no code was typed", async () => {
    mockReauthenticateAdmin.mockResolvedValueOnce({ ok: true });
    const { reauthenticateAction } = await import("./reauthentication-actions");

    await reauthenticateAction(
      null,
      proofFormData({ confirmation_credential: '{"id":"credential"}' })
    );

    expect(mockReauthenticateAdmin).toHaveBeenCalledWith(
      TENANT_ID,
      {
        confirmation: {
          code: "",
          passkeyCredentialJson: '{"id":"credential"}',
        },
      },
      "en"
    );
  });

  it("asks for the password beside the field when no proof was given", async () => {
    const { reauthenticateAction } = await import("./reauthentication-actions");

    const result = await reauthenticateAction(
      null,
      proofFormData({ password: "" })
    );

    expect(result).toEqual({
      fieldErrors: { password: "Enter your password." },
      message: "Enter your password.",
      ok: false,
    });
    expect(mockReauthenticateAdmin).not.toHaveBeenCalled();
  });

  it("asks for a code when the form shows no password field", async () => {
    const { reauthenticateAction } = await import("./reauthentication-actions");

    await expect(
      reauthenticateAction(null, proofFormData({ confirmation_code: "" }))
    ).resolves.toEqual({ message: "Enter the code.", ok: false });
    expect(mockReauthenticateAdmin).not.toHaveBeenCalled();
  });

  it("refuses a form that lost its tenant before anything is sent", async () => {
    const { reauthenticateAction } = await import("./reauthentication-actions");

    const result = await reauthenticateAction(
      null,
      proofFormData({ password: "secret", tenant_id: "" })
    );

    expect(result).toEqual({ message: "The tenant ID is missing.", ok: false });
    expect(mockReauthenticateAdmin).not.toHaveBeenCalled();
  });

  it("passes on what the API refused, field errors and all", async () => {
    mockReauthenticateAdmin.mockResolvedValueOnce({
      fieldErrors: { password: "The password is incorrect." },
      message: "The password is incorrect.",
      ok: false,
    });
    const { reauthenticateAction } = await import("./reauthentication-actions");

    const result = await reauthenticateAction(
      null,
      proofFormData({ password: "wrong" })
    );

    expect(result).toEqual({
      fieldErrors: { password: "The password is incorrect." },
      message: "The password is incorrect.",
      ok: false,
    });
  });
});

describe("beginReauthenticationPasskeyAction", () => {
  it("hands back the options the API began the assertion with", async () => {
    mockBeginAdminPasskeyConfirmation.mockResolvedValueOnce({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });

    const { beginReauthenticationPasskeyAction } =
      await import("./reauthentication-actions");

    const result = await beginReauthenticationPasskeyAction(proofFormData());

    expect(result).toEqual({
      message: "",
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
    expect(mockBeginAdminPasskeyConfirmation).toHaveBeenCalledWith(
      TENANT_ID,
      "en"
    );
  });

  it("sends a request without a session to sign-in", async () => {
    await endSessionOnce(mockGetAccessToken);

    const { beginReauthenticationPasskeyAction } =
      await import("./reauthentication-actions");

    await expectSignInRedirect(
      beginReauthenticationPasskeyAction(proofFormData())
    );
    expect(mockBeginAdminPasskeyConfirmation).not.toHaveBeenCalled();
  });

  it("refuses a form that lost its tenant before anything is sent", async () => {
    const { beginReauthenticationPasskeyAction } =
      await import("./reauthentication-actions");

    const result = await beginReauthenticationPasskeyAction(
      proofFormData({ tenant_id: "" })
    );

    expect(result).toEqual({ message: "The tenant ID is missing.", ok: false });
    expect(mockBeginAdminPasskeyConfirmation).not.toHaveBeenCalled();
  });

  it("passes on what the API refused", async () => {
    mockBeginAdminPasskeyConfirmation.mockResolvedValueOnce({
      message: "This account has no passkey.",
      ok: false,
    });

    const { beginReauthenticationPasskeyAction } =
      await import("./reauthentication-actions");

    const result = await beginReauthenticationPasskeyAction(proofFormData());

    expect(result).toEqual({
      message: "This account has no passkey.",
      ok: false,
    });
  });
});

describe("startReauthenticationAction", () => {
  it("answers where the window goes, and the attempt its outcome is reported under", async () => {
    mockStartProviderSignIn.mockResolvedValueOnce("https://provider.example/");

    const { startReauthenticationAction } =
      await import("./reauthentication-actions");

    const started = await startReauthenticationAction(TENANT_ID, "google");

    expect(started).toEqual({
      attempt: expect.any(String),
      url: "https://provider.example/",
    });
    expect(mockStartProviderSignIn).toHaveBeenCalledWith(TENANT_ID, "google", {
      accessToken: "session-token",
      attempt: started?.attempt,
      intent: "reauthenticate",
    });
  });

  it("starts nothing for a tenant that is not one", async () => {
    const { startReauthenticationAction } =
      await import("./reauthentication-actions");

    await expect(
      startReauthenticationAction("not-a-tenant", "google")
    ).resolves.toBeNull();
    expect(mockStartProviderSignIn).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );
  });

  it("reauthenticateAction is refused before anything is sent", async () => {
    const { reauthenticateAction } = await import("./reauthentication-actions");

    await expect(
      reauthenticateAction(null, proofFormData({ password: "secret" }))
    ).rejects.toThrow("cross-origin request");

    expect(mockReauthenticateAdmin).not.toHaveBeenCalled();
  });

  it("beginReauthenticationPasskeyAction is refused before anything is sent", async () => {
    const { beginReauthenticationPasskeyAction } =
      await import("./reauthentication-actions");

    await expect(
      beginReauthenticationPasskeyAction(proofFormData())
    ).rejects.toThrow("cross-origin request");

    expect(mockBeginAdminPasskeyConfirmation).not.toHaveBeenCalled();
  });
});
