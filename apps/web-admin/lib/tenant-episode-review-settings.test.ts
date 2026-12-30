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
  mockGetTenantEpisodeReviewSettingsApi,
  mockUpdateTenantEpisodeReviewSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantEpisodeReviewSettingsApi: vi.fn(),
  mockUpdateTenantEpisodeReviewSettingsApi: vi.fn(),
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
      getTenantEpisodeReviewSettings: mockGetTenantEpisodeReviewSettingsApi,
      updateTenantEpisodeReviewSettings:
        mockUpdateTenantEpisodeReviewSettingsApi,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

describe("tenant-episode-review-settings", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("returns whether the tenant requires review, under the setting's tag", async () => {
    mockGetTenantEpisodeReviewSettingsApi.mockResolvedValueOnce({
      episodeReviewRequired: true,
    });

    const { getTenantEpisodeReviewSettings } =
      await import("./tenant-episode-review-settings");

    const result = await getTenantEpisodeReviewSettings();

    expect(result).toEqual({ episodeReviewRequired: true, ok: true });
    expect(mockGetTenantEpisodeReviewSettingsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:episode-review-settings"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("confirms the operator of the screen's tenant before getTenantEpisodeReviewSettings reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { getTenantEpisodeReviewSettings } =
      await import("./tenant-episode-review-settings");

    await expect(getTenantEpisodeReviewSettings()).rejects.toBe(redirect);
    expect(mockGetTenantEpisodeReviewSettingsApi).not.toHaveBeenCalled();
  });

  it("reports a failed read without naming a saved choice", async () => {
    mockGetTenantEpisodeReviewSettingsApi.mockRejectedValueOnce(
      new ConnectError("tenant unavailable", Code.Unavailable)
    );

    const { getTenantEpisodeReviewSettings } =
      await import("./tenant-episode-review-settings");

    const result = await getTenantEpisodeReviewSettings();

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("episodeReviewRequired");
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenantEpisodeReviewSettingsApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantEpisodeReviewSettings } =
      await import("./tenant-episode-review-settings");

    await expect(getTenantEpisodeReviewSettings()).rejects.toThrow(Error);
  });

  it("saves the choice and answers what the API stored", async () => {
    mockUpdateTenantEpisodeReviewSettingsApi.mockResolvedValueOnce({
      episodeReviewRequired: true,
    });

    const { updateTenantEpisodeReviewSettings } =
      await import("./tenant-episode-review-settings");

    const result = await updateTenantEpisodeReviewSettings(
      { episodeReviewRequired: true, tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({ episodeReviewRequired: true, ok: true });
    expect(mockUpdateTenantEpisodeReviewSettingsApi).toHaveBeenCalledWith(
      { episodeReviewRequired: true, tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("words a refused save", async () => {
    mockUpdateTenantEpisodeReviewSettingsApi.mockRejectedValueOnce(
      new ConnectError("denied", Code.PermissionDenied)
    );

    const { updateTenantEpisodeReviewSettings } =
      await import("./tenant-episode-review-settings");

    const result = await updateTenantEpisodeReviewSettings(
      { episodeReviewRequired: false, tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
  });
});
