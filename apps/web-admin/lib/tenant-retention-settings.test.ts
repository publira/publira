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
  mockGetTenantRetentionSettingsApi,
  mockUpdateTenantRetentionSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantRetentionSettingsApi: vi.fn(),
  mockUpdateTenantRetentionSettingsApi: vi.fn(),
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
      getTenantRetentionSettings: mockGetTenantRetentionSettingsApi,
      updateTenantRetentionSettings: mockUpdateTenantRetentionSettingsApi,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const platformDefaults = {
  contentEventDays: 90,
  dailyRankingSnapshotDays: 90,
  weeklyRankingSnapshotDays: 400,
  withdrawnCommentDays: 180,
};

describe("tenant-retention-settings", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("separates the periods the tenant saved from the platform defaults", async () => {
    mockGetTenantRetentionSettingsApi.mockResolvedValueOnce({
      platformDefaults,
      overrides: { withdrawnCommentDays: 30 },
      revision: 4n,
    });

    const { getTenantRetentionSettings } =
      await import("./tenant-retention-settings");

    const result = await getTenantRetentionSettings();

    expect(result).toEqual({
      platformDefaults,
      ok: true,
      overrides: {
        contentEventDays: undefined,
        dailyRankingSnapshotDays: undefined,
        weeklyRankingSnapshotDays: undefined,
        withdrawnCommentDays: 30,
      },
      revision: 4n,
    });
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:retention-settings"
    );
    // The Platform Console changes the defaults, which clears no tag of this app.
    expect(mockCacheLife).toHaveBeenCalledWith("minutes");
  });

  it("confirms the operator of the screen's tenant before getTenantRetentionSettings reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { getTenantRetentionSettings } =
      await import("./tenant-retention-settings");

    await expect(getTenantRetentionSettings()).rejects.toBe(redirect);
    expect(mockGetTenantRetentionSettingsApi).not.toHaveBeenCalled();
  });

  it("reports a failed read without naming a saved period", async () => {
    mockGetTenantRetentionSettingsApi.mockRejectedValueOnce(
      new ConnectError("retention unavailable", Code.Unavailable)
    );

    const { getTenantRetentionSettings } =
      await import("./tenant-retention-settings");

    const result = await getTenantRetentionSettings();

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("platformDefaults");
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenantRetentionSettingsApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantRetentionSettings } =
      await import("./tenant-retention-settings");

    await expect(getTenantRetentionSettings()).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // Every field is written, so a period the screen left following the platform
  // default has to reach the API as an absent field rather than as a number.
  it("sends an absent field for each period that follows the platform default", async () => {
    mockUpdateTenantRetentionSettingsApi.mockResolvedValueOnce({});

    const { updateTenantRetentionSettings } =
      await import("./tenant-retention-settings");

    const result = await updateTenantRetentionSettings(
      {
        expectedRevision: 4n,
        overrides: { withdrawnCommentDays: 30 },
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({ ok: true });
    expect(mockUpdateTenantRetentionSettingsApi).toHaveBeenCalledWith(
      {
        expectedRevision: 4n,
        overrides: {
          contentEventDays: undefined,
          dailyRankingSnapshotDays: undefined,
          weeklyRankingSnapshotDays: undefined,
          withdrawnCommentDays: 30,
        },
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("words a stale save as a conflict the operator can act on", async () => {
    mockUpdateTenantRetentionSettingsApi.mockRejectedValueOnce(
      new ConnectError(
        "retention settings have changed since they were read",
        Code.FailedPrecondition
      )
    );

    const { updateTenantRetentionSettings } =
      await import("./tenant-retention-settings");

    const result = await updateTenantRetentionSettings(
      {
        expectedRevision: 1n,
        overrides: { withdrawnCommentDays: 30 },
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message:
        "These settings were changed elsewhere while this page was open. Reload the page and enter the change again.",
      ok: false,
    });
  });

  it("tenantRetentionSettingsCacheTag normalizes the tenant id", async () => {
    const { tenantRetentionSettingsCacheTag } =
      await import("./tenant-retention-settings");

    expect(tenantRetentionSettingsCacheTag("  TENANT001 ")).toBe(
      "tenant:TENANT001:retention-settings"
    );
  });
});
