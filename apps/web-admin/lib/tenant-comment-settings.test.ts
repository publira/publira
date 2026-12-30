import { CommentMode } from "@publira/api-client/admin/types";
import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockVerifyAdminPageSession } = vi.hoisted(() => ({
  mockVerifyAdminPageSession: vi.fn(() =>
    Promise.resolve({ locale: "en" as const, tenantId: "TENANT001" })
  ),
}));

vi.mock("./admin-page-session", () => ({
  verifyAdminPageSession: mockVerifyAdminPageSession,
}));

const {
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockGetTenantCommentSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantCommentSettingsApi: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    tenantSettings: {
      getTenantCommentSettings: mockGetTenantCommentSettingsApi,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

describe("tenant-comment-settings", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("returns the saved settings of the tenant on a successful fetch", async () => {
    mockGetTenantCommentSettingsApi.mockResolvedValueOnce({
      autoHideReportThreshold: 3,
      commentMode: CommentMode.APPROVAL_REQUIRED,
    });

    const { getTenantCommentSettings } =
      await import("./tenant-comment-settings");

    const result = await getTenantCommentSettings();

    expect(result).toEqual({
      autoHideReportThreshold: 3,
      commentMode: "approval_required",
      ok: true,
    });
    expect(mockGetTenantCommentSettingsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:comment-settings"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("confirms the operator of the screen's tenant before getTenantCommentSettings reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { getTenantCommentSettings } =
      await import("./tenant-comment-settings");

    await expect(getTenantCommentSettings()).rejects.toBe(redirect);
    expect(mockGetTenantCommentSettingsApi).not.toHaveBeenCalled();
  });

  it("treats an unspecified mode as a failed read and drops the cache entry", async () => {
    mockGetTenantCommentSettingsApi.mockResolvedValueOnce({
      autoHideReportThreshold: 0,
      commentMode: CommentMode.UNSPECIFIED,
    });

    const { getTenantCommentSettings } =
      await import("./tenant-comment-settings");

    const result = await getTenantCommentSettings();

    expect(result).toEqual({
      message: "Could not load the comment settings. Please try again later.",
      ok: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("reports a failed read without naming saved settings and drops the cache entry", async () => {
    mockGetTenantCommentSettingsApi.mockRejectedValueOnce(
      new ConnectError("tenant unavailable", Code.Unavailable)
    );

    const { getTenantCommentSettings } =
      await import("./tenant-comment-settings");

    const result = await getTenantCommentSettings();

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("commentMode");
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenantCommentSettingsApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantCommentSettings } =
      await import("./tenant-comment-settings");

    await expect(getTenantCommentSettings()).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});
