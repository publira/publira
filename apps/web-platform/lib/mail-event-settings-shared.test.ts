import { describe, expect, it } from "vitest";

import {
  mailEventSettingsStatus,
  mailEventWebhookUrl,
} from "./mail-event-settings-shared";
import type { PlatformMailEventSettings } from "./mail-event-settings-shared";

const stored: PlatformMailEventSettings = {
  enabled: true,
  fields: [{ configured: true, hint: "ab••••yz", name: "webhook_token" }],
  provider: "ses",
  ready: true,
  revision: 1n,
};

describe("mailEventSettingsStatus", () => {
  it.each([
    [stored, "ready"],
    [{ ...stored, ready: false }, "incomplete"],
    [{ ...stored, enabled: false, ready: false }, "disabled"],
    [
      { ...stored, enabled: false, fields: [], provider: "", ready: false },
      "unset",
    ],
  ] as const)("reads %o as %s", (settings, status) => {
    expect(mailEventSettingsStatus({ ...settings, fields: [] })).toBe(status);
  });
});

describe("mailEventWebhookUrl", () => {
  const field = { minLength: 0, required: true, secret: true };

  it("leaves the token out of a URL whose requests are signed", () => {
    expect(
      mailEventWebhookUrl("https://platform.example.com", {
        fields: [{ ...field, name: "webhook_signing_key" }],
        webhookPath: "/api/v1/webhook/mail-events/mailgun",
      })
    ).toBe("https://platform.example.com/api/v1/webhook/mail-events/mailgun");
  });

  it("puts a placeholder for the token in the URL that carries it", () => {
    expect(
      mailEventWebhookUrl("https://platform.example.com:8443", {
        fields: [{ ...field, name: "webhook_token" }],
        webhookPath: "/api/v1/webhook/mail-events/ses",
      })
    ).toBe(
      "https://events:<token>@platform.example.com:8443/api/v1/webhook/mail-events/ses"
    );
  });
});
