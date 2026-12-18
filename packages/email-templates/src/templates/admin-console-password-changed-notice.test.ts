import { describe, expect, it } from "vitest";

import { loadEmailMessages } from "../messages";
import { renderEmail } from "../render";
import { adminConsolePasswordChangedNoticeDataSchema } from "./admin-console-password-changed-notice";

const data = {
  email: "staff@example.test",
  reset_url: "https://admin.tenant.example.test/forgot-password",
  tenant_name: "Aoto Press",
};

describe("adminConsolePasswordChangedNoticeDataSchema", () => {
  it("accepts the variables the sender fills in", () => {
    expect(adminConsolePasswordChangedNoticeDataSchema.parse(data)).toEqual(
      data
    );
  });

  it("rejects CR/LF in email", () => {
    const parsed = adminConsolePasswordChangedNoticeDataSchema.safeParse({
      ...data,
      email: "staff@example.test\r\nBcc: injected@example.test",
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects a reset_url that is not an http(s) URL", () => {
    const parsed = adminConsolePasswordChangedNoticeDataSchema.safeParse({
      ...data,
      reset_url: "data:text/html,<p>reset</p>",
    });

    expect(parsed.success).toBe(false);
  });
});

describe("AdminConsolePasswordChangedNoticeEmail", () => {
  it("the ja mail reports the change and offers the way back in", async () => {
    const result = await renderEmail({
      data,
      locale: "ja",
      messages: await loadEmailMessages("ja"),
      template: "admin_console_password_changed_notice",
      timeZone: "UTC",
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.html).toContain(data.email);
    expect(result.html).toContain(data.reset_url);
    expect(result.html).toContain(
      "管理画面アカウントのパスワードが変更されました"
    );
    expect(result.html).toContain(data.tenant_name);
    expect(result.html).not.toContain("Publira");
  });

  it("the en mail comes from the English catalog", async () => {
    const result = await renderEmail({
      data,
      locale: "en",
      messages: await loadEmailMessages("en"),
      template: "admin_console_password_changed_notice",
      timeZone: "America/Los_Angeles",
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.html).toContain("Your admin console password was changed");
    expect(result.html).toContain("If you did not make this change");
  });

  // Whoever made the change already knows the new password. The only link the
  // notice carries is the reset form, which is worth something to the owner of
  // the mailbox and nothing to them.
  it("carries no token in the link it offers", async () => {
    const result = await renderEmail({
      data,
      locale: "en",
      messages: await loadEmailMessages("en"),
      template: "admin_console_password_changed_notice",
      timeZone: "UTC",
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    const links = Array.from(
      result.html.matchAll(/href="(?<link>https?:\/\/[^"]+)"/gu),
      ({ groups }) => groups?.link
    );

    // The button and the fallback link under it. Checking them first keeps
    // the token check below from passing on a mail with no link to check.
    expect(links).toEqual([data.reset_url, data.reset_url]);

    for (const link of links) {
      expect(new URL(link ?? "").searchParams.get("token")).toBeNull();
    }
  });
});
