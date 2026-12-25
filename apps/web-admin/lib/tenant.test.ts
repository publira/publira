import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { getTenantDomainCandidates } from "@publira/utils/request-host";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetTenantByDomain, mockReadTagRevalidatedAt } = vi.hoisted(() => ({
  mockGetTenantByDomain: vi.fn(),
  mockReadTagRevalidatedAt: vi.fn((): Promise<number | undefined> =>
    Promise.resolve(0)
  ),
}));

vi.mock("@publira/api-client/admin/client", () => ({
  createAdminApiClient: () => ({
    auth: {
      getTenantByDomain: mockGetTenantByDomain,
    },
  }),
}));

vi.mock("@publira/next-cache-handlers/tags", () => ({
  readTagRevalidatedAt: mockReadTagRevalidatedAt,
}));

const NORMALIZED_TENANT_ID = "018f0e6a-1000-7000-8000-000000000002";
const LEGACY_TENANT_ID = "018f0e6a-1000-7000-8000-000000000003";

/**
 * Answers the first candidate a tenant's console host is stored as, in the
 * order the request lists them, the way `GetTenantByDomain` does.
 */
const storeConsoleHosts = (stored: Record<string, string>) => {
  mockGetTenantByDomain.mockImplementation(
    ({ domains = [] }: { domains?: string[] }) => {
      const tenantId = domains
        .map((domain) => stored[domain])
        .find((id) => id !== undefined);

      return tenantId === undefined
        ? Promise.reject(new ConnectError("tenant not found", Code.NotFound))
        : Promise.resolve({ defaultLocale: "en", tenantId });
    }
  );
};

const resolveHost = async (host: string) => {
  const { resolveTenantRouting } = await import("./tenant");

  return resolveTenantRouting(
    getTenantDomainCandidates(new Headers({ Host: host }))
  );
};

