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
  mockGetTenantCreatorPageSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantCreatorPageSettingsApi: vi.fn(),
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
      getTenantCreatorPageSettings: mockGetTenantCreatorPageSettingsApi,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

describe("tenant-creator-page-settings", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("returns the saved switches of the tenant on a successful fetch", async () => {
    mockGetTenantCreatorPageSettingsApi.mockResolvedValueOnce({
      creatorPagesEnabled: true,
      creatorPagesShowSales: false,
    });

    const { getTenantCreatorPageSettings } =
      await import("./tenant-creator-page-settings");

    const result = await getTenantCreatorPageSettings();

    expect(result).toEqual({
      creatorPagesEnabled: true,
      creatorPagesShowSales: false,
      ok: true,
    });
    expect(mockGetTenantCreatorPageSettingsApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:creator-page-settings"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("confirms the operator of the screen's tenant before getTenantCreatorPageSettings reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { getTenantCreatorPageSettings } =
      await import("./tenant-creator-page-settings");

    await expect(getTenantCreatorPageSettings()).rejects.toBe(redirect);
    expect(mockGetTenantCreatorPageSettingsApi).not.toHaveBeenCalled();
  });

  it("reports a failed read without naming saved switches and drops the cache entry", async () => {
    mockGetTenantCreatorPageSettingsApi.mockRejectedValueOnce(
      new ConnectError("tenant unavailable", Code.Unavailable)
    );

    const { getTenantCreatorPageSettings } =
      await import("./tenant-creator-page-settings");

    const result = await getTenantCreatorPageSettings();

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("creatorPagesEnabled");
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenantCreatorPageSettingsApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantCreatorPageSettings } =
      await import("./tenant-creator-page-settings");

    await expect(getTenantCreatorPageSettings()).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});
