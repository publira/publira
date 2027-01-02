import { describe, expect, it } from "vitest";

import { loadEmailMessages } from "../messages";
import { renderEmail } from "../render";
import { readerMfaChangedNoticeDataSchema } from "./reader-mfa-changed-notice";

const data = {
  change: "totp_enabled",
  changed_at: "2030-01-15T12:00:00Z",
  email: "reader@example.test",
  settings_url: "https://tenant.example.test/settings/security",
  tenant_name: "Aoto Press",
} as const;

describe("readerMfaChangedNoticeDataSchema", () => {
  it("accepts the variables the sender fills in", () => {
    expect(readerMfaChangedNoticeDataSchema.parse(data)).toEqual(data);
  });

  it("rejects a change it has no copy for", () => {
    const parsed = readerMfaChangedNoticeDataSchema.safeParse({
      ...data,
      change: "passkey_registered",
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects a changed_at that is not an instant", () => {
    const parsed = readerMfaChangedNoticeDataSchema.safeParse({
      ...data,
      changed_at: "yesterday",
    });

    expect(parsed.success).toBe(false);
  });
});

describe("ReaderMfaChangedNoticeEmail", () => {
  it.each([
    ["totp_enabled", "An authenticator app was set up on your account."],
    ["totp_disabled", "The authenticator app on your account was removed."],
    ["recovery_codes_regenerated", "The previous codes no longer work."],
    [
      "removed_by_staff",
      "The staff of Aoto Press removed multi-factor authentication",
    ],
  ])("reports %s, with when and what to do about it", async (change, body) => {
    const result = await renderEmail({
      data: { ...data, change },
      locale: "en",
      messages: await loadEmailMessages("en"),
      template: "reader_mfa_changed_notice",
      timeZone: "Asia/Tokyo",
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.html).toContain(body);
    expect(result.html).toContain("Jan 15, 2030, 9:00 PM");
    expect(result.html).toContain(data.email);
    expect(result.html).toContain(data.settings_url);
    expect(result.html).toContain("reset your password right away");
    expect(result.html).toContain("contact Aoto Press");
  });
});
