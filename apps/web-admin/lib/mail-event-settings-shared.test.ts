import { describe, expect, it } from "vitest";

import {
  mailEventSettingsStatus,
  mailEventWebhookUrl,
} from "./mail-event-settings-shared";
import type { TenantMailEventSettings } from "./mail-event-settings-shared";

const settings = (
  overrides: Partial<TenantMailEventSettings>
): TenantMailEventSettings => ({
  enabled: false,
  fields: [],
  provider: "mailgun",
  ready: false,
  revision: 1n,
  ...overrides,
});

describe("mailEventSettingsStatus", () => {
  it("is unset while no credential is stored", () => {
    expect(
      mailEventSettingsStatus(settings({ provider: "", revision: 0n }))
    ).toBe("unset");
    expect(mailEventSettingsStatus(settings({}))).toBe("unset");
  });

  it("is disabled once a credential is stored with it off", () => {
    expect(
      mailEventSettingsStatus(
        settings({
          fields: [
            { configured: true, hint: "••••", name: "webhook_signing_key" },
          ],
        })
      )
    ).toBe("disabled");
  });

  it("is incomplete while on but not ready, and ready once the server says so", () => {
    expect(mailEventSettingsStatus(settings({ enabled: true }))).toBe(
      "incomplete"
    );
    expect(
      mailEventSettingsStatus(settings({ enabled: true, ready: true }))
    ).toBe("ready");
  });
});

describe("mailEventWebhookUrl", () => {
  it("puts the token in the URL an SNS topic delivers to as the basic auth password", () => {
    expect(
      mailEventWebhookUrl("http://comics.localhost:3080", {
        id: "ses",
        webhookPath: "/api/v1/webhook/mail-events/ses",
      })
    ).toBe(
      "http://events:<token>@comics.localhost:3080/api/v1/webhook/mail-events/ses"
    );
  });

  it("appends the path to the origin for a provider that signs its reports", () => {
    expect(
      mailEventWebhookUrl("https://comics.example", {
        id: "sendgrid",
        webhookPath: "/api/v1/webhook/mail-events/sendgrid",
      })
    ).toBe("https://comics.example/api/v1/webhook/mail-events/sendgrid");
  });
});
