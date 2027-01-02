import { describe, expect, it } from "vitest";

import { loadEmailMessages } from "../messages";
import { renderEmail } from "../render";
import { readerContactMessageReceivedDataSchema } from "./reader-contact-message-received";

const data = {
  body: "The date of birth on my account is wrong.\n\nCould you correct it?",
  received_at: "2026-04-01T09:30:00Z",
  reference: "7K3MA-9QXTB",
  subject: "Wrong date of birth",
  tenant_name: "Aoto Press",
} as const;

const unquoted = { ...data, body: "", subject: "" } as const;

const render = async (
  values: Record<string, string>,
  locale: "en" | "ja" = "en"
): Promise<string> => {
  const result = await renderEmail({
    locale,
    data: values,
    messages: await loadEmailMessages(locale),
    template: "reader_contact_message_received",
    timeZone: "UTC",
  });

  if (!result.ok) {
    throw new Error(result.message);
  }

  return result.html;
};

describe("readerContactMessageReceivedDataSchema", () => {
  it.each([
    ["a quoted message", data],
    ["a message it does not quote", unquoted],
    ["a quoted message with no subject", { ...data, subject: "" }],
  ])("accepts %s", (_, values) => {
    expect(readerContactMessageReceivedDataSchema.parse(values)).toEqual(
      values
    );
  });

  it.each([
    ["no reference", { ...data, reference: "" }],
    ["a time that is not a timestamp", { ...data, received_at: "today" }],
    ["CR/LF in the subject", { ...data, subject: "Wrong\r\nX-Injected: 1" }],
  ])("rejects %s", (_, values) => {
    expect(
      readerContactMessageReceivedDataSchema.safeParse(values).success
    ).toBe(false);
  });

  // The server counts characters as code points, so a message of emoji it
  // stored at the limit is one this schema must accept, and one past it is not.
  it("counts the limit of the body in characters the way the server does", () => {
    const emoji = "\u{1F600}";

    expect(
      readerContactMessageReceivedDataSchema.safeParse({
        ...data,
        body: emoji.repeat(4000),
      }).success
    ).toBe(true);
    expect(
      readerContactMessageReceivedDataSchema.safeParse({
        ...data,
        body: emoji.repeat(4001),
      }).success
    ).toBe(false);
  });
});

describe("ReaderContactMessageReceivedEmail", () => {
  it("carries the reference, when the message was received, and the message", async () => {
    const html = await render(data);

    expect(html).toContain("Reference: 7K3MA-9QXTB");
    expect(html).toContain("Received at Apr 1, 2026, 9:30 AM.");
    expect(html).toContain("Subject: Wrong date of birth");
    expect(html).toContain("Could you correct it?");
    expect(html).toContain(data.tenant_name);
    expect(html).not.toContain("Publira");
  });

  it("leaves the quotation out of a mail that quotes nothing", async () => {
    const html = await render(unquoted);

    expect(html).toContain("Reference: 7K3MA-9QXTB");
    expect(html).not.toContain("Your message</");
    expect(html).not.toContain("Subject:");
    expect(html).toContain("If you did not send this message");
  });

  it("leaves the subject line out of a message with no subject", async () => {
    const html = await render({ ...data, subject: "" });

    expect(html).not.toContain("Subject:");
    expect(html).toContain("Could you correct it?");
  });

  it("the ja mail comes from the Japanese catalog", async () => {
    expect(await render(data, "ja")).toContain("お問い合わせ番号: 7K3MA-9QXTB");
  });
});
