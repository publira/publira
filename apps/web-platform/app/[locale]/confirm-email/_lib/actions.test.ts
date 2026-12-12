import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockConfirmEmailChange,
  mockRedirect,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockConfirmEmailChange: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/audit-logs", () => ({
  platformAuditLogsCacheTag: "platform:audit-logs",
}));

vi.mock("#lib/auth-shared", () => ({
  PLATFORM_SESSION_CACHE_TAG: "platform-session-cookie",
}));

vi.mock("#lib/operators", () => ({
  platformOperatorsCacheTag: "platform:operators",
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/locale", () => ({
  getPlatformLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/email-change", () => ({
  confirmPlatformEmailChange: mockConfirmEmailChange,
}));

const TOKEN = "b".repeat(64);

const confirmFormData = (token = TOKEN) => {
  const formData = new FormData();
  formData.set("token", token);

  return formData;
};

describe("confirmEmailAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports a completed change in place of the token", async () => {
    mockConfirmEmailChange.mockResolvedValueOnce({
      changed: true,
      confirmed: true,
      pendingConfirmationFor: "",
    });

    const { confirmEmailAction } = await import("./actions");

    await expect(confirmEmailAction(null, confirmFormData())).rejects.toThrow(
      "NEXT_REDIRECT:/confirm-email?status=changed"
    );
    expect(mockConfirmEmailChange).toHaveBeenCalledWith(TOKEN);
  });

  it("clears every read that reports the address or the audit log before redirecting", async () => {
    mockConfirmEmailChange.mockResolvedValueOnce({
      changed: true,
      confirmed: true,
      pendingConfirmationFor: "",
    });

    const { confirmEmailAction } = await import("./actions");

    await expect(confirmEmailAction(null, confirmFormData())).rejects.toThrow(
      "NEXT_REDIRECT"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:operators");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:audit-logs");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform-session-cookie");
  });

  it("names the address whose confirmation is still missing", async () => {
    mockConfirmEmailChange.mockResolvedValueOnce({
      changed: false,
      confirmed: true,
      pendingConfirmationFor: "current_email",
    });

    const { confirmEmailAction } = await import("./actions");

    await expect(confirmEmailAction(null, confirmFormData())).rejects.toThrow(
      "NEXT_REDIRECT:/confirm-email?status=pending_current_email"
    );
  });

  it("reports a token the API refused as a failed confirmation", async () => {
    mockConfirmEmailChange.mockResolvedValueOnce(null);

    const { confirmEmailAction } = await import("./actions");

    await expect(confirmEmailAction(null, confirmFormData())).rejects.toThrow(
      "NEXT_REDIRECT:/confirm-email?status=failed"
    );
  });

  it("sends a malformed token to the invalid-link screen without calling the API", async () => {
    const { confirmEmailAction } = await import("./actions");

    await expect(
      confirmEmailAction(null, confirmFormData("not-a-token"))
    ).rejects.toThrow("NEXT_REDIRECT:/confirm-email");
    expect(mockRedirect).toHaveBeenCalledWith("/confirm-email");
    expect(mockConfirmEmailChange).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin submission before spending the token", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

    const { confirmEmailAction } = await import("./actions");

    await expect(confirmEmailAction(null, confirmFormData())).rejects.toThrow(
      "forbidden"
    );
    expect(mockConfirmEmailChange).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
