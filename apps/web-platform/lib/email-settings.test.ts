import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import {
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "@publira/utils/secret-update";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getPlatformEmailSettings,
  platformEmailSettingsCacheTag,
  sendPlatformSmtpTestEmail,
  updatePlatformEmailSettings,
} from "./email-settings";
import { TEST_EMAIL_RECIPIENT_TYPE_SELF } from "./email-settings-shared";

// The RPCs that ask for a re-authentication carry the session alone here: the
// step-up token beside it is read from a cookie these tests do not set.
vi.mock("./step-up", () => ({
  stepUpCallOptions: (sessionId: string) =>
    Promise.resolve({ headers: { Authorization: `Bearer ${sessionId}` } }),
}));

const {
  mockCacheLife,
  mockCacheTag,
  mockGetPlatformEmailSettings,
  mockGetLocale,
  mockResolveSessionId,
  mockSendPlatformSmtpTestEmail,
  mockUpdatePlatformEmailSettings,
  mockVerifyPlatformSession,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetPlatformEmailSettings: vi.fn(),
  mockGetLocale: vi.fn(),
  mockResolveSessionId: vi.fn(),
  mockSendPlatformSmtpTestEmail: vi.fn(),
  mockUpdatePlatformEmailSettings: vi.fn(),
  mockVerifyPlatformSession: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./auth-session", () => ({
  verifyPlatformSession: mockVerifyPlatformSession,
}));

vi.mock("./locale", () => ({
  getLocale: mockGetLocale,
}));

vi.mock("./api-client", () => ({
  SHARED_READ_CACHE_LIFE: "minutes",
  apiClient: {
    emailSettings: {
      getPlatformEmailSettings: mockGetPlatformEmailSettings,
      sendPlatformSmtpTestEmail: mockSendPlatformSmtpTestEmail,
      updatePlatformEmailSettings: mockUpdatePlatformEmailSettings,
    },
  },
  buildSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveSessionId,
}));

const passwordRefusedError = (message: string) =>
  new ConnectError(message, Code.InvalidArgument, undefined, [
    {
      desc: BadRequestSchema,
      value: { fieldViolations: [{ field: "password" }] },
    },
  ]);

const usernameWithoutEncryptionError = () =>
  new ConnectError(
    "a username is sent only over tls or starttls; choose one of them, or clear the username",
    Code.InvalidArgument,
    undefined,
    [
      {
        desc: BadRequestSchema,
        value: { fieldViolations: [{ field: "encryption" }] },
      },
    ]
  );

const usernameWithoutEncryptionMessage =
  "To authenticate with a username, choose TLS or STARTTLS: with None, the password would be sent unencrypted. To send without authenticating, clear the username.";

const smtpAuthenticationError = () =>
  new ConnectError(
    "smtp connection test failed",
    Code.FailedPrecondition,
    undefined,
    [
      {
        desc: ErrorInfoSchema,
        value: {
          domain: "publira",
          reason: "SMTP_TEST_AUTHENTICATION",
        },
      },
    ]
  );

beforeEach(() => {
  mockResolveSessionId.mockResolvedValue("sess_abc");
  mockGetLocale.mockResolvedValue("en");
  mockVerifyPlatformSession.mockResolvedValue({
    name: "Admin",
    publicId: "usr_1",
    role: "platform_super_admin",
  });
});

