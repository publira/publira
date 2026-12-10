import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAssertSameOrigin, mockRedirect, mockRequestPasswordReset } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockRedirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
    mockRequestPasswordReset: vi.fn(),
  }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/locale", () => ({
  getPlatformLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/password-reset", () => ({
  requestPlatformPasswordReset: mockRequestPasswordReset,
}));

const resetFormData = (email: string): FormData => {
  const formData = new FormData();
  formData.set("email", email);

  return formData;
};

describe("requestPasswordResetAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requests the reset and moves on to the screen naming the address", async () => {
    mockRequestPasswordReset.mockResolvedValueOnce({
      ok: true,
      requested: true,
    });

    const { requestPasswordResetAction } = await import("./actions");

    await expect(
      requestPasswordResetAction(null, resetFormData("operator@example.com"))
    ).rejects.toThrow(
      "NEXT_REDIRECT:/reset-password/requested?email=operator%40example.com"
    );
    expect(mockRequestPasswordReset).toHaveBeenCalledWith(
      "operator@example.com",
      "en"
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
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses something that is not an address before calling the API", async () => {
    const { requestPasswordResetAction } = await import("./actions");

    await expect(
      requestPasswordResetAction(null, resetFormData("not-an-address"))
    ).resolves.toMatchObject({ ok: false });
    expect(mockRequestPasswordReset).not.toHaveBeenCalled();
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
