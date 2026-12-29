import { describe, expect, it, vi } from "vitest";

const { mockAssertSameOrigin, mockConfirmPasswordReset, mockRedirect } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockConfirmPasswordReset: vi.fn(),
    mockRedirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
  }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/locale", () => ({
  getPlatformLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/password-reset", () => ({
  confirmPlatformPasswordReset: mockConfirmPasswordReset,
}));

const TOKEN = "a".repeat(64);

const confirmFormData = (password: string, confirmPassword = password) => {
  const formData = new FormData();
  formData.set("token", TOKEN);
  formData.set("password", password);
  formData.set("confirm_password", confirmPassword);

  return formData;
};

describe("confirmPasswordAction", () => {
  it("sends the new password with the spaces the operator typed around it", async () => {
    mockConfirmPasswordReset.mockResolvedValueOnce({
      confirmed: true,
      ok: true,
    });

    const { confirmPasswordAction } = await import("./actions");

    await expect(
      confirmPasswordAction(null, confirmFormData("  correct horse  "))
    ).rejects.toThrow("NEXT_REDIRECT:/login?reset=done");
    expect(mockRedirect).toHaveBeenCalledWith("/login?reset=done");
    expect(mockConfirmPasswordReset).toHaveBeenCalledWith(
      TOKEN,
      "  correct horse  ",
      "en"
    );
  });

  it("tells apart a confirmation that differs only in its spaces", async () => {
    const { confirmPasswordAction } = await import("./actions");

    await expect(
      confirmPasswordAction(
        null,
        confirmFormData("correct horse ", "correct horse")
      )
    ).resolves.toMatchObject({ ok: false });
    expect(mockConfirmPasswordReset).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a password under the minimum before the reset is sent", async () => {
    const { confirmPasswordAction } = await import("./actions");

    await expect(
      confirmPasswordAction(null, confirmFormData("short12"))
    ).resolves.toEqual({
      message: "Enter a password of at least 8 characters.",
      ok: false,
    });
    expect(mockConfirmPasswordReset).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("keeps the form open with the API's refusal of the password", async () => {
    mockConfirmPasswordReset.mockResolvedValueOnce({
      message: "Enter a password of at least 8 characters.",
      ok: false,
      reason: "password",
    });

    const { confirmPasswordAction } = await import("./actions");

    await expect(
      confirmPasswordAction(null, confirmFormData("correct horse"))
    ).resolves.toEqual({
      message: "Enter a password of at least 8 characters.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("answers a refusal on the form instead of carrying its wording in the URL", async () => {
    mockConfirmPasswordReset.mockResolvedValueOnce({
      message: "Could not set the new password.",
      ok: false,
      reason: "system",
    });

    const { confirmPasswordAction } = await import("./actions");

    await expect(
      confirmPasswordAction(null, confirmFormData("correct horse"))
    ).resolves.toEqual({
      message: "Could not set the new password.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it.each(["expired", "invalid"])(
    "drops the token from the URL when the API answers that the link is %s",
    async (reason) => {
      mockConfirmPasswordReset.mockResolvedValueOnce({
        message: "The link cannot be used.",
        ok: false,
        reason,
      });

      const { confirmPasswordAction } = await import("./actions");

      await expect(
        confirmPasswordAction(null, confirmFormData("correct horse"))
      ).rejects.toThrow("NEXT_REDIRECT:");
      expect(mockRedirect).toHaveBeenCalledWith(
        `/confirm-password?status=${reason}`
      );
    }
  );

  it("drops a token it cannot read from the URL before the reset is sent", async () => {
    const formData = confirmFormData("correct horse");
    formData.set("token", "not-a-token");

    const { confirmPasswordAction } = await import("./actions");

    await expect(confirmPasswordAction(null, formData)).rejects.toThrow(
      "NEXT_REDIRECT:"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/confirm-password?status=invalid"
    );
    expect(mockConfirmPasswordReset).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin submission before setting the password", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

    const { confirmPasswordAction } = await import("./actions");

    await expect(
      confirmPasswordAction(null, confirmFormData("correct horse"))
    ).rejects.toThrow("forbidden");
    expect(mockConfirmPasswordReset).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
