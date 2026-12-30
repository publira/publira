import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAssertSameOrigin, mockRedirect, mockSubmitContactMessage } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockRedirect: vi.fn(),
    mockSubmitContactMessage: vi.fn(),
  }));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("#lib/contact", () => ({
  submitContactMessage: mockSubmitContactMessage,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/tenant", () => ({
  getTenantDefaultLocale: () => "en",
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const formData = (values: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    body: "My date of birth is wrong.",
    locale: "en",
    replyToEmail: "reader@example.com",
    subject: "",
    tenantId,
    ...values,
  })) {
    data.set(name, value);
  }

  return data;
};

describe("submitContactMessageAction", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("sends the trimmed message and shows the confirmation", async () => {
    mockSubmitContactMessage.mockResolvedValueOnce({
      ok: true,
      reference: "7K3MA-9QXTB",
    });

    const { submitContactMessageAction } = await import("./actions");
    await submitContactMessageAction(
      null,
      formData({ body: "  My date of birth is wrong.  ", subject: " DOB " })
    );

    expect(mockSubmitContactMessage).toHaveBeenCalledWith({
      body: "My date of birth is wrong.",
      locale: "en",
      replyToEmail: "reader@example.com",
      subject: "DOB",
      tenantId,
    });
    expect(mockRedirect).toHaveBeenCalledWith(
      "/contact/sent?reference=7K3MA-9QXTB"
    );
  });

  it("confirms in the locale the form was sent from", async () => {
    mockSubmitContactMessage.mockResolvedValueOnce({
      ok: true,
      reference: "7K3MA-9QXTB",
    });

    const { submitContactMessageAction } = await import("./actions");
    await submitContactMessageAction(null, formData({ locale: "ja" }));

    expect(mockRedirect).toHaveBeenCalledWith(
      "/ja/contact/sent?reference=7K3MA-9QXTB"
    );
  });

  it("confirms without a reference when the server gives none", async () => {
    mockSubmitContactMessage.mockResolvedValueOnce({ ok: true, reference: "" });

    const { submitContactMessageAction } = await import("./actions");
    await submitContactMessageAction(null, formData({}));

    expect(mockRedirect).toHaveBeenCalledWith("/contact/sent");
  });

  it("refuses an empty message without sending it", async () => {
    const { submitContactMessageAction } = await import("./actions");

    const result = await submitContactMessageAction(
      null,
      formData({ body: "   " })
    );

    expect(result).toEqual({ message: "Enter a message.", ok: false });
    expect(mockSubmitContactMessage).not.toHaveBeenCalled();
  });

  it("refuses a message longer than the API accepts, counting code points", async () => {
    mockSubmitContactMessage.mockResolvedValueOnce({
      ok: true,
      reference: "7K3MA-9QXTB",
    });
    const { submitContactMessageAction } = await import("./actions");

    // 4000 emoji are 8000 UTF-16 code units and still within the limit.
    await submitContactMessageAction(
      null,
      formData({ body: "😀".repeat(4000) })
    );
    expect(mockSubmitContactMessage).toHaveBeenCalledOnce();

    const result = await submitContactMessageAction(
      null,
      formData({ body: "a".repeat(4001) })
    );

    expect(result).toEqual({
      message: "Keep the message to 4,000 characters or fewer.",
      ok: false,
    });
  });

  it("refuses a subject longer than the API accepts, counting code points", async () => {
    mockSubmitContactMessage.mockResolvedValueOnce({
      ok: true,
      reference: "7K3MA-9QXTB",
    });
    const { submitContactMessageAction } = await import("./actions");

    // 200 emoji are 400 UTF-16 code units and still within the limit.
    await submitContactMessageAction(
      null,
      formData({ subject: "😀".repeat(200) })
    );
    expect(mockSubmitContactMessage).toHaveBeenCalledOnce();

    const result = await submitContactMessageAction(
      null,
      formData({ subject: "😀".repeat(201) })
    );

    expect(result).toEqual({
      message: "Keep the subject to 200 characters or fewer.",
      ok: false,
    });
    expect(mockSubmitContactMessage).toHaveBeenCalledOnce();
  });

  it("refuses an address longer than a mailbox may have", async () => {
    mockSubmitContactMessage.mockResolvedValueOnce({
      ok: true,
      reference: "7K3MA-9QXTB",
    });
    const { submitContactMessageAction } = await import("./actions");
    const domain = "@example.com";

    await submitContactMessageAction(
      null,
      formData({ replyToEmail: "a".repeat(254 - domain.length) + domain })
    );
    expect(mockSubmitContactMessage).toHaveBeenCalledOnce();

    const result = await submitContactMessageAction(
      null,
      formData({ replyToEmail: "a".repeat(255 - domain.length) + domain })
    );

    expect(result).toEqual({
      message: "The email address is too long.",
      ok: false,
    });
    expect(mockSubmitContactMessage).toHaveBeenCalledOnce();
  });

  it("refuses an address that is not one", async () => {
    const { submitContactMessageAction } = await import("./actions");

    const result = await submitContactMessageAction(
      null,
      formData({ replyToEmail: "not-an-address" })
    );

    expect(result?.ok).toBe(false);
    expect(mockSubmitContactMessage).not.toHaveBeenCalled();
  });

  it("returns the API's rejection to the form instead of redirecting", async () => {
    mockSubmitContactMessage.mockResolvedValueOnce({
      message: "Could not send your message. Please try again.",
      ok: false,
    });

    const { submitContactMessageAction } = await import("./actions");
    const result = await submitContactMessageAction(null, formData({}));

    expect(result).toEqual({
      message: "Could not send your message. Please try again.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("refuses to send the message before anything is sent", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );
    mockSubmitContactMessage.mockResolvedValueOnce({
      ok: true,
      reference: "7K3MA-9QXTB",
    });

    const { submitContactMessageAction } = await import("./actions");

    await expect(
      submitContactMessageAction(null, formData({}))
    ).rejects.toThrow("cross-origin request");
    expect(mockSubmitContactMessage).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
