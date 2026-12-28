import { beforeAll, describe, expect, it, vi } from "vitest";

const { mockAssertSameOrigin, mockConfirmPasswordReset, mockRedirect } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockConfirmPasswordReset: vi.fn(),
    mockRedirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
  }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/auth", () => ({
  confirmAdminPasswordReset: mockConfirmPasswordReset,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";
const TOKEN = "a".repeat(64);

const confirmFormData = (password: string, confirmPassword = password) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("token", TOKEN);
  formData.set("password", password);
  formData.set("confirm_password", confirmPassword);

  return formData;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("confirmPasswordAction", () => {
  it("sends the new password with the spaces the admin typed around it", async () => {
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
      TENANT_ID,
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

  it("throws on a submission that names no tenant before the reset is sent", async () => {
    const formData = confirmFormData("correct horse");
    formData.delete("tenant_id");

    const { confirmPasswordAction } = await import("./actions");

    await expect(confirmPasswordAction(null, formData)).rejects.toThrow(
      "tenant_id is missing or is not a tenant id"
    );
    expect(mockConfirmPasswordReset).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("is refused before anything is sent when the request comes from another origin", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    const { confirmPasswordAction } = await import("./actions");

    await expect(
      confirmPasswordAction(null, confirmFormData("correct horse"))
    ).rejects.toThrow("cross-origin request");
    expect(mockConfirmPasswordReset).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
