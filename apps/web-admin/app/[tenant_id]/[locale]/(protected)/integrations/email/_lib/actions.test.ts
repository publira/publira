import {
  SECRET_UPDATE_MODE_CLEAR,
  SECRET_UPDATE_MODE_REPLACE,
  SECRET_UPDATE_MODE_UNCHANGED,
} from "@publira/utils/secret-update";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";
import {
  TEST_EMAIL_RECIPIENT_TYPE_CUSTOM,
  TEST_EMAIL_RECIPIENT_TYPE_SELF,
} from "#lib/email-settings-shared";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockGetAccessToken,
  mockGetInboundEmailProvider,
  mockGetMailEventProvider,
  mockSendTenantSmtpTestEmail,
  mockUpdateTag,
  mockUpdateTenantEmailSettings,
  mockUpdateTenantInboundEmailSettings,
  mockUpdateTenantMailEventSettings,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetInboundEmailProvider: vi.fn(),
  mockGetMailEventProvider: vi.fn(),
  mockSendTenantSmtpTestEmail: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockUpdateTenantEmailSettings: vi.fn(),
  mockUpdateTenantInboundEmailSettings: vi.fn(),
  mockUpdateTenantMailEventSettings: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/email-settings", () => ({
  sendTenantSmtpTestEmail: mockSendTenantSmtpTestEmail,
  tenantEmailSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:email-settings`,
  updateTenantEmailSettings: mockUpdateTenantEmailSettings,
}));

vi.mock("#lib/inbound-email-settings", () => ({
  getInboundEmailProvider: mockGetInboundEmailProvider,
  tenantInboundEmailSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:inbound-email-settings`,
  updateTenantInboundEmailSettings: mockUpdateTenantInboundEmailSettings,
}));

