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
  mockUpdateTenantCreatorPageSettingsApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantCreatorPageSettingsApi: vi.fn(),
  mockUpdateTenantCreatorPageSettingsApi: vi.fn(),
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
      updateTenantCreatorPageSettings: mockUpdateTenantCreatorPageSettingsApi,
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

const save = async () => {
  const { updateTenantCreatorPageSettings } =
    await import("./tenant-creator-page-settings");

  return await updateTenantCreatorPageSettings(
    {
      creatorPagesEnabled: true,
      creatorPagesShowSales: false,
      tenantId: "TENANT001",
    },
    "en"
  );
};

describe("updateTenantCreatorPageSettings", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("sends the settings and answers what was stored", async () => {
    mockUpdateTenantCreatorPageSettingsApi.mockResolvedValueOnce({
      creatorPagesEnabled: true,
      creatorPagesShowSales: false,
    });

    await expect(save()).resolves.toEqual({
      creatorPagesEnabled: true,
      creatorPagesShowSales: false,
      ok: true,
    });
    expect(mockUpdateTenantCreatorPageSettingsApi).toHaveBeenCalledWith(
      {
        creatorPagesEnabled: true,
        creatorPagesShowSales: false,
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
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
      "Could not save the author page settings. Please try again later.",
    ],
  ])("words a refusal of %s", async (_, code, message) => {
    mockUpdateTenantCreatorPageSettingsApi.mockRejectedValueOnce(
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
    expect(mockUpdateTenantCreatorPageSettingsApi).not.toHaveBeenCalled();
  });

  it.each([
    ["a session the API rejects", Code.Unauthenticated],
    ["an error it cannot classify", Code.Internal],
  ])("rethrows %s", async (_, code) => {
    const error = new ConnectError("refused", code);
    mockUpdateTenantCreatorPageSettingsApi.mockRejectedValueOnce(error);

    await expect(save()).rejects.toBe(error);
  });
});
