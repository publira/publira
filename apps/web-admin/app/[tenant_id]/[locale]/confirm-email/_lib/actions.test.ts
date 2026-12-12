import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("#lib/admin-auth-shared", () => ({
  ADMIN_SESSION_CACHE_TAG: "admin-session-cookie",
}));

vi.mock("#lib/tenant-members", () => ({
  tenantMembersCacheTag: (tenantId: string) => `tenant-members-${tenantId}`,
}));

vi.mock("#lib/action-messages", () => ({
  getActionLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/admin-auth", () => ({
  confirmAdminEmailChange: mockConfirmEmailChange,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";
const TOKEN = "b".repeat(64);

const confirmFormData = (token = TOKEN) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("token", token);

  return formData;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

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
    expect(mockConfirmEmailChange).toHaveBeenCalledWith(TENANT_ID, TOKEN);
  });

  it("clears every read that reports the address before redirecting", async () => {
    mockConfirmEmailChange.mockResolvedValueOnce({
      changed: true,
      confirmed: true,
      pendingConfirmationFor: "",
    });

    const { confirmEmailAction } = await import("./actions");

    await expect(confirmEmailAction(null, confirmFormData())).rejects.toThrow(
      "NEXT_REDIRECT"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant-members-${TENANT_ID}`);
    expect(mockUpdateTag).toHaveBeenCalledWith("admin-session-cookie");
  });

  it("names the address whose confirmation is still missing", async () => {
    mockConfirmEmailChange.mockResolvedValueOnce({
      changed: false,
      confirmed: true,
      pendingConfirmationFor: "new_email",
    });

    const { confirmEmailAction } = await import("./actions");

    await expect(confirmEmailAction(null, confirmFormData())).rejects.toThrow(
      "NEXT_REDIRECT:/confirm-email?status=pending_new_email"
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
