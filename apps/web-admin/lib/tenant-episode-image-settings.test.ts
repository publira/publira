import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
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
  mockGetTenantEpisodeImageSettingsApi,
  mockUpdateTenantEpisodeImageSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantEpisodeImageSettingsApi: vi.fn(),
  mockUpdateTenantEpisodeImageSettingsApi: vi.fn(),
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
      getTenantEpisodeImageSettings: mockGetTenantEpisodeImageSettingsApi,
      updateTenantEpisodeImageSettings: mockUpdateTenantEpisodeImageSettingsApi,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const refusedFor = (reason: string) =>
  new ConnectError("refused", Code.FailedPrecondition, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "publira", reason } },
  ]);

const turnOn = {
  expectedRevision: 3n,
  pagesShuffled: true,
  tenantId: "TENANT001",
};

describe("tenant-episode-image-settings", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads the setting and whether the install can shuffle pages, under the setting's tag", async () => {
    mockGetTenantEpisodeImageSettingsApi.mockResolvedValueOnce({
      pageShufflingAvailable: true,
      revision: 3n,
      settings: { pagesShuffled: true },
    });

    const { getTenantEpisodeImageSettings } =
      await import("./tenant-episode-image-settings");

    await expect(getTenantEpisodeImageSettings()).resolves.toEqual({
      ok: true,
      pageShufflingAvailable: true,
      settings: { pagesShuffled: true, revision: 3n },
    });
    expect(mockGetTenantEpisodeImageSettingsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:episode-image-settings"
    );
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith("minutes");
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("reads a tenant that has saved nothing as off, at revision zero", async () => {
    mockGetTenantEpisodeImageSettingsApi.mockResolvedValueOnce({
      pageShufflingAvailable: false,
    });

    const { getTenantEpisodeImageSettings } =
      await import("./tenant-episode-image-settings");

    await expect(getTenantEpisodeImageSettings()).resolves.toEqual({
      ok: true,
      pageShufflingAvailable: false,
      settings: { pagesShuffled: false, revision: 0n },
    });
  });

  it("confirms the operator of the screen's tenant before getTenantEpisodeImageSettings reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { getTenantEpisodeImageSettings } =
      await import("./tenant-episode-image-settings");

    await expect(getTenantEpisodeImageSettings()).rejects.toBe(redirect);
    expect(mockGetTenantEpisodeImageSettingsApi).not.toHaveBeenCalled();
  });

  it("reports a failed read without naming a setting and drops the cache entry", async () => {
    mockGetTenantEpisodeImageSettingsApi.mockRejectedValueOnce(
      new ConnectError("tenant unavailable", Code.Unavailable)
    );

    const { getTenantEpisodeImageSettings } =
      await import("./tenant-episode-image-settings");

    const result = await getTenantEpisodeImageSettings();

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("settings");
    expect(mockCacheLife).toHaveBeenLastCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("saves over the revision it was read at and answers what the API stored", async () => {
    mockUpdateTenantEpisodeImageSettingsApi.mockResolvedValueOnce({
      revision: 4n,
      settings: { pagesShuffled: true },
    });

    const { updateTenantEpisodeImageSettings } =
      await import("./tenant-episode-image-settings");

    await expect(
      updateTenantEpisodeImageSettings(turnOn, "en")
    ).resolves.toEqual({
      ok: true,
      settings: { pagesShuffled: true, revision: 4n },
    });
    expect(mockUpdateTenantEpisodeImageSettingsApi).toHaveBeenCalledWith(
      {
        expectedRevision: 3n,
        settings: { pagesShuffled: true },
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    [
      "TENANT_SETTINGS_CHANGED",
      "The page delivery setting changed elsewhere while this page was open. Reload the page and try again.",
    ],
    [
      "IMAGE_PROCESSOR_NOT_CONFIGURED",
      "Episode pages cannot be delivered as shuffled tiles, because the platform has no image processing service set up. Ask a platform operator to set it up.",
    ],
  ])("words a save refused for %s", async (reason, message) => {
    mockUpdateTenantEpisodeImageSettingsApi.mockRejectedValueOnce(
      refusedFor(reason)
    );

    const { updateTenantEpisodeImageSettings } =
      await import("./tenant-episode-image-settings");

    await expect(
      updateTenantEpisodeImageSettings(turnOn, "en")
    ).resolves.toEqual({ message, ok: false });
  });

  it("words a save the role does not allow", async () => {
    mockUpdateTenantEpisodeImageSettingsApi.mockRejectedValueOnce(
      new ConnectError("denied", Code.PermissionDenied)
    );

    const { updateTenantEpisodeImageSettings } =
      await import("./tenant-episode-image-settings");

    await expect(
      updateTenantEpisodeImageSettings(turnOn, "en")
    ).resolves.toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
  });
});
