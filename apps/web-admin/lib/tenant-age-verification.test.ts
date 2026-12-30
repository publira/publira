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
  mockUpdateTenantAgeVerificationApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantAgeVerificationApi: vi.fn(),
  mockUpdateTenantAgeVerificationApi: vi.fn(),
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
      updateTenantAgeVerification: mockUpdateTenantAgeVerificationApi,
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

const save = async () => {
  const { updateTenantAgeVerification } =
    await import("./tenant-age-verification");

  return await updateTenantAgeVerification(
    { ageVerification: "r15_and_r18", tenantId: "TENANT001" },
    "en"
  );
};

describe("updateTenantAgeVerification", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("sends the settings and answers what was stored", async () => {
    mockUpdateTenantAgeVerificationApi.mockResolvedValueOnce({
      ageVerification: AgeVerification.R15_AND_R18,
    });

    await expect(save()).resolves.toEqual({
      ageVerification: "r15_and_r18",
      ok: true,
    });
    expect(mockUpdateTenantAgeVerificationApi).toHaveBeenCalledWith(
      {
        ageVerification: AgeVerification.R15_AND_R18,
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("reports the failure when the API answers no rule", async () => {
    mockUpdateTenantAgeVerificationApi.mockResolvedValueOnce({
      ageVerification: AgeVerification.UNSPECIFIED,
    });

    await expect(save()).resolves.toEqual({
      message: "Could not save the age verification. Please try again later.",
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
      "Could not save the age verification. Please try again later.",
    ],
  ])("words a refusal of %s", async (_, code, message) => {
    mockUpdateTenantAgeVerificationApi.mockRejectedValueOnce(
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
    expect(mockUpdateTenantAgeVerificationApi).not.toHaveBeenCalled();
  });

  it.each([
    ["a session the API rejects", Code.Unauthenticated],
    ["an error it cannot classify", Code.Internal],
  ])("rethrows %s", async (_, code) => {
    const error = new ConnectError("refused", code);
    mockUpdateTenantAgeVerificationApi.mockRejectedValueOnce(error);

    await expect(save()).rejects.toBe(error);
  });
});
