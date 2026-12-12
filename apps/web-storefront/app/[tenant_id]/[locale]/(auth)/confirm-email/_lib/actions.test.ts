import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockConfirmPublicEmailChange,
  mockRedirect,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockConfirmPublicEmailChange: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/auth", () => ({
  accountCacheTag: (tenantId: string) => `tenant:${tenantId}:account`,
  confirmPublicEmailChange: mockConfirmPublicEmailChange,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/tenant-locale-path", () => ({
  tenantLocalePath: (_tenantId: string, locale: string, href: string) =>
    Promise.resolve(`/${locale}${href}`),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const token = "c".repeat(64);

const confirmForm = (submittedToken = token): FormData => {
  const data = new FormData();
  data.set("locale", "en");
  data.set("tenantId", tenantId);
  data.set("token", submittedToken);

  return data;
};

describe("confirmEmailAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports a completed change in place of the token", async () => {
    mockConfirmPublicEmailChange.mockResolvedValueOnce({
      changed: true,
      confirmed: true,
      pendingConfirmationFor: "",
    });

    const { confirmEmailAction } = await import("./actions");

    await expect(confirmEmailAction(null, confirmForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/confirm-email?status=changed"
    );
    expect(mockConfirmPublicEmailChange).toHaveBeenCalledWith(token, tenantId);
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${tenantId}:account`);
  });

  it("names the address whose confirmation is still missing", async () => {
    mockConfirmPublicEmailChange.mockResolvedValueOnce({
      changed: false,
      confirmed: true,
      pendingConfirmationFor: "current_email",
    });

    const { confirmEmailAction } = await import("./actions");

    await expect(confirmEmailAction(null, confirmForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/confirm-email?status=pending_current_email"
    );
  });

  it("reports a token the API refused as a failed confirmation", async () => {
    mockConfirmPublicEmailChange.mockResolvedValueOnce(null);

    const { confirmEmailAction } = await import("./actions");

    await expect(confirmEmailAction(null, confirmForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/confirm-email?status=failed"
    );
  });

  it("answers a malformed token on the form without calling the API", async () => {
    const { confirmEmailAction } = await import("./actions");

    await expect(
      confirmEmailAction(null, confirmForm("not-a-token"))
    ).resolves.toMatchObject({ ok: false });
    expect(mockConfirmPublicEmailChange).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin submission before spending the token", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

    const { confirmEmailAction } = await import("./actions");

    await expect(confirmEmailAction(null, confirmForm())).rejects.toThrow(
      "forbidden"
    );
    expect(mockConfirmPublicEmailChange).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