vi.mock("#lib/mail-event-settings", () => ({
  getMailEventProvider: mockGetMailEventProvider,
  tenantMailEventSettingsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:mail-event-settings`,
  updateTenantMailEventSettings: mockUpdateTenantMailEventSettings,
}));

const textFormData = (values: Record<string, string>): FormData => {
  const formData = new FormData();

  for (const [name, value] of Object.entries(values)) {
    formData.set(name, value);
  }

  return formData;
};

const smtpFormData = (): FormData =>
  textFormData({
    encryption: "starttls",
    from_address: "noreply@example.com",
    from_name: "Publira",
    host: "smtp.example.com",
    port: "587",
    revision: "4",
    smtp_override_enabled: "on",
    tenant_id: TENANT_ID,
    username: "mailer",
  });

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("updateTenantEmailSettingsAction", () => {
  const savedSmtpSettings = {
    encryption: "starttls",
    fromAddress: "noreply@example.com",
    fromName: "Publira",
    hasPassword: true,
    host: "smtp.example.com",
    port: 587,
    replyTo: "",
    revision: 5n,
    smtpOverrideEnabled: true,
    username: "mailer",
  };

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("clears the email settings tag so the saved SMTP host is on the screen at once", async () => {
    mockUpdateTenantEmailSettings.mockResolvedValueOnce({
      ok: true,
      settings: savedSmtpSettings,
    });

    const { updateTenantEmailSettingsAction } = await import("./actions");

    const result = await updateTenantEmailSettingsAction(null, smtpFormData());

    expect(result).toEqual({
      message: "The email settings were saved.",
      ok: true,
      settings: savedSmtpSettings,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:email-settings`
    );
  });

  it("sends each field of the form under its own name", async () => {
    mockUpdateTenantEmailSettings.mockResolvedValueOnce({
      ok: true,
      settings: savedSmtpSettings,
    });

    const { updateTenantEmailSettingsAction } = await import("./actions");
    const formData = smtpFormData();
    formData.set("reply_to", "support@example.com");

    await updateTenantEmailSettingsAction(null, formData);

    expect(mockUpdateTenantEmailSettings).toHaveBeenCalledWith(
      {
        encryption: "starttls",
        expectedRevision: 4n,
        fromAddress: "noreply@example.com",
        fromName: "Publira",
        host: "smtp.example.com",
        password: "",
        passwordUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
        port: 587,
        // A save parses the same form as the connection test, whose recipient
        // it does not post.
        recipientEmail: "",
        recipientType: TEST_EMAIL_RECIPIENT_TYPE_SELF,
        replyTo: "support@example.com",
        smtpOverrideEnabled: true,
        tenantId: TENANT_ID,
        username: "mailer",
      },
      "en"
    );
  });

  it("leaves the cache alone when the save fails", async () => {
    mockUpdateTenantEmailSettings.mockResolvedValueOnce({
      message: "Could not save the email settings.",
      ok: false,
    });

    const { updateTenantEmailSettingsAction } = await import("./actions");

    await updateTenantEmailSettingsAction(null, smtpFormData());

    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  // Removing the stored password takes its remove control, which is how a
  // relay that takes no credentials replaces one that did.
  it("passes a removed password on as such", async () => {
    mockUpdateTenantEmailSettings.mockResolvedValueOnce({
      ok: true,
      settings: { ...savedSmtpSettings, hasPassword: false, username: "" },
    });

    const { updateTenantEmailSettingsAction } = await import("./actions");
    const formData = smtpFormData();
    formData.set("username", "");
    formData.set("password_mode", "clear");

    await updateTenantEmailSettingsAction(null, formData);

    expect(mockUpdateTenantEmailSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        password: "",
        passwordUpdateMode: SECRET_UPDATE_MODE_CLEAR,
        username: "",
      }),
      "en"
    );
  });

  // An opened box left empty means what it does for every other stored
  // secret, and only the values the form posts name a mode: anything else
  // keeps the stored password rather than removing it.
  it.each([
    { mode: "replace", password: "" },
    { mode: "keep", password: "stray" },
    { mode: "3", password: "" },
    { mode: undefined, password: "" },
  ])(
    "keeps the stored password for mode $mode with $password entered",
    async ({ mode, password }) => {
      mockUpdateTenantEmailSettings.mockResolvedValueOnce({
        ok: true,
        settings: savedSmtpSettings,
      });

      const { updateTenantEmailSettingsAction } = await import("./actions");
      const formData = smtpFormData();
      formData.set("password", password);

      if (mode !== undefined) {
        formData.set("password_mode", mode);
      }

      await updateTenantEmailSettingsAction(null, formData);

      expect(mockUpdateTenantEmailSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          password: "",
          passwordUpdateMode: SECRET_UPDATE_MODE_UNCHANGED,
        }),
        "en"
      );
    }
  );

  it("passes a password entered in the opened box on as a replacement", async () => {
    mockUpdateTenantEmailSettings.mockResolvedValueOnce({
      ok: true,
      settings: savedSmtpSettings,
    });

    const { updateTenantEmailSettingsAction } = await import("./actions");
    const formData = smtpFormData();
    formData.set("password", "new-secret");
    formData.set("password_mode", "replace");

    await updateTenantEmailSettingsAction(null, formData);

    expect(mockUpdateTenantEmailSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        password: "new-secret",
        passwordUpdateMode: SECRET_UPDATE_MODE_REPLACE,
      }),
      "en"
    );
  });

  it("sends the revision the form was rendered with as the expected one", async () => {
    mockUpdateTenantEmailSettings.mockResolvedValueOnce({
      ok: true,
      settings: savedSmtpSettings,
    });

    const { updateTenantEmailSettingsAction } = await import("./actions");

    await updateTenantEmailSettingsAction(null, smtpFormData());

    expect(mockUpdateTenantEmailSettings).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 4n }),
      "en"
    );
  });

  // Without the revision the API would take the save for one made over
  // nothing saved yet, which is not what the form was rendered with.
  it.each([
    { revision: undefined },
    { revision: "" },
    { revision: "-1" },
    { revision: "4.5" },
  ])(
    "asks for a reload instead of saving with revision $revision",
    async ({ revision }) => {
      const { updateTenantEmailSettingsAction } = await import("./actions");
      const formData = smtpFormData();

      if (revision === undefined) {
        formData.delete("revision");
      } else {
        formData.set("revision", revision);
      }

      await expect(
        updateTenantEmailSettingsAction(null, formData)
      ).resolves.toEqual({
        message: "Reload the page and enter the change again.",
        ok: false,
      });
      expect(mockUpdateTenantEmailSettings).not.toHaveBeenCalled();
    }
  );

  it("refuses a port that is not a whole number before asking the API", async () => {
    const { updateTenantEmailSettingsAction } = await import("./actions");
    const formData = smtpFormData();
    formData.set("port", "58.7");

    await expect(
      updateTenantEmailSettingsAction(null, formData)
    ).resolves.toEqual({
      fieldErrors: { port: "Enter an integer port between 1 and 65535." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantEmailSettings).not.toHaveBeenCalled();
  });

  it("puts the refusal of a password without a username on the username field", async () => {
    const refusal =
      "A password needs a username. Enter the username, or remove the password to send without authenticating.";

    mockUpdateTenantEmailSettings.mockResolvedValueOnce({
      fieldErrors: { username: refusal },
      message: "Please check the information you entered.",
      ok: false,
    });

    const { updateTenantEmailSettingsAction } = await import("./actions");

    await expect(
      updateTenantEmailSettingsAction(null, smtpFormData())
    ).resolves.toEqual({
      fieldErrors: { username: refusal },
      message: "Please check the information you entered.",
      ok: false,
    });
  });
});

describe("sendTenantSmtpTestEmailAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("sends the test with the settings on the form and names who it went to", async () => {
    mockSendTenantSmtpTestEmail.mockResolvedValueOnce({
      ok: true,
      recipientEmail: "ops@example.com",
    });

    const { sendTenantSmtpTestEmailAction } = await import("./actions");
    const formData = smtpFormData();
    formData.set("password_mode", "replace");
    formData.set("password", "relay-password");
    formData.set("recipient_type", String(TEST_EMAIL_RECIPIENT_TYPE_CUSTOM));
    formData.set("recipient_email", " ops@example.com ");
    formData.set("reply_to", "support@example.com");

    const result = await sendTenantSmtpTestEmailAction(null, formData);

    expect(result).toEqual({
      message: "The test message was sent to ops@example.com.",
      ok: true,
      recipientEmail: "ops@example.com",
    });
    expect(mockSendTenantSmtpTestEmail).toHaveBeenCalledWith(
      {
        encryption: "starttls",
        fromAddress: "noreply@example.com",
        fromName: "Publira",
        host: "smtp.example.com",
        password: "relay-password",
        passwordUpdateMode: SECRET_UPDATE_MODE_REPLACE,
        port: 587,
        recipientEmail: "ops@example.com",
        recipientType: TEST_EMAIL_RECIPIENT_TYPE_CUSTOM,
        replyTo: "support@example.com",
        smtpOverrideEnabled: true,
        tenantId: TENANT_ID,
        username: "mailer",
      },
      "en"
    );
    // A test saves nothing, so no cached read is out of date after it.
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("says what is wrong with a field in its own message, before calling the API", async () => {
    const { sendTenantSmtpTestEmailAction } = await import("./actions");
    const formData = smtpFormData();
    formData.set("port", "58.7");

    const result = await sendTenantSmtpTestEmailAction(null, formData);

    expect(result).toEqual({
      message: "Enter an integer port between 1 and 65535.",
      ok: false,
    });
    expect(mockSendTenantSmtpTestEmail).not.toHaveBeenCalled();
  });

  it("passes on why the test could not be sent", async () => {
    mockSendTenantSmtpTestEmail.mockResolvedValueOnce({
      message: "The SMTP server refused the connection.",
      ok: false,
    });

    const { sendTenantSmtpTestEmailAction } = await import("./actions");
    const result = await sendTenantSmtpTestEmailAction(null, smtpFormData());

    expect(result).toEqual({
      message: "The SMTP server refused the connection.",
      ok: false,
    });
  });
});

const resend = {
  displayName: "Resend",
  fields: [
    { name: "api_key", required: true, secret: true },
    { name: "webhook_secret", required: true, secret: true },
  ],
  id: "resend",
  webhookPath: "/api/v1/webhook/email/resend",
};

const storedInboundSettings = {
  domain: "reply.comics.example",
  enabled: true,
  fields: [
    { configured: true, hint: "re_••••••••KLMN", name: "api_key" },
    { configured: true, hint: "whsec_••••••••WXYZ", name: "webhook_secret" },
  ],
  provider: "resend",
  ready: true,
};

const inboundFormData = (values: Record<string, string> = {}): FormData =>
  textFormData({
    credential_api_key: "re_NEW",
    credential_api_key_mode: "replace",
    credential_webhook_secret: "whsec_NEW",
    credential_webhook_secret_mode: "replace",
    domain: "reply.comics.example",
    enabled: "on",
    provider: "resend",
    tenant_id: TENANT_ID,
    ...values,
  });

describe("updateTenantInboundEmailSettingsAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetInboundEmailProvider.mockImplementation(
      (_tenantId: string, providerId: string) =>
        Promise.resolve(
          providerId === resend.id
            ? { ok: true, provider: resend }
            : { message: "Choose an inbound email provider.", ok: false }
        )
    );
  });

  it("saves the provider, the domain, and the credentials, then clears the tag", async () => {
    mockUpdateTenantInboundEmailSettings.mockResolvedValueOnce({
      ok: true,
      settings: storedInboundSettings,
    });

    const { updateTenantInboundEmailSettingsAction } =
      await import("./actions");

    const result = await updateTenantInboundEmailSettingsAction(
      null,
      inboundFormData({ domain: "  reply.comics.example  " })
    );

    expect(result).toEqual({
      message: "The inbound email settings were saved.",
      ok: true,
    });
    expect(mockUpdateTenantInboundEmailSettings).toHaveBeenCalledWith(
      {
        domain: "reply.comics.example",
        enabled: true,
        fields: [
          { mode: 2, name: "api_key", value: "re_NEW" },
          { mode: 2, name: "webhook_secret", value: "whsec_NEW" },
        ],
        provider: "resend",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:inbound-email-settings`
    );
  });

  it("turns inbound email off without a domain or credentials", async () => {
    mockUpdateTenantInboundEmailSettings.mockResolvedValueOnce({
      ok: true,
      settings: { ...storedInboundSettings, enabled: false, ready: false },
    });

    const { updateTenantInboundEmailSettingsAction } =
      await import("./actions");

    const result = await updateTenantInboundEmailSettingsAction(
      null,
      textFormData({
        credential_api_key_mode: "replace",
        credential_webhook_secret_mode: "replace",
        domain: "",
        provider: "resend",
        tenant_id: TENANT_ID,
      })
    );

    expect(result?.ok).toBe(true);
    expect(mockUpdateTenantInboundEmailSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: "",
        enabled: false,
        fields: [
          { mode: 1, name: "api_key", value: "" },
          { mode: 1, name: "webhook_secret", value: "" },
        ],
      }),
      "en"
    );
  });

  it("asks for the domain and every required credential before turning it on", async () => {
    const { updateTenantInboundEmailSettingsAction } =
      await import("./actions");

    const withoutDomain = await updateTenantInboundEmailSettingsAction(
      null,
      inboundFormData({ domain: "" })
    );

    expect(withoutDomain).toEqual({
      fieldErrors: {
        domain: "Enter the inbound domain to turn inbound email on.",
      },
      message: expect.any(String),
      ok: false,
    });

    const withoutSecret = await updateTenantInboundEmailSettingsAction(
      null,
      inboundFormData({
        credential_webhook_secret: "",
        credential_webhook_secret_configured: "0",
      })
    );

    expect(withoutSecret).toEqual({
      fieldErrors: {
        credential_webhook_secret: "Enter this value to turn inbound email on.",
      },
      message: expect.any(String),
      ok: false,
    });
    expect(mockUpdateTenantInboundEmailSettings).not.toHaveBeenCalled();
  });

  it("refuses a provider the server does not register", async () => {
    const { updateTenantInboundEmailSettingsAction } =
      await import("./actions");

    const result = await updateTenantInboundEmailSettingsAction(
      null,
      inboundFormData({ provider: "mailgun" })
    );

    expect(result).toEqual({
      message: "Choose an inbound email provider.",
      ok: false,
    });
    expect(mockUpdateTenantInboundEmailSettings).not.toHaveBeenCalled();
  });

  it("puts the server's refusal of the domain on the domain field", async () => {
    mockUpdateTenantInboundEmailSettings.mockResolvedValueOnce({
      domainInvalid: true,
      message: "Check the highlighted fields.",
      ok: false,
    });

    const { updateTenantInboundEmailSettingsAction } =
      await import("./actions");

    const result = await updateTenantInboundEmailSettingsAction(
      null,
      inboundFormData({ domain: "not a domain" })
    );

    expect(result).toEqual({
      fieldErrors: {
        domain: "Enter a domain name such as reply.example.com.",
      },
      message: "Check the highlighted fields.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const sesEvents = {
  displayName: "Amazon SES",
  fields: [
    { name: "webhook_token", required: true, secret: true },
    { name: "topic_arn", required: true, secret: false },
  ],
  id: "ses",
  webhookPath: "/api/v1/webhook/mail-events/ses",
};

const TOPIC_ARN = "arn:aws:sns:us-east-1:123456789012:publira-mail-events";
const WEBHOOK_TOKEN = "a-webhook-token-of-32-characters";

const mailEventFormData = (values: Record<string, string> = {}): FormData =>
  textFormData({
    credential_topic_arn: TOPIC_ARN,
    credential_topic_arn_mode: "replace",
    credential_webhook_token: WEBHOOK_TOKEN,
    credential_webhook_token_mode: "replace",
    enabled: "on",
    provider: "ses",
    revision: "2",
    tenant_id: TENANT_ID,
    ...values,
  });

describe("updateTenantMailEventSettingsAction", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetMailEventProvider.mockResolvedValue({
      ok: true,
      provider: sesEvents,
    });
    mockUpdateTenantMailEventSettings.mockResolvedValue({
      ok: true,
      settings: {},
    });
  });

  it("saves the provider and its credentials on the revision the form was rendered with, then clears the tag", async () => {
    const { updateTenantMailEventSettingsAction } = await import("./actions");

    const result = await updateTenantMailEventSettingsAction(
      null,
      mailEventFormData()
    );

    expect(result).toEqual({
      message: "The bounce and complaint settings were saved.",
      ok: true,
    });
    expect(mockUpdateTenantMailEventSettings).toHaveBeenCalledWith(
      {
        enabled: true,
        expectedRevision: 2n,
        fields: [
          {
            mode: SECRET_UPDATE_MODE_REPLACE,
            name: "webhook_token",
            value: WEBHOOK_TOKEN,
          },
          {
            mode: SECRET_UPDATE_MODE_REPLACE,
            name: "topic_arn",
            value: TOPIC_ARN,
          },
        ],
        provider: "ses",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:mail-event-settings`
    );
  });

  it("asks for every required credential before turning reports on", async () => {
    const { updateTenantMailEventSettingsAction } = await import("./actions");

    await expect(
      updateTenantMailEventSettingsAction(
        null,
        mailEventFormData({
          credential_webhook_token: "",
          credential_webhook_token_configured: "0",
        })
      )
    ).resolves.toEqual({
      fieldErrors: {
        credential_webhook_token: "Enter this value to accept reports.",
      },
      message: expect.any(String),
      ok: false,
    });
    expect(mockUpdateTenantMailEventSettings).not.toHaveBeenCalled();
  });

  it("asks for a reload instead of saving without a readable revision", async () => {
    const { updateTenantMailEventSettingsAction } = await import("./actions");

    await expect(
      updateTenantMailEventSettingsAction(
        null,
        mailEventFormData({ revision: "" })
      )
    ).resolves.toEqual({
      message: "Reload the page and enter the change again.",
      ok: false,
    });
    expect(mockUpdateTenantMailEventSettings).not.toHaveBeenCalled();
  });

  it("answers the refusal of a save and leaves the cache alone", async () => {
    mockUpdateTenantMailEventSettings.mockResolvedValueOnce({
      message: "Another operator changed the settings.",
      ok: false,
    });

    const { updateTenantMailEventSettingsAction } = await import("./actions");

    await expect(
      updateTenantMailEventSettingsAction(null, mailEventFormData())
    ).resolves.toEqual({
      message: "Another operator changed the settings.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const expectNothingSent = () => {
  expect(mockUpdateTenantEmailSettings).not.toHaveBeenCalled();
  expect(mockSendTenantSmtpTestEmail).not.toHaveBeenCalled();
  expect(mockGetInboundEmailProvider).not.toHaveBeenCalled();
  expect(mockUpdateTenantInboundEmailSettings).not.toHaveBeenCalled();
  expect(mockGetMailEventProvider).not.toHaveBeenCalled();
  expect(mockUpdateTenantMailEventSettings).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetInboundEmailProvider.mockResolvedValue({
      ok: true,
      provider: resend,
    });
  });

  const writes = [
    [
      "updateTenantEmailSettingsAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantEmailSettingsAction(null, smtpFormData()),
    ],
    [
      "sendTenantSmtpTestEmailAction",
      async (actions: typeof import("./actions")) =>
        await actions.sendTenantSmtpTestEmailAction(null, smtpFormData()),
    ],
    [
      "updateTenantInboundEmailSettingsAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantInboundEmailSettingsAction(
          null,
          inboundFormData()
        ),
    ],
    [
      "updateTenantMailEventSettingsAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantMailEventSettingsAction(
          null,
          mailEventFormData()
        ),
    ],
  ] as const;

  it.each(writes)(
    "%s is refused for a request from another origin",
    async (_name, run) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(run(await import("./actions"))).rejects.toThrow(
        "cross-origin request"
      );

      expectNothingSent();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken);

      await expectSignInRedirect(run(await import("./actions")));

      expectNothingSent();
    }
  );
});
