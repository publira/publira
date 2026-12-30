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
  mockUpdateTenantCommentSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantCommentSettingsApi: vi.fn(),
  mockUpdateTenantCommentSettingsApi: vi.fn(),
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
      updateTenantCommentSettings: mockUpdateTenantCommentSettingsApi,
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

const save = async () => {
  const { updateTenantCommentSettings } =
    await import("./tenant-comment-settings");

  return await updateTenantCommentSettings(
    {
      autoHideReportThreshold: 3,
      commentMode: "approval_required",
      tenantId: "TENANT001",
    },
    "en"
  );
};

describe("updateTenantCommentSettings", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("sends the settings and answers what was stored", async () => {
    mockUpdateTenantCommentSettingsApi.mockResolvedValueOnce({
      autoHideReportThreshold: 3,
      commentMode: CommentMode.APPROVAL_REQUIRED,
    });

    await expect(save()).resolves.toEqual({
      autoHideReportThreshold: 3,
      commentMode: "approval_required",
      ok: true,
    });
    expect(mockUpdateTenantCommentSettingsApi).toHaveBeenCalledWith(
      {
        autoHideReportThreshold: 3,
        commentMode: CommentMode.APPROVAL_REQUIRED,
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("reports the failure when the API answers no mode", async () => {
    mockUpdateTenantCommentSettingsApi.mockResolvedValueOnce({
      autoHideReportThreshold: 3,
      commentMode: CommentMode.UNSPECIFIED,
    });

    await expect(save()).resolves.toEqual({
      message: "Could not save the comment settings. Please try again later.",
      ok: false,
    });
  });

  it.each([
    [
      "a tenant that is gone",
      Code.NotFound,
      "The requested item could not be found. Go back and open it from the list.",
    ],
    [
      "a failed precondition",
      Code.FailedPrecondition,
      "Could not save the comment settings. Please try again later.",
    ],
  ])("words a refusal of %s", async (_, code, message) => {
    mockUpdateTenantCommentSettingsApi.mockRejectedValueOnce(
      new ConnectError("refused", code)
    );

    await expect(save()).resolves.toEqual({ message, ok: false });
  });

  it("answers a missing session without calling the API", async () => {
    mockGetAccessToken.mockResolvedValue("");

    await expect(save()).resolves.toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
    expect(mockUpdateTenantCommentSettingsApi).not.toHaveBeenCalled();
  });

  it.each([
    ["a session the API rejects", Code.Unauthenticated],
    ["an error it cannot classify", Code.Internal],
  ])("rethrows %s", async (_, code) => {
    const error = new ConnectError("refused", code);
    mockUpdateTenantCommentSettingsApi.mockRejectedValueOnce(error);

    await expect(save()).rejects.toBe(error);
  });
});
