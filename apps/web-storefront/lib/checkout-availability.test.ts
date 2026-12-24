import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetTenantSiteInfo, mockRedirect } = vi.hoisted(() => ({
  mockGetTenantSiteInfo: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("./tenant", () => ({ getTenantSiteInfo: mockGetTenantSiteInfo }));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("requireCheckoutAvailable", () => {
  it("lets a checkout start on a site that takes payments", async () => {
    mockGetTenantSiteInfo.mockResolvedValueOnce({
      acceptsPayments: true,
      defaultLocale: "ja",
    });

    const { requireCheckoutAvailable } =
      await import("./checkout-availability");

    await expect(
      requireCheckoutAvailable("en", "/plans", tenantId)
    ).resolves.toBeUndefined();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it.each([
    ["en", "/plans"],
    ["ja", "/ja/plans"],
  ] as const)(
    "sends a reader in %s back to %s on a site whose default is English",
    async (locale, path) => {
      mockGetTenantSiteInfo.mockResolvedValueOnce({
        acceptsPayments: false,
        defaultLocale: "en",
      });

      const { requireCheckoutAvailable } =
        await import("./checkout-availability");

      await expect(
        requireCheckoutAvailable(locale, "/plans", tenantId)
      ).rejects.toThrow(new Error(`NEXT_REDIRECT:${path}`));
    }
  );

  it("keeps the reader's locale in the path when the site could not be read", async () => {
    mockGetTenantSiteInfo.mockResolvedValueOnce(null);

    const { requireCheckoutAvailable } =
      await import("./checkout-availability");

    await expect(
      requireCheckoutAvailable("en", "/plans", tenantId)
    ).rejects.toThrow(new Error("NEXT_REDIRECT:/en/plans"));
    expect(mockGetTenantSiteInfo).toHaveBeenCalledTimes(1);
  });

  it("holds the tenant to what the checkout is sold by", async () => {
    mockGetTenantSiteInfo.mockResolvedValueOnce({
      acceptsPayments: true,
      defaultLocale: "en",
    });

    const { requireCheckoutAvailable } =
      await import("./checkout-availability");

    await expect(
      requireCheckoutAvailable("en", "/plans", tenantId, () => false)
    ).rejects.toThrow(new Error("NEXT_REDIRECT:/plans"));
  });
});