describe("tenant", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    vi.unstubAllEnvs();

    const { clearTenantRoutingCache } = await import("./tenant");

    clearTenantRoutingCache();
    mockReadTagRevalidatedAt.mockImplementation(() => Promise.resolve(0));
  });

  it("resolves the tenantId from the admin domain candidates", async () => {
    mockGetTenantByDomain.mockResolvedValueOnce({
      defaultLocale: "en",
      tenantId: "018f0e6a-1000-7000-8000-000000000001",
    });

    const { resolveTenantRouting } = await import("./tenant");

    await expect(
      resolveTenantRouting(["admin.example.com"])
    ).resolves.toMatchObject({
      tenantId: "018f0e6a-1000-7000-8000-000000000001",
    });

    expect(mockGetTenantByDomain).toHaveBeenCalledWith({
      domains: ["admin.example.com"],
    });
  });

  /**
   * The proxy publishes this value to the browser, so `<html lang>` and the
   * client error boundary name the language the tenant saved rather than the
   * one the visitor's browser asked for.
   */
  it("carries the tenant's saved default locale alongside the id", async () => {
    mockGetTenantByDomain.mockResolvedValueOnce({
      defaultLocale: "en",
      tenantId: "018f0e6a-1000-7000-8000-000000000001",
    });

    const { resolveTenantRouting } = await import("./tenant");

    await expect(
      resolveTenantRouting(["admin.example.com"])
    ).resolves.toMatchObject({ defaultLocale: "en" });
  });

  it("names no locale for a code this build serves no catalog for", async () => {
    mockGetTenantByDomain.mockResolvedValueOnce({
      defaultLocale: "fr",
      tenantId: "018f0e6a-1000-7000-8000-000000000001",
    });

    const { resolveTenantRouting } = await import("./tenant");

    await expect(
      resolveTenantRouting(["admin.example.com"])
    ).resolves.toMatchObject({
      defaultLocale: null,
      tenantId: "018f0e6a-1000-7000-8000-000000000001",
    });
  });

  it("returns null for an unregistered domain", async () => {
    mockGetTenantByDomain.mockRejectedValueOnce(
      new ConnectError("tenant not found", Code.NotFound)
    );

    const { resolveTenantRouting } = await import("./tenant");

    await expect(
      resolveTenantRouting(["admin.unknown.example"])
    ).resolves.toEqual({ defaultLocale: null, tenantId: null });
  });

  it("answers a suspended tenant without remembering it, so a resume opens the console at once", async () => {
    mockGetTenantByDomain
      .mockRejectedValueOnce(
        new ConnectError(
          "tenant is suspended",
          Code.FailedPrecondition,
          undefined,
          [
            {
              desc: ErrorInfoSchema,
              value: { domain: "publira", reason: "TENANT_SUSPENDED" },
            },
          ]
        )
      )
      .mockResolvedValueOnce({
        defaultLocale: "en",
        tenantId: "018f0e6a-1000-7000-8000-000000000001",
      });

    const { resolveTenantRouting, SUSPENDED_TENANT } = await import("./tenant");

    await expect(resolveTenantRouting(["admin.paused.example"])).resolves.toBe(
      SUSPENDED_TENANT
    );
    await expect(
      resolveTenantRouting(["admin.paused.example"])
    ).resolves.toEqual({
      defaultLocale: "en",
      tenantId: "018f0e6a-1000-7000-8000-000000000001",
    });
    expect(mockGetTenantByDomain).toHaveBeenCalledTimes(2);
  });

  it("rethrows an unexpected error", async () => {
    mockGetTenantByDomain.mockRejectedValueOnce(new Error("db timeout"));

    const { resolveTenantRouting } = await import("./tenant");

    await expect(resolveTenantRouting(["admin.example.com"])).rejects.toThrow(
      "db timeout"
    );
  });

  it("drops one tenant's cached routing so the next request reads the new default", async () => {
    const saved = "018f0e6a-1000-7000-8000-000000000001";
    const other = "018f0e6a-1000-7000-8000-000000000002";

    mockGetTenantByDomain
      .mockResolvedValueOnce({ defaultLocale: "en", tenantId: saved })
      .mockResolvedValueOnce({ defaultLocale: "ja", tenantId: other })
      .mockResolvedValueOnce({ defaultLocale: "ja", tenantId: saved });

    const { forgetTenantRouting, resolveTenantRouting } =
      await import("./tenant");

    await expect(
      resolveTenantRouting(["admin.saved.example"])
    ).resolves.toMatchObject({ defaultLocale: "en", tenantId: saved });
    await expect(
      resolveTenantRouting(["admin.other.example"])
    ).resolves.toMatchObject({ defaultLocale: "ja", tenantId: other });

    // The first answer is what a later request would keep for the TTL.
    await expect(
      resolveTenantRouting(["admin.saved.example"])
    ).resolves.toMatchObject({ defaultLocale: "en" });
    expect(mockGetTenantByDomain).toHaveBeenCalledTimes(2);

    forgetTenantRouting(`  ${saved}  `);

    await expect(
      resolveTenantRouting(["admin.saved.example"])
    ).resolves.toMatchObject({ defaultLocale: "ja", tenantId: saved });
    await expect(
      resolveTenantRouting(["admin.other.example"])
    ).resolves.toMatchObject({ defaultLocale: "ja", tenantId: other });
    expect(mockGetTenantByDomain).toHaveBeenCalledTimes(3);
  });

  it("keeps one cache for every copy of this module in the process", async () => {
    const tenantId = "018f0e6a-1000-7000-8000-000000000001";

    mockGetTenantByDomain
      .mockResolvedValueOnce({ defaultLocale: "en", tenantId })
      .mockResolvedValueOnce({ defaultLocale: "ja", tenantId });

    const first = await import("./tenant");

    await expect(
      first.resolveTenantRouting(["admin.shared.example"])
    ).resolves.toMatchObject({ defaultLocale: "en", tenantId });

    vi.resetModules();

    const second = await import("./tenant");

    await expect(
      second.resolveTenantRouting(["admin.shared.example"])
    ).resolves.toMatchObject({ defaultLocale: "en", tenantId });
    expect(mockGetTenantByDomain).toHaveBeenCalledTimes(1);

    second.forgetTenantRouting(tenantId);
    vi.resetModules();

    const third = await import("./tenant");

    await expect(
      third.resolveTenantRouting(["admin.shared.example"])
    ).resolves.toMatchObject({ defaultLocale: "ja", tenantId });
    expect(mockGetTenantByDomain).toHaveBeenCalledTimes(2);
  });

  it("reads a held tenant again once its site tag is revalidated", async () => {
    const tenantId = "018f0e6a-1000-7000-8000-000000000001";

    mockGetTenantByDomain
      .mockResolvedValueOnce({ defaultLocale: "en", tenantId })
      .mockResolvedValueOnce({ defaultLocale: "ja", tenantId });

    const { resolveTenantRouting } = await import("./tenant");

    await expect(
      resolveTenantRouting(["admin.saved.example"])
    ).resolves.toMatchObject({ defaultLocale: "en", tenantId });

    mockReadTagRevalidatedAt.mockResolvedValue(Number.MAX_SAFE_INTEGER);

    await expect(
      resolveTenantRouting(["admin.saved.example"])
    ).resolves.toMatchObject({ defaultLocale: "ja", tenantId });
    expect(mockGetTenantByDomain).toHaveBeenCalledTimes(2);
    expect(mockReadTagRevalidatedAt).toHaveBeenCalledWith(
      `tenant:${tenantId}:site`
    );
  });

  it("keeps a held tenant when Redis cannot be read", async () => {
    const tenantId = "018f0e6a-1000-7000-8000-000000000001";

    mockGetTenantByDomain.mockResolvedValue({
      defaultLocale: "en",
      tenantId,
    });

    const { resolveTenantRouting } = await import("./tenant");

    await resolveTenantRouting(["admin.saved.example"]);
    mockReadTagRevalidatedAt.mockResolvedValue(undefined);
    await expect(
      resolveTenantRouting(["admin.saved.example"])
    ).resolves.toMatchObject({ defaultLocale: "en", tenantId });
    expect(mockGetTenantByDomain).toHaveBeenCalledOnce();
  });

  it("shares one lookup between concurrent requests for a host", async () => {
    const tenantId = "018f0e6a-1000-7000-8000-000000000001";

    mockGetTenantByDomain.mockResolvedValue({ defaultLocale: "en", tenantId });

    const { resolveTenantRouting } = await import("./tenant");

    await expect(
      Promise.all([
        resolveTenantRouting(["admin.busy.example"]),
        resolveTenantRouting(["admin.busy.example"]),
      ])
    ).resolves.toEqual([
      { defaultLocale: "en", tenantId },
      { defaultLocale: "en", tenantId },
    ]);
    expect(mockGetTenantByDomain).toHaveBeenCalledOnce();
  });

  it("holds an unknown host without asking about any tag", async () => {
    mockGetTenantByDomain.mockRejectedValue(
      new ConnectError("tenant not found", Code.NotFound)
    );

    const { resolveTenantRouting } = await import("./tenant");

    await resolveTenantRouting(["admin.unknown.example"]);
    await resolveTenantRouting(["admin.unknown.example"]);

    expect(mockGetTenantByDomain).toHaveBeenCalledOnce();
    expect(mockReadTagRevalidatedAt).not.toHaveBeenCalled();
  });

  it("keeps serving a held tenant when the read its moved tag asks for fails", async () => {
    const tenantId = "018f0e6a-1000-7000-8000-000000000001";

    mockGetTenantByDomain
      .mockResolvedValueOnce({ defaultLocale: "en", tenantId })
      .mockRejectedValueOnce(new Error("upstream down"));

    const { resolveTenantRouting } = await import("./tenant");

    await resolveTenantRouting(["admin.saved.example"]);
    mockReadTagRevalidatedAt.mockResolvedValue(Number.MAX_SAFE_INTEGER);

    await expect(
      resolveTenantRouting(["admin.saved.example"])
    ).resolves.toMatchObject({ defaultLocale: "en", tenantId });
    expect(mockGetTenantByDomain).toHaveBeenCalledTimes(2);
  });

  it("answers a suspension even while a tenant is held", async () => {
    const tenantId = "018f0e6a-1000-7000-8000-000000000001";

    mockGetTenantByDomain
      .mockResolvedValueOnce({ defaultLocale: "en", tenantId })
      .mockRejectedValueOnce(
        new ConnectError(
          "tenant is suspended",
          Code.FailedPrecondition,
          undefined,
          [
            {
              desc: ErrorInfoSchema,
              value: { domain: "publira", reason: "TENANT_SUSPENDED" },
            },
          ]
        )
      );

    const { resolveTenantRouting, SUSPENDED_TENANT } = await import("./tenant");

    await resolveTenantRouting(["admin.paused.example"]);
    mockReadTagRevalidatedAt.mockResolvedValue(Number.MAX_SAFE_INTEGER);

    await expect(resolveTenantRouting(["admin.paused.example"])).resolves.toBe(
      SUSPENDED_TENANT
    );
  });

  describe("a request for a fully qualified host", () => {
    it("reaches the tenant whose console host is stored without the dot", async () => {
      storeConsoleHosts({ "admin.shop.example:3080": NORMALIZED_TENANT_ID });

      await expect(resolveHost("admin.shop.example.:3080")).resolves.toEqual({
        defaultLocale: "en",
        tenantId: NORMALIZED_TENANT_ID,
      });
      expect(mockGetTenantByDomain).toHaveBeenCalledWith({
        domains: ["admin.shop.example.:3080", "admin.shop.example:3080"],
      });
    });

    it("prefers a console host still stored with its dot", async () => {
      storeConsoleHosts({
        "console.shop.example": NORMALIZED_TENANT_ID,
        "console.shop.example.": LEGACY_TENANT_ID,
      });

      await expect(resolveHost("console.shop.example.")).resolves.toEqual({
        defaultLocale: "en",
        tenantId: LEGACY_TENANT_ID,
      });
    });

    it("looks up an undotted console host as it is", async () => {
      storeConsoleHosts({
        "console.shop.example": NORMALIZED_TENANT_ID,
        "console.shop.example.": LEGACY_TENANT_ID,
      });

      await expect(resolveHost("console.shop.example")).resolves.toEqual({
        defaultLocale: "en",
        tenantId: NORMALIZED_TENANT_ID,
      });
      expect(mockGetTenantByDomain).toHaveBeenCalledWith({
        domains: ["console.shop.example"],
      });
    });

    it("resolves an unknown dotted console host to no tenant", async () => {
      storeConsoleHosts({ "console.shop.example": NORMALIZED_TENANT_ID });

      await expect(resolveHost("console.unknown.example.")).resolves.toEqual({
        defaultLocale: null,
        tenantId: null,
      });
    });
  });
});
