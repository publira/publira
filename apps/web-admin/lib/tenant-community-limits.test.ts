import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockGetTenantCommunityLimitSettingsApi,
  mockUpdateTenantCommunityLimitSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantCommunityLimitSettingsApi: vi.fn(),
  mockUpdateTenantCommunityLimitSettingsApi: vi.fn(),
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
      getTenantCommunityLimitSettings: mockGetTenantCommunityLimitSettingsApi,
      updateTenantCommunityLimitSettings:
        mockUpdateTenantCommunityLimitSettingsApi,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const platformDefaults = {
  commentPost: { perDay: 100, perMinute: 5 },
  commentReport: { perDay: 50, perMinute: 3 },
  contactMessagePerAccount: { perDay: 10, perHour: 3 },
  contactMessagePerClient: { perDay: 20, perHour: 5 },
  duplicateCommentWindowMinutes: 10,
  episodeRating: { perDay: 200, perMinute: 10 },
  notificationSettings: { perDay: 300, perMinute: 30 },
  viewerPreferences: { perDay: 300, perMinute: 20 },
};

describe("findLooserCommunityLimit", () => {
  it("accepts overrides that are stricter than the platform values", async () => {
    const { findLooserCommunityLimit } =
      await import("./tenant-community-limits");

    expect(
      findLooserCommunityLimit(
        {
          commentPost: { perDay: 40, perMinute: 2 },
          duplicateCommentWindowMinutes: 30,
        },
        platformDefaults
      )
    ).toBeUndefined();
  });

  it("names a count above the platform value", async () => {
    const { findLooserCommunityLimit } =
      await import("./tenant-community-limits");

    expect(
      findLooserCommunityLimit(
        { commentPost: { perDay: 400, perMinute: 5 } },
        platformDefaults
      )
    ).toBe("commentPost");
  });

  it("names a notification settings limit above the platform value", async () => {
    const { findLooserCommunityLimit } =
      await import("./tenant-community-limits");

    expect(
      findLooserCommunityLimit(
        { notificationSettings: { perDay: 300, perMinute: 31 } },
        platformDefaults
      )
    ).toBe("notificationSettings");
  });

  // The duplicate-comment window runs the other way: a shorter span lets a
  // reader repeat themselves sooner, so shortening it is the loosening.
  it("names a duplicate-comment window shorter than the platform one", async () => {
    const { findLooserCommunityLimit } =
      await import("./tenant-community-limits");

    expect(
      findLooserCommunityLimit(
        { duplicateCommentWindowMinutes: 5 },
        platformDefaults
      )
    ).toBe("duplicateCommentWindowMinutes");
  });

  it("treats an absent override as following the platform value", async () => {
    const { findLooserCommunityLimit } =
      await import("./tenant-community-limits");

    expect(findLooserCommunityLimit({}, platformDefaults)).toBeUndefined();
  });
});

describe("tenant-community-limits", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("separates the limits the tenant saved from the platform values", async () => {
    mockGetTenantCommunityLimitSettingsApi.mockResolvedValueOnce({
      platformDefaults,
      overrides: { commentPost: { perDay: 40, perMinute: 2 } },
      revision: 7n,
    });

    const { getTenantCommunityLimitSettings } =
      await import("./tenant-community-limits");

    const result = await getTenantCommunityLimitSettings("TENANT001", "en");

    expect(result.ok).toBe(true);
    expect(result).toMatchObject({
      platformDefaults,
      overrides: {
        commentPost: { perDay: 40, perMinute: 2 },
        commentReport: undefined,
        duplicateCommentWindowMinutes: undefined,
      },
      revision: 7n,
    });
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:community-limits"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("reports a failed read without naming a limit", async () => {
    mockGetTenantCommunityLimitSettingsApi.mockRejectedValueOnce(
      new ConnectError("limits unavailable", Code.Unavailable)
    );

    const { getTenantCommunityLimitSettings } =
      await import("./tenant-community-limits");

    const result = await getTenantCommunityLimitSettings("TENANT001", "en");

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
    mockGetTenantCommunityLimitSettingsApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantCommunityLimitSettings } =
      await import("./tenant-community-limits");

    await expect(
      getTenantCommunityLimitSettings("TENANT001", "en")
    ).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("reports a missing session without naming a limit", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { getTenantCommunityLimitSettings } =
      await import("./tenant-community-limits");

    const result = await getTenantCommunityLimitSettings("TENANT001", "en");

    expect(result).toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
      requiresSignIn: true,
    });
    expect(mockGetTenantCommunityLimitSettingsApi).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("refuses a limit looser than the platform value and names it", async () => {
    mockGetTenantCommunityLimitSettingsApi.mockResolvedValueOnce({
      platformDefaults,
      overrides: {},
      revision: 7n,
    });

    const { updateTenantCommunityLimitSettings } =
      await import("./tenant-community-limits");

    const result = await updateTenantCommunityLimitSettings(
      {
        expectedRevision: 7n,
        overrides: { commentPost: { perDay: 400, perMinute: 5 } },
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message:
        "Comment posting may not be looser than the platform limit. Enter a value at least as strict as the platform limit shown beside it.",
      ok: false,
    });
    expect(mockUpdateTenantCommunityLimitSettingsApi).not.toHaveBeenCalled();
  });

  it("sends an absent group for each limit that follows the platform value", async () => {
    mockGetTenantCommunityLimitSettingsApi.mockResolvedValueOnce({
      platformDefaults,
      overrides: {},
      revision: 7n,
    });
    mockUpdateTenantCommunityLimitSettingsApi.mockResolvedValueOnce({});

    const { updateTenantCommunityLimitSettings } =
      await import("./tenant-community-limits");

    const result = await updateTenantCommunityLimitSettings(
      {
        expectedRevision: 7n,
        overrides: { commentPost: { perDay: 40, perMinute: 2 } },
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({ ok: true });
    expect(mockUpdateTenantCommunityLimitSettingsApi).toHaveBeenCalledWith(
      {
        expectedRevision: 7n,
        overrides: {
          commentPost: { perDay: 40, perMinute: 2 },
          commentReport: undefined,
          contactMessagePerAccount: undefined,
          contactMessagePerClient: undefined,
          duplicateCommentWindowMinutes: undefined,
          episodeRating: undefined,
          notificationSettings: undefined,
          viewerPreferences: undefined,
        },
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("words a stale save as a conflict the operator can act on", async () => {
    mockGetTenantCommunityLimitSettingsApi.mockResolvedValueOnce({
      platformDefaults,
      overrides: {},
      revision: 9n,
    });
    mockUpdateTenantCommunityLimitSettingsApi.mockRejectedValueOnce(
      new ConnectError(
        "community limit settings have changed since they were read",
        Code.FailedPrecondition
      )
    );

    const { updateTenantCommunityLimitSettings } =
      await import("./tenant-community-limits");

    const result = await updateTenantCommunityLimitSettings(
      {
        expectedRevision: 7n,
        overrides: { commentPost: { perDay: 40, perMinute: 2 } },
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

  it("tenantCommunityLimitsCacheTag normalizes the tenant id", async () => {
    const { tenantCommunityLimitsCacheTag } =
      await import("./tenant-community-limits");

    expect(tenantCommunityLimitsCacheTag("  TENANT001 ")).toBe(
      "tenant:TENANT001:community-limits"
    );
  });
});
