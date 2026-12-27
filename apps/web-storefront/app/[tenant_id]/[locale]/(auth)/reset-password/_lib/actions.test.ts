import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockRedirect,
  mockRequestPublicPasswordReset,
  mockSetEmailFlashCookie,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockRedirect: vi.fn(),
  mockRequestPublicPasswordReset: vi.fn(),
  mockSetEmailFlashCookie: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("#lib/auth", () => ({
  requestPublicPasswordReset: mockRequestPublicPasswordReset,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/email-flash-cookie", () => ({
  RESET_PASSWORD_REQUESTED_EMAIL_COOKIE:
    "publira_web_storefront_reset_password_email",
  setEmailFlashCookie: mockSetEmailFlashCookie,
}));

vi.mock("#lib/tenant", () => ({
  getTenantDefaultLocale: () => "en",
}));

/** The form as submitted; a field given as `undefined` is left out of it. */
const formData = (values: Record<string, string | undefined>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries(values)) {
    if (value !== undefined) {
      data.set(name, value);
    }
  }

  return data;
};

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const email = "user@example.com";

describe("requestPasswordResetAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("stores the destination email in a flash cookie and redirects without a query", async () => {
    mockRequestPublicPasswordReset.mockResolvedValueOnce({ ok: true });

    const { requestPasswordResetAction } = await import("./actions");
    await requestPasswordResetAction(
      { message: "", ok: false },
      formData({ email, tenantId, locale: "en" })
    );

    expect(mockRequestPublicPasswordReset).toHaveBeenCalledWith(
      email,
      tenantId
    );
    expect(mockSetEmailFlashCookie).toHaveBeenCalledWith(
      "publira_web_storefront_reset_password_email",
      email
    );
    expect(mockRedirect).toHaveBeenCalledWith("/reset-password/requested");
  });

  it("asks to check the address when the API refuses it", async () => {
    mockRequestPublicPasswordReset.mockResolvedValueOnce({
      ok: false,
      refusal: "rejected",
    });

    const { requestPasswordResetAction } = await import("./actions");

    const result = await requestPasswordResetAction(
      { message: "", ok: false },
      formData({ email, tenantId, locale: "en" })
    );

    expect(result).toEqual({
      message: "Could not send the reset email. Please check what you entered.",
      ok: false,
    });
    expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  // The address may be right, so the reader is told to wait rather than to
  // change it.
  it.each([
    [
      "rate-limited",
      "Too many requests in a short time. Please wait a moment and try again.",
    ],
    ["unavailable", "Could not connect to the server. Please try again later."],
  ] as const)(
    "says a reset request the API did not take (%s) passes with waiting",
    async (refusal, message) => {
      mockRequestPublicPasswordReset.mockResolvedValueOnce({
        ok: false,
        refusal,
      });

      const { requestPasswordResetAction } = await import("./actions");

      const result = await requestPasswordResetAction(
        { message: "", ok: false },
        formData({ email, tenantId, locale: "en" })
      );

      expect(result).toEqual({ message, ok: false });
      expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each([
    [
      "a malformed email address",
      { email: "not-an-email" },
      "Enter a valid email address.",
    ],
    [
      "no tenant",
      { tenantId: undefined },
      "Tenant ID not found. Check the URL and try again.",
    ],
  ])(
    "refuses a form with %s before the reset email is requested",
    async (_case, submitted, message) => {
      const { requestPasswordResetAction } = await import("./actions");

      const result = await requestPasswordResetAction(
        { message: "", ok: false },
        formData({ email, tenantId, locale: "en", ...submitted })
      );

      expect(result).toEqual({ message, ok: false });
      expect(mockRequestPublicPasswordReset).not.toHaveBeenCalled();
      expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  describe("a request from another origin", () => {
    it("is refused before the reset email is requested", async () => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );
      const { requestPasswordResetAction } = await import("./actions");

      await expect(
        requestPasswordResetAction(
          { message: "", ok: false },
          formData({ email, tenantId, locale: "en" })
        )
      ).rejects.toThrow("cross-origin request");

      expect(mockRequestPublicPasswordReset).not.toHaveBeenCalled();
      expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });
});
