import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as LocaleModule from "#lib/locale";
import type * as StepUpModule from "#lib/step-up";

const {
  mockAssertSameOrigin,
  mockGetPlatformLocale,
  mockResolveAccessToken,
  mockSendPlatformSmtpTestEmail,
  mockUpdatePlatformEmailSettings,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetPlatformLocale: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockSendPlatformSmtpTestEmail: vi.fn(),
  mockUpdatePlatformEmailSettings: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

// This browser holds a step-up token, so each Action reaches the call it
// makes; asking before the call is `lib/reauthentication.test.ts`'s.
vi.mock("#lib/step-up", async (importOriginal) => ({
  ...(await importOriginal<typeof StepUpModule>()),
  hasStepUpToken: () => Promise.resolve(true),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/audit-logs", () => ({
  platformAuditLogsCacheTag: "platform:audit-logs",
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("#lib/email-settings", () => ({
  platformEmailSettingsCacheTag: "platform:email-settings",
  sendPlatformSmtpTestEmail: mockSendPlatformSmtpTestEmail,
  updatePlatformEmailSettings: mockUpdatePlatformEmailSettings,
}));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return {
    ...actual,
    getPlatformLocale: mockGetPlatformLocale,
  };
});

const smtpFormData = (): FormData => {
  const formData = new FormData();
  formData.set("encryption", "starttls");
  formData.set("host", "smtp.example.com");
  formData.set("port", "587");
  formData.set("revision", "3");

  return formData;
};

describe("SMTP settings actions", () => {
  beforeEach(() => {
    vi.resetModules();
    mockResolveAccessToken.mockResolvedValue("session-token");
    mockGetPlatformLocale.mockResolvedValue("en");
  });

  it("clears the SMTP settings and the audit log once a save succeeds", async () => {
    mockUpdatePlatformEmailSettings.mockResolvedValueOnce({
      ok: true,
      settings: {},
    });

    const { updatePlatformEmailSettingsAction } = await import("./actions");

    await expect(
      updatePlatformEmailSettingsAction(null, smtpFormData())
    ).resolves.toMatchObject({ ok: true });
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:email-settings");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:audit-logs");
  });

  it("saves against the revision the form was rendered at", async () => {
    mockUpdatePlatformEmailSettings.mockResolvedValueOnce({
      ok: true,
      settings: {},
    });

    const { updatePlatformEmailSettingsAction } = await import("./actions");

    await updatePlatformEmailSettingsAction(null, smtpFormData());

    expect(mockUpdatePlatformEmailSettings).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 3n })
    );
  });

  // Only the remove control clears the stored password: a box opened and left
  // empty, or a mode the form does not post, keeps it.
  it.each([
    {
      mode: "clear",
      password: "",
      sent: { password: "", passwordUpdateMode: 3 },
    },
    {
      mode: "replace",
      password: "new-secret",
      sent: { password: "new-secret", passwordUpdateMode: 2 },
    },
    {
      mode: "replace",
      password: "",
      sent: { password: "", passwordUpdateMode: 1 },
    },
    {
      mode: "keep",
      password: "stray",
      sent: { password: "", passwordUpdateMode: 1 },
    },
    { mode: "3", password: "", sent: { password: "", passwordUpdateMode: 1 } },
  ])(
    "passes $mode with $password on to the API as $sent.passwordUpdateMode",
    async ({ mode, password, sent }) => {
      mockUpdatePlatformEmailSettings.mockResolvedValueOnce({
        ok: true,
        settings: {},
      });
      const formData = smtpFormData();
      formData.set("password_mode", mode);
      formData.set("password", password);

      const { updatePlatformEmailSettingsAction } = await import("./actions");

      await updatePlatformEmailSettingsAction(null, formData);

      expect(mockUpdatePlatformEmailSettings).toHaveBeenCalledWith(
        expect.objectContaining(sent)
      );
    }
  );

  it("keeps the stored password when the form posts no mode", async () => {
    mockUpdatePlatformEmailSettings.mockResolvedValueOnce({
      ok: true,
      settings: {},
    });
    const formData = smtpFormData();
    formData.set("password", "stray");

    const { updatePlatformEmailSettingsAction } = await import("./actions");

    await updatePlatformEmailSettingsAction(null, formData);

    expect(mockUpdatePlatformEmailSettings).toHaveBeenCalledWith(
      expect.objectContaining({ password: "", passwordUpdateMode: 1 })
    );
  });

  it("refuses a save that does not state a revision without calling the API", async () => {
    const formData = smtpFormData();
    formData.delete("revision");

    const { updatePlatformEmailSettingsAction } = await import("./actions");

    await expect(
      updatePlatformEmailSettingsAction(null, formData)
    ).resolves.toMatchObject({ ok: false });
    expect(mockUpdatePlatformEmailSettings).not.toHaveBeenCalled();
  });

  it.each(["0", "70000"])(
    "refuses port %s with the port message without calling the API",
    async (port) => {
      const formData = smtpFormData();
      formData.set("port", port);

      const { updatePlatformEmailSettingsAction } = await import("./actions");

      await expect(
        updatePlatformEmailSettingsAction(null, formData)
      ).resolves.toEqual({
        message: "Enter an integer port between 1 and 65535.",
        ok: false,
      });
      expect(mockUpdatePlatformEmailSettings).not.toHaveBeenCalled();
    }
  );

  it("saves port 587 when the port is left blank", async () => {
    mockUpdatePlatformEmailSettings.mockResolvedValueOnce({
      ok: true,
      settings: {},
    });
    const formData = smtpFormData();
    formData.set("port", "");

    const { updatePlatformEmailSettingsAction } = await import("./actions");

    await updatePlatformEmailSettingsAction(null, formData);

    expect(mockUpdatePlatformEmailSettings).toHaveBeenCalledWith(
      expect.objectContaining({ port: 587 })
    );
  });

  it("clears nothing when the save fails", async () => {
    mockUpdatePlatformEmailSettings.mockResolvedValueOnce({
      message: "Could not save the settings.",
      ok: false,
    });

    const { updatePlatformEmailSettingsAction } = await import("./actions");

    await updatePlatformEmailSettingsAction(null, smtpFormData());

    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("returns what the save refused about the username beside it", async () => {
    mockUpdatePlatformEmailSettings.mockResolvedValueOnce({
      fieldErrors: { username: "A password needs a username." },
      message: "Please check the information you entered.",
      ok: false,
    });

    const { updatePlatformEmailSettingsAction } = await import("./actions");

    await expect(
      updatePlatformEmailSettingsAction(null, smtpFormData())
    ).resolves.toEqual({
      fieldErrors: { username: "A password needs a username." },
      message: "Please check the information you entered.",
      ok: false,
    });
  });

  it("sends the test email with the posted settings and names its recipient", async () => {
    mockSendPlatformSmtpTestEmail.mockResolvedValueOnce({
      ok: true,
      recipientEmail: "someone@platform.example",
    });
    const formData = smtpFormData();
    formData.set("from_address", "no-reply@platform.example");
    formData.set("password", "new-secret");
    formData.set("password_mode", "replace");
    formData.set("recipient_email", "someone@platform.example");
    formData.set("recipient_type", "2");
    formData.set("reply_to", "support@platform.example");
    formData.set("username", "mailer");

    const { sendPlatformSmtpTestEmailAction } = await import("./actions");

    await expect(
      sendPlatformSmtpTestEmailAction(null, formData)
    ).resolves.toEqual({
      message: "Test email sent (to someone@platform.example).",
      ok: true,
      recipientEmail: "someone@platform.example",
    });
    expect(mockSendPlatformSmtpTestEmail).toHaveBeenCalledExactlyOnceWith({
      encryption: "starttls",
      fromAddress: "no-reply@platform.example",
      host: "smtp.example.com",
      locale: "en",
      password: "new-secret",
      passwordUpdateMode: 2,
      port: 587,
      recipientEmail: "someone@platform.example",
      recipientType: 2,
      replyTo: "support@platform.example",
      username: "mailer",
    });
    expect(mockUpdateTag).toHaveBeenCalledExactlyOnceWith(
      "platform:audit-logs"
    );
  });

  // Only the custom type sends to the typed address: anything else goes to the
  // operator who asked for the test.
  it.each([
    { posted: "1", sent: 1 },
    { posted: "2", sent: 2 },
    { posted: "9", sent: 1 },
    { posted: null, sent: 1 },
  ])(
    "sends the test email to recipient type $sent when the form posts $posted",
    async ({ posted, sent }) => {
      mockSendPlatformSmtpTestEmail.mockResolvedValueOnce({
        ok: true,
        recipientEmail: "someone@platform.example",
      });
      const formData = smtpFormData();

      if (posted !== null) {
        formData.set("recipient_type", posted);
      }

      const { sendPlatformSmtpTestEmailAction } = await import("./actions");

      await sendPlatformSmtpTestEmailAction(null, formData);

      expect(mockSendPlatformSmtpTestEmail).toHaveBeenCalledWith(
        expect.objectContaining({ recipientType: sent })
      );
    }
  );

  it("refuses a test send with an invalid port without calling the API", async () => {
    const formData = smtpFormData();
    formData.set("port", "0");

    const { sendPlatformSmtpTestEmailAction } = await import("./actions");

    await expect(
      sendPlatformSmtpTestEmailAction(null, formData)
    ).resolves.toEqual({
      message: "Enter an integer port between 1 and 65535.",
      ok: false,
    });
    expect(mockSendPlatformSmtpTestEmail).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("clears the audit log after a failed test send, which the API records too", async () => {
    mockSendPlatformSmtpTestEmail.mockResolvedValueOnce({
      message: "Could not send the test email.",
      ok: false,
    });

    const { sendPlatformSmtpTestEmailAction } = await import("./actions");

    await sendPlatformSmtpTestEmailAction(null, smtpFormData());

    expect(mockUpdateTag).toHaveBeenCalledWith("platform:audit-logs");
    expect(mockUpdateTag).not.toHaveBeenCalledWith("platform:email-settings");
  });

  it.each([
    {
      action: "updatePlatformEmailSettingsAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.updatePlatformEmailSettingsAction(null, smtpFormData()),
    },
    {
      action: "sendPlatformSmtpTestEmailAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.sendPlatformSmtpTestEmailAction(null, smtpFormData()),
    },
  ])(
    "$action refuses a cross-origin submission before calling the API",
    async ({ run }) => {
      mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

      await expect(run(await import("./actions"))).rejects.toThrow("forbidden");
      expect(mockUpdatePlatformEmailSettings).not.toHaveBeenCalled();
      expect(mockSendPlatformSmtpTestEmail).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});
