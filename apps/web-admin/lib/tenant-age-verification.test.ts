import { AgeVerification } from "@publira/api-client/admin/types";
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
  mockGetTenantAgeVerificationApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantAgeVerificationApi: vi.fn(),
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
      getTenantAgeVerification: mockGetTenantAgeVerificationApi,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

describe("tenant-age-verification", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("returns the saved rule of the tenant on a successful fetch", async () => {
    mockGetTenantAgeVerificationApi.mockResolvedValueOnce({
      ageVerification: AgeVerification.R18,
    });

    const { getTenantAgeVerification } =
      await import("./tenant-age-verification");

    const result = await getTenantAgeVerification();

    expect(result).toEqual({ ageVerification: "r18", ok: true });
    expect(mockGetTenantAgeVerificationApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:age-verification"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("confirms the operator of the screen's tenant before getTenantAgeVerification reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { getTenantAgeVerification } =
      await import("./tenant-age-verification");

    await expect(getTenantAgeVerification()).rejects.toBe(redirect);
    expect(mockGetTenantAgeVerificationApi).not.toHaveBeenCalled();
  });

  it("treats an unspecified rule as a failed read and drops the cache entry", async () => {
    mockGetTenantAgeVerificationApi.mockResolvedValueOnce({
      ageVerification: AgeVerification.UNSPECIFIED,
    });

    const { getTenantAgeVerification } =
      await import("./tenant-age-verification");

    const result = await getTenantAgeVerification();

    expect(result).toEqual({
      message: "Could not load the age verification. Please try again later.",
      ok: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("reports a failed read without naming a saved rule and drops the cache entry", async () => {
    mockGetTenantAgeVerificationApi.mockRejectedValueOnce(
      new ConnectError("tenant unavailable", Code.Unavailable)
    );

    const { getTenantAgeVerification } =
      await import("./tenant-age-verification");

    const result = await getTenantAgeVerification();

    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("ageVerification");
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenantAgeVerificationApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantAgeVerification } =
      await import("./tenant-age-verification");

    await expect(getTenantAgeVerification()).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});
