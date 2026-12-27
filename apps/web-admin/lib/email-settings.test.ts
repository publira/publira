import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import {
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "@publira/utils/secret-update";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getTenantEmailSender,
  getTenantEmailSettings,
  sendTenantSmtpTestEmail,
  tenantEmailSettingsCacheTag,
  updateTenantEmailSettings,
} from "./email-settings";
import { TEST_EMAIL_RECIPIENT_TYPE_SELF } from "./email-settings-shared";
import { getMessagesFor } from "./messages";
import type { AdminMessageAccessor } from "./messages";
import {
  settingsErrorInfo,
  settingsFieldViolation,
  unstructuredSettingsError,
} from "./settings-error.test-helpers";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockGetTenantEmailSender,
  mockGetTenantEmailSettings,
  mockSendTenantSmtpTestEmail,
  mockUpdateTenantEmailSettings,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantEmailSender: vi.fn(),
  mockGetTenantEmailSettings: vi.fn(),
  mockSendTenantSmtpTestEmail: vi.fn(),
  mockUpdateTenantEmailSettings: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    emailSettings: {
      getTenantEmailSender: mockGetTenantEmailSender,
      getTenantEmailSettings: mockGetTenantEmailSettings,
      sendTenantSmtpTestEmail: mockSendTenantSmtpTestEmail,
      updateTenantEmailSettings: mockUpdateTenantEmailSettings,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

// The RPCs that ask for a re-authentication carry the session alone here: the
// step-up token beside it is read from a cookie these tests do not set.
vi.mock("./step-up", () => ({
  stepUpCallOptions: (sessionId: string) =>
    Promise.resolve({ headers: { Authorization: `Bearer ${sessionId}` } }),
}));

vi.mock("./session", () => ({ getAccessToken: mockGetAccessToken }));

const smtpSettingsInput = {
  encryption: "starttls",
  expectedRevision: 4n,
  fromAddress: "noreply@example.com",
  fromName: "",
  host: "smtp.example.com",
  password: "",
  passwordUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
  port: 587,
  replyTo: "",
  smtpOverrideEnabled: true,
  tenantId: "TENANT001",
  username: "mailer",
};

const smtpTestInput = {
  ...smtpSettingsInput,
  recipientEmail: "",
  recipientType: TEST_EMAIL_RECIPIENT_TYPE_SELF,
};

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

const passwordWithoutUsernameError = () =>
  new ConnectError(
    "username is required with a password",
    Code.InvalidArgument,
    undefined,
    [
      {
        desc: BadRequestSchema,
        value: { fieldViolations: [{ field: "username" }] },
      },
    ]
  );

const passwordWithoutUsernameMessage =
  "A password needs a username. Enter the username, or remove the password to send without authenticating.";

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

beforeEach(() => {
  vi.clearAllMocks();
  mockGetAccessToken.mockResolvedValue("sess_abc");
});

describe("sendTenantSmtpTestEmail", () => {
  it("renders SMTP test reasons in English and Japanese", async () => {
    mockSendTenantSmtpTestEmail.mockRejectedValueOnce(
      smtpAuthenticationError()
    );
    await expect(sendTenantSmtpTestEmail(smtpTestInput, "en")).resolves.toEqual(
      {
        message:
          "SMTP authentication failed. Check the SMTP settings and try again.",
        ok: false,
      }
    );

    mockSendTenantSmtpTestEmail.mockRejectedValueOnce(
      smtpAuthenticationError()
    );
    await expect(sendTenantSmtpTestEmail(smtpTestInput, "ja")).resolves.toEqual(
      {
        message:
          "SMTP認証に失敗しました。SMTPの設定を確認して再試行してください。",
        ok: false,
      }
    );
  });

  it("says a password needs a username when the test is refused for want of one", async () => {
    mockSendTenantSmtpTestEmail.mockRejectedValueOnce(
      passwordWithoutUsernameError()
    );

    await expect(
      sendTenantSmtpTestEmail({ ...smtpTestInput, username: "" }, "en")
    ).resolves.toEqual({ message: passwordWithoutUsernameMessage, ok: false });
  });

  it("says a username needs encryption when the test is refused for None", async () => {
    mockSendTenantSmtpTestEmail.mockRejectedValueOnce(
      usernameWithoutEncryptionError()
    );

    await expect(
      sendTenantSmtpTestEmail({ ...smtpTestInput, encryption: "none" }, "en")
    ).resolves.toEqual({
      message: usernameWithoutEncryptionMessage,
      ok: false,
    });
  });
  it.each([
    [
      "unavailable encryption",
      settingsErrorInfo("SECRET_ENCRYPTION_UNAVAILABLE", Code.InvalidArgument),
      (t: AdminMessageAccessor) =>
        t("admin.errors.secret_encryption_unavailable"),
    ],
    [
      "disabled override",
      settingsFieldViolation(
        "smtp_override_enabled",
        "",
        Code.FailedPrecondition
      ),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.test_override_required"),
    ],
    [
      "invalid recipient",
      settingsFieldViolation("recipient_email"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.test_recipient_invalid"),
    ],
    [
      "invalid recipient type",
      settingsFieldViolation("recipient_type"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.test_recipient_invalid"),
    ],
    [
      "unreadable stored password",
      settingsFieldViolation("password", "SMTP_STORED_PASSWORD_UNAVAILABLE"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.stored_password_unavailable"),
    ],
    [
      "saved password for another server",
      settingsFieldViolation("password", "SMTP_PASSWORD_SERVER_CHANGED"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.password_server_changed"),
    ],
    [
      "username with unencrypted transport",
      settingsFieldViolation("encryption", "SMTP_USERNAME_REQUIRES_TLS"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.username_requires_tls"),
    ],
    [
      "password without a username",
      settingsFieldViolation("username"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.username_required_with_password"),
    ],
  ] as const)(
    "localizes a refused connection test for %s",
    async (_name, error, message) => {
      mockSendTenantSmtpTestEmail.mockRejectedValueOnce(error);

      const t = await getMessagesFor("ja");

      await expect(
        sendTenantSmtpTestEmail(smtpTestInput, "ja")
      ).resolves.toEqual({ message: message(t), ok: false });
    }
  );
});

describe("updateTenantEmailSettings", () => {
  it("puts a password refused for want of a username on the username field", async () => {
    mockUpdateTenantEmailSettings.mockRejectedValueOnce(
      passwordWithoutUsernameError()
    );

    await expect(
      updateTenantEmailSettings({ ...smtpSettingsInput, username: "" }, "en")
    ).resolves.toEqual({
      fieldErrors: { username: passwordWithoutUsernameMessage },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("puts a username refused over None on the encryption field", async () => {
    mockUpdateTenantEmailSettings.mockRejectedValueOnce(
      usernameWithoutEncryptionError()
    );

    await expect(
      updateTenantEmailSettings(
        { ...smtpSettingsInput, encryption: "none" },
        "en"
      )
    ).resolves.toEqual({
      fieldErrors: { encryption: usernameWithoutEncryptionMessage },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("puts a kept password refused for another server on the password field", async () => {
    mockUpdateTenantEmailSettings.mockRejectedValueOnce(
      settingsFieldViolation("password", "SMTP_PASSWORD_SERVER_CHANGED")
    );

    await expect(
      updateTenantEmailSettings(
        { ...smtpSettingsInput, host: "smtp.elsewhere.example" },
        "en"
      )
    ).resolves.toEqual({
      fieldErrors: {
        password:
          "The saved password is kept only for the server it was saved for. To save another host, port, username, or encryption, choose Change and enter the password again.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("localizes a refused replacement password", async () => {
    mockUpdateTenantEmailSettings.mockRejectedValueOnce(
      settingsFieldViolation("password")
    );

    const t = await getMessagesFor("ja");

    await expect(
      updateTenantEmailSettings(
        {
          ...smtpSettingsInput,
          passwordUpdateMode: SECRET_UPDATE_MODE_REPLACE,
        },
        "ja"
      )
    ).resolves.toEqual({
      message: t("admin.settings.email.errors.password_required"),
      ok: false,
    });
  });

  it("sends the revision the form was rendered with", async () => {
    mockUpdateTenantEmailSettings.mockResolvedValueOnce({
      settings: { ...smtpSettingsInput, hasPassword: true, revision: 5n },
    });

    await expect(
      updateTenantEmailSettings(smtpSettingsInput, "en")
    ).resolves.toMatchObject({ ok: true, settings: { revision: 5n } });
    expect(mockUpdateTenantEmailSettings).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 4n }),
      expect.anything()
    );
  });

  it("asks for a reload when another save moved the settings on", async () => {
    mockUpdateTenantEmailSettings.mockRejectedValueOnce(
      new ConnectError(
        "tenant smtp settings changed",
        Code.FailedPrecondition,
        undefined,
        [
          {
            desc: ErrorInfoSchema,
            value: { domain: "publira", reason: "TENANT_SETTINGS_CHANGED" },
          },
        ]
      )
    );

    await expect(
      updateTenantEmailSettings(smtpSettingsInput, "en")
    ).resolves.toEqual({
      message:
        "Another operator changed the email settings while this page was open, so nothing was saved. Reload the page and enter the change again.",
      ok: false,
    });
  });

  it.each([
    [
      "unavailable encryption",
      settingsErrorInfo("SECRET_ENCRYPTION_UNAVAILABLE"),
      (t: AdminMessageAccessor) =>
        t("admin.errors.secret_encryption_unavailable"),
    ],
    [
      "stale settings",
      settingsErrorInfo("TENANT_SETTINGS_CHANGED"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.save_conflict"),
    ],
    [
      "missing host",
      settingsFieldViolation("host"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.host_required"),
    ],
    [
      "invalid port",
      settingsFieldViolation("port"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.validation.port_invalid"),
    ],
    [
      "invalid encryption",
      settingsFieldViolation("encryption"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.encryption_invalid"),
    ],
    [
      "invalid from address",
      settingsFieldViolation("from_address"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.from_address_invalid"),
    ],
    [
      "invalid reply-to address",
      settingsFieldViolation("reply_to"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.reply_to_invalid"),
    ],
    [
      "invalid password update mode",
      settingsFieldViolation("password_update_mode"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.email.errors.password_update_invalid"),
    ],
    [
      "invalid expected revision",
      settingsFieldViolation("expected_revision"),
      (t: AdminMessageAccessor) => t("errors.validation"),
    ],
    [
      "unstructured validation",
      unstructuredSettingsError(Code.InvalidArgument),
      (t: AdminMessageAccessor) => t("errors.rpc.invalid_argument"),
    ],
    [
      "unstructured precondition",
      unstructuredSettingsError(Code.FailedPrecondition),
      (t: AdminMessageAccessor) => t("admin.settings.email.failed"),
    ],
  ] as const)(
    "localizes a refused SMTP settings save for %s",
    async (_name, error, message) => {
      mockUpdateTenantEmailSettings.mockRejectedValueOnce(error);

      const t = await getMessagesFor("ja");

      await expect(
        updateTenantEmailSettings(smtpSettingsInput, "ja")
      ).resolves.toEqual({ message: message(t), ok: false });
    }
  );
});

describe("getTenantEmailSettings", () => {
  it("localizes an unstructured refusal when loading the settings", async () => {
    mockGetTenantEmailSettings.mockRejectedValueOnce(
      unstructuredSettingsError(Code.InvalidArgument)
    );

    const t = await getMessagesFor("ja");

    await expect(
      getTenantEmailSettings("TENANT001", "ja")
    ).resolves.toMatchObject({
      message: t("errors.rpc.invalid_argument"),
      ok: false,
    });
  });

  it("files the settings under the tenant email settings tag", async () => {
    mockGetTenantEmailSettings.mockResolvedValueOnce({
      settings: {
        encryption: "starttls",
        fromAddress: "noreply@example.com",
        fromName: "Publira",
        hasPassword: true,
        host: "smtp.example.com",
        port: 587,
        replyTo: "",
        revision: 7n,
        smtpOverrideEnabled: true,
        username: "mailer",
      },
    });

    const result = await getTenantEmailSettings("TENANT001", "en");

    expect(result).toMatchObject({ ok: true, settings: { revision: 7n } });
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:email-settings"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("asks for a sign-in and drops the cache entry without a session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const result = await getTenantEmailSettings("TENANT001", "en");

    expect(result).toMatchObject({ ok: false, requiresSignIn: true });
    expect(mockGetTenantEmailSettings).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("fails and drops the cache entry when the fetch fails", async () => {
    mockGetTenantEmailSettings.mockRejectedValueOnce(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const result = await getTenantEmailSettings("TENANT001", "en");

    expect(result).toMatchObject({ ok: false, requiresSignIn: false });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenantEmailSettings.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(getTenantEmailSettings("TENANT001", "en")).rejects.toThrow(
      Error
    );
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("tenantEmailSettingsCacheTag normalizes the tenant id", () => {
    expect(tenantEmailSettingsCacheTag("  TENANT001 ")).toBe(
      "tenant:TENANT001:email-settings"
    );
  });
});

describe("getTenantEmailSender", () => {
  it("answers the sender in force under the email settings tag, so a save there reaches it", async () => {
    mockGetTenantEmailSender.mockResolvedValueOnce({
      fromAddress: "noreply@mail.example.com",
    });

    const result = await getTenantEmailSender("TENANT001", "en");

    expect(result).toEqual({
      fromAddress: "noreply@mail.example.com",
      ok: true,
    });
    expect(mockGetTenantEmailSender).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer sess_abc" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:email-settings"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("answers an empty sender where the settings in force name none", async () => {
    mockGetTenantEmailSender.mockResolvedValueOnce({ fromAddress: "" });

    await expect(getTenantEmailSender("TENANT001", "en")).resolves.toEqual({
      fromAddress: "",
      ok: true,
    });
  });

  it("asks for a sign-in and drops the cache entry without a session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const result = await getTenantEmailSender("TENANT001", "en");

    expect(result).toMatchObject({ ok: false, requiresSignIn: true });
    expect(mockGetTenantEmailSender).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("says the sender could not be read and drops the cache entry when the fetch fails", async () => {
    mockGetTenantEmailSender.mockRejectedValueOnce(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const result = await getTenantEmailSender("TENANT001", "en");

    expect(result).toMatchObject({ ok: false, requiresSignIn: false });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenantEmailSender.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(getTenantEmailSender("TENANT001", "en")).rejects.toThrow(
      Error
    );
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("asks for a sign-in when the API rejects the session", async () => {
    mockGetTenantEmailSender.mockRejectedValueOnce(
      new ConnectError("session expired", Code.Unauthenticated)
    );

    await expect(
      getTenantEmailSender("TENANT001", "en")
    ).resolves.toMatchObject({ ok: false, requiresSignIn: true });
  });
});
