import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockReadLegalPageAgreementExemptPaths, mockResolveAccessToken } =
  vi.hoisted(() => ({
    mockReadLegalPageAgreementExemptPaths: vi.fn(),
    mockResolveAccessToken: vi.fn(),
  }));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("./legal-page-agreements", () => ({
  readLegalPageAgreementExemptPaths: mockReadLegalPageAgreementExemptPaths,
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("checkLegalPageAgreementAction", () => {
  it("asks nothing of a reader who is not signed in", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");

    const { checkLegalPageAgreementAction } =
      await import("./legal-page-agreement-actions");

    await expect(
      checkLegalPageAgreementAction(tenantId, "en")
    ).resolves.toBeNull();
    expect(mockReadLegalPageAgreementExemptPaths).not.toHaveBeenCalled();
  });

  it("answers the pages a signed-in reader may still open, read with their session", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("session-token");
    mockReadLegalPageAgreementExemptPaths.mockResolvedValueOnce([
      "/pages/terms",
      "/pages/privacy",
    ]);

    const { checkLegalPageAgreementAction } =
      await import("./legal-page-agreement-actions");

    await expect(
      checkLegalPageAgreementAction(tenantId, "ja")
    ).resolves.toEqual(["/pages/terms", "/pages/privacy"]);
    expect(mockReadLegalPageAgreementExemptPaths).toHaveBeenCalledWith(
      tenantId,
      "ja",
      "session-token"
    );
  });

  it("answers null for a signed-in reader who owes nothing", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("session-token");
    mockReadLegalPageAgreementExemptPaths.mockResolvedValueOnce(null);

    const { checkLegalPageAgreementAction } =
      await import("./legal-page-agreement-actions");

    await expect(
      checkLegalPageAgreementAction(tenantId, "en")
    ).resolves.toBeNull();
  });

  it.each([
    ["a tenant ID that is not one", "TENANT001", "en"],
    ["a locale the site does not serve", tenantId, "xx"],
  ])(
    "answers null without a read for %s",
    async (_label, boundTenantId, boundLocale) => {
      const { checkLegalPageAgreementAction } =
        await import("./legal-page-agreement-actions");

      await expect(
        checkLegalPageAgreementAction(boundTenantId, boundLocale)
      ).resolves.toBeNull();
      expect(mockResolveAccessToken).not.toHaveBeenCalled();
      expect(mockReadLegalPageAgreementExemptPaths).not.toHaveBeenCalled();
    }
  );
});
