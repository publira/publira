import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { mockAssertSameOrigin, mockRedirect, mockRequestAdminPasswordReset } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockRedirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
    mockRequestAdminPasswordReset: vi.fn(),
  }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/action-messages", () => ({
  getActionLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/admin-auth", () => ({
  requestAdminPasswordReset: mockRequestAdminPasswordReset,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const resetFormData = (fields: Record<string, string> = {}): FormData => {
  const formData = new FormData();
  formData.set("email", "operator@example.com");
  formData.set("tenant_id", TENANT_ID);

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("requestPasswordResetAction", () => {
  it("asks for the reset email and says it was requested", async () => {
    mockRequestAdminPasswordReset.mockResolvedValueOnce({ ok: true });
    const { requestPasswordResetAction } = await import("./actions");

    await expect(
      requestPasswordResetAction(
        null,
        resetFormData({ email: "  operator@example.com  " })
      )
    ).rejects.toThrow("NEXT_REDIRECT:/forgot-password?requested=done");

    expect(mockRequestAdminPasswordReset).toHaveBeenCalledWith(
      TENANT_ID,
      "operator@example.com",
      "en"
    );
  });

  it.each([
    ["no email address", "", "Enter your email address."],
    [
      "something that is not an email address",
      "operator",
      "Enter a valid email address.",
    ],
  ])("refuses %s before anything is sent", async (_label, email, message) => {
    const { requestPasswordResetAction } = await import("./actions");

    const result = await requestPasswordResetAction(
      null,
      resetFormData({ email })
    );

    expect(result).toEqual({ message, ok: false });
    expect(mockRequestAdminPasswordReset).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("names the missing tenant rather than the email when the page lost it", async () => {
    const { requestPasswordResetAction } = await import("./actions");

    const result = await requestPasswordResetAction(
      null,
      resetFormData({ email: "", tenant_id: "favicon.ico" })
    );

    expect(result).toEqual({
      message:
        "The tenant identifier could not be found. Check the URL and try again.",
      ok: false,
    });
    expect(mockRequestAdminPasswordReset).not.toHaveBeenCalled();
  });

  it("passes on what the API refused and stays on the form", async () => {
    mockRequestAdminPasswordReset.mockResolvedValueOnce({
      message: "Too many requests. Please wait a moment and try again.",
      ok: false,
    });
    const { requestPasswordResetAction } = await import("./actions");

    const result = await requestPasswordResetAction(null, resetFormData());

    expect(result).toEqual({
      message: "Too many requests. Please wait a moment and try again.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("is refused before anything is sent when the request comes from another origin", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );
    const { requestPasswordResetAction } = await import("./actions");

    await expect(
      requestPasswordResetAction(null, resetFormData())
    ).rejects.toThrow("cross-origin request");

    expect(mockRequestAdminPasswordReset).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
