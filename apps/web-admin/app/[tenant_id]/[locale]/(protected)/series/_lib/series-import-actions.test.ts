import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAssertSameOrigin, mockUpdateTag, mockVerifyAdminSession } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockUpdateTag: vi.fn(),
    mockVerifyAdminSession: vi.fn(),
  }));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/auth-session", () => ({
  verifyAdminSession: mockVerifyAdminSession,
}));

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/series-import", () => ({
  seriesImportCacheTags: (tenantId: string, publicId: string) => [
    `tenant:${tenantId}:console-series`,
    `tenant:${tenantId}:console-series:${publicId}`,
  ],
}));

const { refreshAfterSeriesImportAction } =
  await import("./series-import-actions");

const TENANT_ID = "11111111-1111-4111-8111-111111111111";

describe("refreshAfterSeriesImportAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("expires every tag the import may have made stale, for a signed-in operator", async () => {
    await refreshAfterSeriesImportAction({
      seriesPublicId: "SeedSERSAAA1",
      tenantId: TENANT_ID,
    });

    expect(mockAssertSameOrigin).toHaveBeenCalledOnce();
    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockUpdateTag.mock.calls).toEqual([
      [`tenant:${TENANT_ID}:console-series`],
      [`tenant:${TENANT_ID}:console-series:SeedSERSAAA1`],
    ]);
  });

  it("expires nothing for a series it cannot name", async () => {
    await refreshAfterSeriesImportAction({
      seriesPublicId: " ",
      tenantId: TENANT_ID,
    });

    expect(mockVerifyAdminSession).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("expires nothing once the session has been turned away", async () => {
    mockVerifyAdminSession.mockRejectedValue(new Error("NEXT_REDIRECT"));

    await expect(
      refreshAfterSeriesImportAction({
        seriesPublicId: "SeedSERSAAA1",
        tenantId: TENANT_ID,
      })
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("is refused before the session is read for a request from another origin", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    await expect(
      refreshAfterSeriesImportAction({
        seriesPublicId: "SeedSERSAAA1",
        tenantId: TENANT_ID,
      })
    ).rejects.toThrow("cross-origin request");
    expect(mockVerifyAdminSession).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});
