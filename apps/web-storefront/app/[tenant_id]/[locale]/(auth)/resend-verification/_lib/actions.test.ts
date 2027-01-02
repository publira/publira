import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockRedirect,
  mockRequestPublicEmailVerification,
  mockSetEmailFlashCookie,
  mockWriteSignUpReturnTo,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockRedirect: vi.fn(),
  mockRequestPublicEmailVerification: vi.fn(),
  mockSetEmailFlashCookie: vi.fn(),
  mockWriteSignUpReturnTo: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("#lib/auth", () => ({
  requestPublicEmailVerification: mockRequestPublicEmailVerification,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/email-flash-cookie", () => ({
  RESEND_VERIFICATION_REQUESTED_EMAIL_COOKIE:
    "publira_web_storefront_resend_verification_email",
  setEmailFlashCookie: mockSetEmailFlashCookie,
}));

vi.mock("#lib/sign-up-return-cookie", () => ({
  writeSignUpReturnTo: mockWriteSignUpReturnTo,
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

describe("requestEmailVerificationAction", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("stores the destination email in a flash cookie and redirects without a query", async () => {
    mockRequestPublicEmailVerification.mockResolvedValueOnce({ ok: true });

    const { requestEmailVerificationAction } = await import("./actions");
    await requestEmailVerificationAction(
      { message: "", ok: false },
      formData({ email, tenantId, locale: "en" })
    );

    expect(mockRequestPublicEmailVerification).toHaveBeenCalledWith(
      email,
      tenantId
    );
    expect(mockSetEmailFlashCookie).toHaveBeenCalledWith(
      "publira_web_storefront_resend_verification_email",
      email
    );
    expect(mockRedirect).toHaveBeenCalledWith("/resend-verification/requested");
    // The page the sign-up left behind is still where the reader goes back to.
    expect(mockWriteSignUpReturnTo).not.toHaveBeenCalled();
  });

  it("remembers the page the reader goes back to for the new link", async () => {
    mockRequestPublicEmailVerification.mockResolvedValueOnce({ ok: true });

    const { requestEmailVerificationAction } = await import("./actions");
    await requestEmailVerificationAction(
      { message: "", ok: false },
      formData({ email, tenantId, locale: "en", returnTo: "/series/abc" })
    );

    expect(mockWriteSignUpReturnTo).toHaveBeenCalledWith("/series/abc");
    expect(mockRedirect).toHaveBeenCalledWith(
      "/resend-verification/requested?returnTo=%2Fseries%2Fabc"
    );
  });

  it("asks to check the address when the API refuses it", async () => {
    mockRequestPublicEmailVerification.mockResolvedValueOnce({
      ok: false,
      refusal: "rejected",
    });

    const { requestEmailVerificationAction } = await import("./actions");

    const result = await requestEmailVerificationAction(
      { message: "", ok: false },
      formData({ email, tenantId, locale: "en" })
    );

    expect(result).toEqual({
      message:
        "Could not send the confirmation email. Please check what you entered.",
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
    "says a confirmation request the API did not take (%s) passes with waiting",
    async (refusal, message) => {
      mockRequestPublicEmailVerification.mockResolvedValueOnce({
        ok: false,
        refusal,
      });

      const { requestEmailVerificationAction } = await import("./actions");

      const result = await requestEmailVerificationAction(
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
    "refuses a form with %s before the confirmation email is requested",
    async (_case, submitted, message) => {
      const { requestEmailVerificationAction } = await import("./actions");

      const result = await requestEmailVerificationAction(
        { message: "", ok: false },
        formData({ email, tenantId, locale: "en", ...submitted })
      );

      expect(result).toEqual({ message, ok: false });
      expect(mockRequestPublicEmailVerification).not.toHaveBeenCalled();
      expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  describe("a request from another origin", () => {
    it("is refused before the confirmation email is requested", async () => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );
      const { requestEmailVerificationAction } = await import("./actions");

      await expect(
        requestEmailVerificationAction(
          { message: "", ok: false },
          formData({ email, tenantId, locale: "en" })
        )
      ).rejects.toThrow("cross-origin request");

      expect(mockRequestPublicEmailVerification).not.toHaveBeenCalled();
      expect(mockSetEmailFlashCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });
});
