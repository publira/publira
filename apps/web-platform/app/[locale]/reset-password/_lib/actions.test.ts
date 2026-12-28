import { describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockRedirect,
  mockRequestPasswordReset,
  mockWriteRequestedEmail,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockRequestPasswordReset: vi.fn(),
  mockWriteRequestedEmail: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/locale", () => ({
  getPlatformLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/password-reset", () => ({
  requestPlatformPasswordReset: mockRequestPasswordReset,
}));

vi.mock("./requested-email-cookie", () => ({
  writeResetPasswordRequestedEmail: mockWriteRequestedEmail,
}));

const resetFormData = (email: string): FormData => {
  const formData = new FormData();
  formData.set("email", email);

  return formData;
};

describe("requestPasswordResetAction", () => {
  it("requests the reset and hands the address to the confirmation screen outside the URL", async () => {
    mockRequestPasswordReset.mockResolvedValueOnce({
      ok: true,
      requested: true,
    });

    const { requestPasswordResetAction } = await import("./actions");

    await expect(
      requestPasswordResetAction(null, resetFormData("operator@example.com"))
    ).rejects.toThrow("NEXT_REDIRECT:/reset-password/requested");
    expect(mockRedirect).toHaveBeenCalledWith("/reset-password/requested");
    expect(mockRequestPasswordReset).toHaveBeenCalledWith(
      "operator@example.com",
      "en"
    );
    expect(mockWriteRequestedEmail).toHaveBeenCalledWith(
      "operator@example.com"
    );
  });

  it("answers a refusal on the form", async () => {
    mockRequestPasswordReset.mockResolvedValueOnce({
      message: "Could not send the reset email. Try again.",
      ok: false,
    });

    const { requestPasswordResetAction } = await import("./actions");

    await expect(
      requestPasswordResetAction(null, resetFormData("operator@example.com"))
    ).resolves.toEqual({
      message: "Could not send the reset email. Try again.",
      ok: false,
    });
    expect(mockWriteRequestedEmail).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses something that is not an address before calling the API", async () => {
    const { requestPasswordResetAction } = await import("./actions");

    await expect(
      requestPasswordResetAction(null, resetFormData("not-an-address"))
    ).resolves.toMatchObject({ ok: false });
    expect(mockRequestPasswordReset).not.toHaveBeenCalled();
    expect(mockWriteRequestedEmail).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin submission before requesting a reset", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

    const { requestPasswordResetAction } = await import("./actions");

    await expect(
      requestPasswordResetAction(null, resetFormData("operator@example.com"))
    ).rejects.toThrow("forbidden");
    expect(mockRequestPasswordReset).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
