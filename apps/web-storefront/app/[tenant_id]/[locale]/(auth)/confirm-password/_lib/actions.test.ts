import { beforeEach, describe, expect, it, vi } from "vitest";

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

const confirmForm = (): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    tenantId,
    confirmPassword: password,
    locale: "en",
    newPassword: password,
    token: "a".repeat(64),
  })) {
    data.set(name, value);
  }

  return data;
};

describe("confirmPasswordAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("signs this browser out of the session the reset ended before sending it to sign in", async () => {
    mockConfirmPublicPasswordReset.mockResolvedValueOnce({ ok: true });
    mockIsSessionRejected.mockResolvedValueOnce(true);
    const { confirmPasswordAction } = await import("./actions");

    await expect(confirmPasswordAction(confirmForm())).rejects.toThrow(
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

    await expect(confirmPasswordAction(confirmForm())).rejects.toThrow(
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

    await expect(confirmPasswordAction(confirmForm())).rejects.toThrow(
      /NEXT_REDIRECT:\/en\/confirm-password\?/u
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
    "returns to the form saying why a %s reset did not go through",
    async (refusal, message) => {
      mockConfirmPublicPasswordReset.mockResolvedValueOnce({
        ok: false,
        refusal,
      });
      const { confirmPasswordAction } = await import("./actions");

      await expect(confirmPasswordAction(confirmForm())).rejects.toThrow(
        /NEXT_REDIRECT:/u
      );

      const url = new URL(
        String(mockRedirect.mock.calls[0]?.[0]),
        "https://storefront.example"
      );

      expect(url.pathname).toBe("/en/confirm-password");
      expect(url.searchParams.get("error")).toBe(message);
      expect(url.searchParams.get("token")).toBe("a".repeat(64));
    }
  );

  describe("a request from another origin", () => {
    it("is refused before the reset is sent", async () => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );
      const { confirmPasswordAction } = await import("./actions");

      await expect(confirmPasswordAction(confirmForm())).rejects.toThrow(
        "cross-origin request"
      );

      expect(mockConfirmPublicPasswordReset).not.toHaveBeenCalled();
      expect(mockIsSessionRejected).not.toHaveBeenCalled();
      expect(mockClearPublicSessionCookie).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });
});
