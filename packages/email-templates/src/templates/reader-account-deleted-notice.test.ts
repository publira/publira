import { describe, expect, it } from "vitest";

import { loadEmailMessages } from "../messages";
import { renderEmail } from "../render";
import { readerAccountDeletedNoticeDataSchema } from "./reader-account-deleted-notice";

const data = {
  contact_url: "https://tenant.example.test/contact",
  deleted_at: "2030-01-15T12:00:00Z",
  tenant_name: "Aoto Press",
} as const;

describe("readerAccountDeletedNoticeDataSchema", () => {
  it("accepts the variables the sender fills in", () => {
    expect(readerAccountDeletedNoticeDataSchema.parse(data)).toEqual(data);
  });

  it.each([
    ["a deleted_at that is not an instant", { deleted_at: "yesterday" }],
    ["a contact_url that is not a web address", { contact_url: "/contact" }],
  ])("rejects %s", (_, values) => {
    const parsed = readerAccountDeletedNoticeDataSchema.safeParse({
      ...data,
      ...values,
    });

    expect(parsed.success).toBe(false);
  });
});

describe("ReaderAccountDeletedNoticeEmail", () => {
  it("says which account was deleted and when, and where to write about it", async () => {
    const result = await renderEmail({
      data,
      locale: "en",
      messages: await loadEmailMessages("en"),
      template: "reader_account_deleted_notice",
      timeZone: "Asia/Tokyo",
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.html).toContain("Your account on Aoto Press was deleted.");
    expect(result.html).toContain("Deleted at: Jan 15, 2030, 9:00 PM");
    expect(result.html).toContain("contact Aoto Press right away");
    expect(result.html).toContain(data.contact_url);
    expect(result.html).not.toContain("Publira");
  });
});
