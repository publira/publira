import { describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockClearPublicSessionCookie,
  mockConfirmPublicPasswordReset,
  mockIsSessionRejected,
  mockRedirect,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockClearPublicSessionCookie: vi.fn(),
  mockConfirmPublicPasswordReset: vi.fn(),
  mockIsSessionRejected: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("#lib/auth", () => ({
  confirmPublicPasswordReset: mockConfirmPublicPasswordReset,
  isSessionRejected: mockIsSessionRejected,
}));

vi.mock("#lib/auth-session", () => ({
  clearPublicSessionCookie: mockClearPublicSessionCookie,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/tenant-locale-path", () => ({
  tenantLocalePath: (_tenantId: string, locale: string, href: string) =>
    Promise.resolve(`/${locale}${href}`),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const password = "new-password";

const confirmForm = (newPassword = password): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    newPassword,
    tenantId,
    confirmPassword: newPassword,
    locale: "en",
    token: "a".repeat(64),
  })) {
    data.set(name, value);
  }

  return data;
};

describe("confirmPasswordAction", () => {
  it("signs this browser out of the session the reset ended before sending it to sign in", async () => {
    mockConfirmPublicPasswordReset.mockResolvedValueOnce({ ok: true });
    mockIsSessionRejected.mockResolvedValueOnce(true);
    const { confirmPasswordAction } = await import("./actions");

    await expect(confirmPasswordAction(null, confirmForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/login?reset=done"
    );

    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockIsSessionRejected).toHaveBeenCalledWith(tenantId);
    expect(mockClearPublicSessionCookie).toHaveBeenCalledOnce();
  });

  it("keeps the session of another account the browser is signed in to", async () => {
    mockConfirmPublicPasswordReset.mockResolvedValueOnce({ ok: true });
    mockIsSessionRejected.mockResolvedValueOnce(false);
    const { confirmPasswordAction } = await import("./actions");

    await expect(confirmPasswordAction(null, confirmForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/login?reset=done"
    );

    expect(mockClearPublicSessionCookie).not.toHaveBeenCalled();
  });

  it("keeps the session of a reset the API refused", async () => {
    mockConfirmPublicPasswordReset.mockResolvedValueOnce({
      ok: false,
      refusal: "rejected",
    });
    const { confirmPasswordAction } = await import("./actions");

    await expect(confirmPasswordAction(null, confirmForm())).resolves.toEqual(
      expect.objectContaining({ ok: false })
    );

    expect(mockClearPublicSessionCookie).not.toHaveBeenCalled();
  });

  it.each([
    [
      "rejected",
      "Could not reset your password. The link may have expired or be invalid. Request a new reset email.",
    ],
    // The link is still good, so the reader is told to wait rather than to
    // spend the allowance again on a new one.
    [
      "rate-limited",
      "Too many requests in a short time. Please wait a moment and try again.",
    ],
    ["unavailable", "Could not connect to the server. Please try again later."],
  ] as const)(
    "stays on the form saying why a %s reset did not go through",
    async (refusal, message) => {
      mockConfirmPublicPasswordReset.mockResolvedValueOnce({
        ok: false,
        refusal,
      });
      const { confirmPasswordAction } = await import("./actions");

      await expect(confirmPasswordAction(null, confirmForm())).resolves.toEqual(
        { message, ok: false }
      );

      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it("stays on the form when the two passwords differ", async () => {
    const form = confirmForm();
    form.set("confirmPassword", "another-password");
    const { confirmPasswordAction } = await import("./actions");

    await expect(confirmPasswordAction(null, form)).resolves.toEqual({
      message:
        "The passwords do not match. Enter the same password in both fields.",
      ok: false,
    });

    expect(mockConfirmPublicPasswordReset).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("stays on the form when the token is malformed", async () => {
    const form = confirmForm();
    form.set("token", "not-a-token");
    const { confirmPasswordAction } = await import("./actions");

    await expect(confirmPasswordAction(null, form)).resolves.toEqual({
      message:
        "This confirmation link is not valid. Request a new confirmation email.",
      ok: false,
    });

    expect(mockConfirmPublicPasswordReset).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("stays on the form when it names no tenant", async () => {
    const form = confirmForm();
    form.delete("tenantId");
    const { confirmPasswordAction } = await import("./actions");

    await expect(confirmPasswordAction(null, form)).resolves.toEqual({
      message: "Tenant ID not found. Check the URL and try again.",
      ok: false,
    });

    expect(mockConfirmPublicPasswordReset).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it.each([
    ["too_short", "Enter a password of at least 8 characters."],
    ["too_long", "This password is too long. Enter a shorter one."],
    [
      "too_common",
      "This password is too common to use, or is your email address. Enter a different one.",
    ],
  ] as const)(
    "stays on the form saying why the API refused the password (%s)",
    async (passwordRefusal, message) => {
      mockConfirmPublicPasswordReset.mockResolvedValueOnce({
        passwordRefusal,
        ok: false,
        refusal: "rejected",
      });
      const { confirmPasswordAction } = await import("./actions");

      await expect(confirmPasswordAction(null, confirmForm())).resolves.toEqual(
        { message, ok: false }
      );

      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it("refuses a password under the minimum before the reset is sent", async () => {
    const { confirmPasswordAction } = await import("./actions");

    await expect(
      confirmPasswordAction(null, confirmForm("short12"))
    ).resolves.toEqual({
      message: "Enter a password of at least 8 characters.",
      ok: false,
    });

    expect(mockConfirmPublicPasswordReset).not.toHaveBeenCalled();
  });

  describe("a request from another origin", () => {
    it("is refused before the reset is sent", async () => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );
      const { confirmPasswordAction } = await import("./actions");

      await expect(confirmPasswordAction(null, confirmForm())).rejects.toThrow(
        "cross-origin request"
      );

      expect(mockConfirmPublicPasswordReset).not.toHaveBeenCalled();
      expect(mockIsSessionRejected).not.toHaveBeenCalled();
      expect(mockClearPublicSessionCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });
});
