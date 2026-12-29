import { formatDateTime } from "@publira/utils";
import { describe, expect, it } from "vitest";

import { loadEmailMessages } from "../messages";
import { renderEmail } from "../render";
import { readerEmailVerificationDataSchema } from "./reader-email-verification";

const data = {
  expires_at: "2030-01-15T12:00:00Z",
  tenant_name: "Aoto Press",
  verify_url: "https://reader.example.test/verify?token=abc",
};

describe("readerEmailVerificationDataSchema", () => {
  it("accepts the variables the sender fills in", () => {
    expect(readerEmailVerificationDataSchema.parse(data)).toEqual(data);
  });

  it("rejects a link that is not http(s)", () => {
    const parsed = readerEmailVerificationDataSchema.safeParse({
      ...data,
      verify_url: "ftp://example.test/token",
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects an expiry without a zone", () => {
    const parsed = readerEmailVerificationDataSchema.safeParse({
      ...data,
      expires_at: "2030-01-15T12:00:00",
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects an empty tenant_name", () => {
    const parsed = readerEmailVerificationDataSchema.safeParse({
      ...data,
      tenant_name: "   ",
    });

    expect(parsed.success).toBe(false);
  });
});

describe("ReaderEmailVerificationEmail", () => {
  it("carries the link and the expiry in the given time zone", async () => {
    const timeZone = "America/Los_Angeles";

    const result = await renderEmail({
      data,
      timeZone,
      locale: "en",
      messages: await loadEmailMessages("en"),
      template: "reader_email_verification",
    });

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    const expires = formatDateTime(data.expires_at, { locale: "en", timeZone });

    expect(result.html).toContain("Verify your email address");
    expect(result.html).toContain(expires);
    expect(expires).not.toBe(
      formatDateTime(data.expires_at, { locale: "en", timeZone: "UTC" })
    );
    expect(result.html).toContain(data.verify_url);
    expect(result.html).toContain(data.tenant_name);
    expect(result.html).not.toContain("Publira");
    expect(result.html).toContain("If you were not expecting this email");
  });
});
