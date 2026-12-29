import { describe, expect, it } from "vitest";

import { loadEmailMessages } from "../messages";
import { renderEmail } from "../render";
import { readerEmailChangedNoticeDataSchema } from "./reader-email-changed-notice";

const data = {
  new_email: "new-owner@example.test",
  previous_email: "owner@example.test",
  tenant_name: "Aoto Press",
};

describe("readerEmailChangedNoticeDataSchema", () => {
  it("accepts the variables the sender fills in", () => {
    expect(readerEmailChangedNoticeDataSchema.parse(data)).toEqual(data);
  });

  it("rejects CR/LF in new_email", () => {
    const parsed = readerEmailChangedNoticeDataSchema.safeParse({
      ...data,
      new_email: "new-owner@example.test\r\nBcc: injected@example.test",
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects an empty tenant_name", () => {
    const parsed = readerEmailChangedNoticeDataSchema.safeParse({
      ...data,
      tenant_name: "   ",
    });

    expect(parsed.success).toBe(false);
  });
});

describe("ReaderEmailChangedNoticeEmail", () => {
  it("names both addresses and warns about an unexpected change", async () => {
    const result = await renderEmail({
      data,
      locale: "en",
      messages: await loadEmailMessages("en"),
      template: "reader_email_changed_notice",
      timeZone: "America/Los_Angeles",
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.html).toContain("Your email address was changed");
    expect(result.html).toContain(data.previous_email);
    expect(result.html).toContain(data.new_email);
    expect(result.html).toContain(data.tenant_name);
    expect(result.html).not.toContain("Publira");
    expect(result.html).toContain("If you did not make this change");
  });
});
