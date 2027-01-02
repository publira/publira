import { describe, expect, it } from "vitest";

import { loadEmailMessages } from "../messages";
import { renderEmail } from "../render";
import { platformConsoleEmailChangedNoticeDataSchema } from "./platform-console-email-changed-notice";

const data = {
  console_name: "",
  new_email: "new-owner@example.test",
  previous_email: "owner@example.test",
};

describe("platformConsoleEmailChangedNoticeDataSchema", () => {
  it("accepts the variables the sender fills in", () => {
    expect(platformConsoleEmailChangedNoticeDataSchema.parse(data)).toEqual(
      data
    );
  });

  it("rejects CR/LF in new_email", () => {
    const parsed = platformConsoleEmailChangedNoticeDataSchema.safeParse({
      ...data,
      new_email: "new-owner@example.test\r\nBcc: injected@example.test",
    });

    expect(parsed.success).toBe(false);
  });
});

describe("PlatformConsoleEmailChangedNoticeEmail", () => {
  it("names both addresses and warns about an unexpected change", async () => {
    const result = await renderEmail({
      data,
      locale: "en",
      messages: await loadEmailMessages("en"),
      template: "platform_console_email_changed_notice",
      timeZone: "America/Los_Angeles",
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.html).toContain(
      "Your Platform Console email address was changed"
    );
    expect(result.html).toContain(data.previous_email);
    expect(result.html).toContain(data.new_email);
    expect(result.html).toContain("Publira");
    expect(result.html).toContain("If you did not make this change");
  });
});