describe("getPlatformEmailSettings", () => {
  it("formats and returns SMTP settings", async () => {
    mockGetPlatformEmailSettings.mockResolvedValueOnce({
      settings: {
        encryption: "starttls",
        fromAddress: "noreply@example.com",
        hasPassword: true,
        host: "smtp.example.com",
        port: 587,
        replyTo: "support@example.com",
        revision: 4n,
        username: "mailer",
      },
    });

    await expect(getPlatformEmailSettings()).resolves.toEqual({
      ok: true,
      settings: {
        encryption: "starttls",
        fromAddress: "noreply@example.com",
        hasPassword: true,
        host: "smtp.example.com",
        port: 587,
        replyTo: "support@example.com",
        revision: 4n,
        username: "mailer",
      },
    });
    expect(mockGetPlatformEmailSettings).toHaveBeenCalledWith(
      {},
      { headers: { Authorization: "Bearer service-token" } }
    );
  });

  it("answers revision 0 when nothing has been saved yet", async () => {
    mockGetPlatformEmailSettings.mockResolvedValueOnce({ settings: {} });

    const result = await getPlatformEmailSettings();

    expect(result.ok && result.settings.revision).toBe(0n);
  });

  it("leaves the API uncalled when the session is rejected", async () => {
    mockVerifyPlatformSession.mockRejectedValueOnce(
      new Error("NEXT_REDIRECT:/login")
    );

    await expect(getPlatformEmailSettings()).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockGetPlatformEmailSettings).not.toHaveBeenCalled();
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetPlatformEmailSettings.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(getPlatformEmailSettings()).rejects.toThrow(
      "The request failed. Please try again later."
    );
    expect(mockCacheLife).toHaveBeenLastCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("updatePlatformEmailSettings", () => {
  const input = {
    encryption: "tls",
    expectedRevision: 3n,
    fromAddress: "noreply@example.com",
    host: "smtp.example.com",
    locale: "en",
    password: "secret",
    passwordUpdateMode: SECRET_UPDATE_MODE_REPLACE,
    port: 465,
    replyTo: "",
    username: "mailer",
  } as const;

  it("calls the save API with the revision it was rendered at and returns updated settings", async () => {
    mockUpdatePlatformEmailSettings.mockResolvedValueOnce({
      settings: {
        encryption: "tls",
        fromAddress: "noreply@example.com",
        hasPassword: true,
        host: "smtp.example.com",
        port: 465,
        replyTo: "",
        revision: 4n,
        username: "mailer",
      },
    });

    const result = await updatePlatformEmailSettings(input);

    expect(result).toEqual({
      ok: true,
      settings: {
        encryption: "tls",
        fromAddress: "noreply@example.com",
        hasPassword: true,
        host: "smtp.example.com",
        port: 465,
        replyTo: "",
        revision: 4n,
        username: "mailer",
      },
    });

    expect(mockUpdatePlatformEmailSettings).toHaveBeenCalledWith(
      {
        encryption: "tls",
        expectedRevision: 3n,
        fromAddress: "noreply@example.com",
        host: "smtp.example.com",
        password: "secret",
        passwordUpdateMode: SECRET_UPDATE_MODE_REPLACE,
        port: 465,
        replyTo: "",
        username: "mailer",
      },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
  });

  it("tells the operator to reload when another session saved first", async () => {
    mockUpdatePlatformEmailSettings.mockRejectedValueOnce(
      new ConnectError(
        "platform email settings have changed since they were read",
        Code.FailedPrecondition
      )
    );

    await expect(updatePlatformEmailSettings(input)).resolves.toEqual({
      message:
        "Another session changed the platform settings, so nothing was saved. Reload the screen and try again.",
      ok: false,
    });
  });

  it("says the API server is missing its secret encryption key", async () => {
    mockUpdatePlatformEmailSettings.mockRejectedValueOnce(
      new ConnectError(
        "secret encryption unavailable",
        Code.FailedPrecondition,
        undefined,
        [
          {
            desc: ErrorInfoSchema,
            value: {
              domain: "publira",
              reason: RPC_ERROR_REASON.secretEncryptionUnavailable,
            },
          },
        ]
      )
    );

    await expect(
      updatePlatformEmailSettings({ ...input, locale: "en" })
    ).resolves.toEqual({
      message:
        "The API server cannot encrypt or decrypt a saved secret because PUBLIRA_SECRET_ENCRYPTION_KEYS is unavailable. Configure the key and restart the API server.",
      ok: false,
    });
  });

  it("puts a password refused for want of a username on the username field", async () => {
    mockUpdatePlatformEmailSettings.mockRejectedValueOnce(
      new ConnectError(
        "username: username is required with a password",
        Code.InvalidArgument,
        undefined,
        [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field: "username" }] },
          },
        ]
      )
    );

    await expect(
      updatePlatformEmailSettings({ ...input, username: "" })
    ).resolves.toEqual({
      fieldErrors: {
        username:
          "A password needs a username. Enter the username, or remove the password to send without authenticating.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("puts a username refused over None on the encryption field", async () => {
    mockUpdatePlatformEmailSettings.mockRejectedValueOnce(
      usernameWithoutEncryptionError()
    );

    await expect(
      updatePlatformEmailSettings({ ...input, encryption: "none" })
    ).resolves.toEqual({
      fieldErrors: { encryption: usernameWithoutEncryptionMessage },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("puts a kept password refused for another server on the password field", async () => {
    mockUpdatePlatformEmailSettings.mockRejectedValueOnce(
      passwordRefusedError(
        "the saved password belongs to another server; give the password as well"
      )
    );

    await expect(
      updatePlatformEmailSettings({
        ...input,
        host: "smtp.elsewhere.example",
        password: "",
        passwordUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
      })
    ).resolves.toEqual({
      fieldErrors: {
        password:
          "The saved password is kept only for the server it was saved for. To save another host, port, username, or encryption, choose Change and enter the password again.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("words a refused password from the catalog", async () => {
    mockUpdatePlatformEmailSettings.mockRejectedValueOnce(
      passwordRefusedError("password is required")
    );

    await expect(
      updatePlatformEmailSettings({ ...input, password: "" })
    ).resolves.toEqual({
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("words a refused sender address from the catalog", async () => {
    mockUpdatePlatformEmailSettings.mockRejectedValueOnce(
      new ConnectError("from_address is required", Code.InvalidArgument)
    );

    await expect(updatePlatformEmailSettings(input)).resolves.toEqual({
      message: "The submitted values are invalid. Check them and try again.",
      ok: false,
    });
  });
});

describe("sendPlatformSmtpTestEmail", () => {
  it("returns the recipient from the connection test API", async () => {
    mockSendPlatformSmtpTestEmail.mockResolvedValueOnce({
      recipientEmail: "operator@example.com",
    });

    await expect(
      sendPlatformSmtpTestEmail({
        encryption: "starttls",
        fromAddress: "noreply@example.com",
        host: "smtp.example.com",
        locale: "en",
        password: "",
        passwordUpdateMode: 1,
        port: 587,
        recipientEmail: "",
        recipientType: TEST_EMAIL_RECIPIENT_TYPE_SELF,
        replyTo: "",
        username: "mailer",
      })
    ).resolves.toEqual({ ok: true, recipientEmail: "operator@example.com" });
  });

  it("renders SMTP test reasons in English and Japanese", async () => {
    const input = {
      encryption: "starttls",
      fromAddress: "noreply@example.com",
      host: "smtp.example.com",
      locale: "en" as const,
      password: "",
      passwordUpdateMode: 1,
      port: 587,
      recipientEmail: "",
      recipientType: TEST_EMAIL_RECIPIENT_TYPE_SELF,
      replyTo: "",
      username: "mailer",
    };

    mockSendPlatformSmtpTestEmail.mockRejectedValueOnce(
      smtpAuthenticationError()
    );
    await expect(sendPlatformSmtpTestEmail(input)).resolves.toEqual({
      message:
        "SMTP authentication failed. Check the SMTP settings and try again.",
      ok: false,
    });

    mockSendPlatformSmtpTestEmail.mockRejectedValueOnce(
      smtpAuthenticationError()
    );
    await expect(
      sendPlatformSmtpTestEmail({ ...input, locale: "ja" })
    ).resolves.toEqual({
      message:
        "SMTP認証に失敗しました。SMTPの設定を確認して再試行してください。",
      ok: false,
    });
  });

  it("says a username needs encryption when the test is refused for None", async () => {
    mockSendPlatformSmtpTestEmail.mockRejectedValueOnce(
      usernameWithoutEncryptionError()
    );

    await expect(
      sendPlatformSmtpTestEmail({
        encryption: "none",
        fromAddress: "noreply@example.com",
        host: "smtp.internal.example",
        locale: "en",
        password: "secret",
        passwordUpdateMode: SECRET_UPDATE_MODE_REPLACE,
        port: 25,
        recipientEmail: "",
        recipientType: TEST_EMAIL_RECIPIENT_TYPE_SELF,
        replyTo: "",
        username: "mailer",
      })
    ).resolves.toEqual({
      message: usernameWithoutEncryptionMessage,
      ok: false,
    });
  });
});

describe("email settings cache tag", () => {
  it("files the SMTP settings under the email-settings tag", async () => {
    mockGetPlatformEmailSettings.mockResolvedValueOnce({ settings: undefined });

    await getPlatformEmailSettings();

    expect(platformEmailSettingsCacheTag).toBe("platform:email-settings");
    expect(mockCacheTag).toHaveBeenCalledWith(platformEmailSettingsCacheTag);
    // Refreshed after a minute: `publiractl` writes the row straight to
    // Postgres, which clears no tag here.
    expect(mockCacheLife).toHaveBeenCalledWith("minutes");
  });
});
