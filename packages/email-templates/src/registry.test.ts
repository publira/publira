import { beforeAll, describe, expect, it } from "vitest";

import { loadEmailMessages } from "./messages";
import type { Messages } from "./messages";
import { isTemplateId, resolveEmail, TEMPLATE_IDS } from "./registry";
import { renderEmail } from "./render";

const passwordResetData = {
  expires_at: "2030-01-15T12:00:00Z",
  reset_url: "https://reader.example.test/confirm-password?token=reset",
  tenant_name: "Aoto Press",
};

describe("TEMPLATE_IDS", () => {
  it("holds every mail the worker sends", () => {
    expect(TEMPLATE_IDS).toEqual([
      "tenant_admin_invitation",
      "reader_email_verification",
      "reader_email_change_confirmation",
      "reader_email_changed_notice",
      "reader_password_reset",
      "reader_password_changed_notice",
      "reader_sign_in_method_changed_notice",
      "reader_mfa_changed_notice",
      "reader_signup_attempt_notice",
      "admin_console_email_change_confirmation",
      "admin_console_email_changed_notice",
      "admin_console_mfa_changed_notice",
      "admin_console_password_changed_notice",
      "admin_console_password_reset",
      "platform_console_email_change_confirmation",
      "platform_console_email_changed_notice",
      "platform_console_mfa_changed_notice",
      "platform_console_operator_added",
      "platform_console_operator_role_granted",
      "platform_console_password_changed_notice",
      "platform_console_password_reset",
      "staff_contact_message_notice",
      "staff_contact_reply",
      "reader_contact_message_received",
      "staff_episode_review_returned",
      "purchase_receipt",
      "purchase_refund_notice",
      "subscription_started",
      "subscription_renewed",
      "subscription_payment_failed",
      "subscription_ended",
      "reader_episode_published",
      "reader_announcement_posted",
      "reader_comment_approved",
      "reader_data_export_ready",
    ]);
    expect(isTemplateId("tenant_admin_invitation")).toBe(true);
    expect(isTemplateId("missing")).toBe(false);
  });
});

describe("resolveEmail", () => {
  let messages: Messages;

  beforeAll(async () => {
    messages = await loadEmailMessages("en");
  });

  it("an unknown template becomes unknown_template", () => {
    const result = resolveEmail({
      messages,
      data: {},
      locale: "en",
      template: "password_reset",
      timeZone: "UTC",
    });

    expect(result).toEqual({
      message: "unknown template: password_reset",
      ok: false,
      reason: "unknown_template",
    });
  });

  it("invalid data becomes invalid_data", () => {
    const result = resolveEmail({
      messages,
      data: { tenant_name: "Aoto Press" },
      locale: "en",
      template: "tenant_admin_invitation",
      timeZone: "UTC",
    });

    expect(result.ok).toBe(false);

    if (result.ok) {
      return;
    }

    expect(result.reason).toBe("invalid_data");
    expect(result.message.length).toBeGreaterThan(0);
  });

  it("an invalid timeZone becomes invalid_data", () => {
    const result = resolveEmail({
      messages,
      data: passwordResetData,
      locale: "en",
      template: "reader_password_reset",
      timeZone: "Local",
    });

    expect(result).toEqual({
      message: "time_zone must be an IANA time zone",
      ok: false,
      reason: "invalid_data",
    });
  });

  it("hands the template the trimmed timeZone it checked", () => {
    const result = resolveEmail({
      messages,
      data: passwordResetData,
      locale: "en",
      template: "reader_password_reset",
      timeZone: " Asia/Tokyo ",
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.timeZone).toBe("Asia/Tokyo");
    expect(result.element.props).toMatchObject({ timeZone: "Asia/Tokyo" });
  });

  it("refuses a locale this build serves no catalog for", () => {
    const result = resolveEmail({
      messages,
      data: passwordResetData,
      locale: "fr",
      template: "reader_password_reset",
      timeZone: "UTC",
    });

    expect(result.ok).toBe(false);

    if (result.ok) {
      return;
    }

    expect(result.reason).toBe("unsupported_locale");
  });
});

describe("renderEmail", () => {
  it("a failure comes back without being rendered to HTML", async () => {
    const result = await renderEmail({
      data: {},
      locale: "en",
      messages: await loadEmailMessages("en"),
      template: "does_not_exist",
      timeZone: "UTC",
    });

    expect(result).toEqual({
      message: "unknown template: does_not_exist",
      ok: false,
      reason: "unknown_template",
    });
  });

  it("renders a padded timeZone as the zone it names", async () => {
    const input = {
      data: passwordResetData,
      locale: "en",
      messages: await loadEmailMessages("en"),
      template: "reader_password_reset",
    };

    const padded = await renderEmail({ ...input, timeZone: " Asia/Tokyo" });
    const exact = await renderEmail({ ...input, timeZone: "Asia/Tokyo" });

    expect(padded).toEqual(exact);
    expect(padded).toMatchObject({ ok: true, timeZone: "Asia/Tokyo" });
  });

  it.each(["ja", "ko", "zh-Hans", "zh-Hant"] as const)(
    "asks the client to autospace the %s body",
    async (locale) => {
      const result = await renderEmail({
        locale,
        data: passwordResetData,
        messages: await loadEmailMessages(locale),
        template: "reader_password_reset",
        timeZone: "UTC",
      });

      expect(result.ok).toBe(true);

      if (!result.ok) {
        return;
      }

      // `Body` moves the style onto the cell that wraps the whole mail.
      expect(result.html).toMatch(
        new RegExp(`lang="${locale}" style="[^"]*text-autospace:normal`, "u")
      );
    }
  );

  it("leaves the English body without text-autospace", async () => {
    const result = await renderEmail({
      data: passwordResetData,
      locale: "en",
      messages: await loadEmailMessages("en"),
      template: "reader_password_reset",
      timeZone: "UTC",
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.html).toMatch(/lang="en" style="[^"]*font-family:/u);
    expect(result.html).not.toContain("text-autospace");
  });
});
