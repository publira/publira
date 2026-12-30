import {
  BadRequestSchema,
  Code,
  ConnectError,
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
  mockGetTenantLegalPagesApi,
  mockUpdateTenantLegalPagesApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantLegalPagesApi: vi.fn(),
  mockUpdateTenantLegalPagesApi: vi.fn(),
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
      getTenantLegalPages: mockGetTenantLegalPagesApi,
      updateTenantLegalPages: mockUpdateTenantLegalPagesApi,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const pageError = (field: string) =>
  new ConnectError("page is not published", Code.InvalidArgument, undefined, [
    {
      desc: BadRequestSchema,
      value: { fieldViolations: [{ field }] },
    },
  ]);

describe("tenant-legal-pages", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads both nominations under the tenant's tag and the page list's tag", async () => {
    mockGetTenantLegalPagesApi.mockResolvedValueOnce({
      pages: {
        privacyPage: {
          pageId: "page-2",
          published: false,
          slug: "privacy",
          title: "Privacy policy",
        },
        termsPage: {
          pageId: "page-1",
          published: true,
          slug: "terms",
          title: "Terms of service",
        },
      },
    });

    const { getTenantLegalPages } = await import("./tenant-legal-pages");
    const result = await getTenantLegalPages();

    expect(result).toEqual({
      ok: true,
      pages: {
        privacyPage: {
          pageId: "page-2",
          published: false,
          slug: "privacy",
          title: "Privacy policy",
        },
        termsPage: {
          pageId: "page-1",
          published: true,
          slug: "terms",
          title: "Terms of service",
        },
      },
    });
    expect(mockGetTenantLegalPagesApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    // Unpublishing or renaming a page clears the page list's tag, and this
    // read reports both.
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:legal-pages",
      "tenant:TENANT001:console-pages"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("confirms the operator of the screen's tenant before getTenantLegalPages reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { getTenantLegalPages } = await import("./tenant-legal-pages");

    await expect(getTenantLegalPages()).rejects.toBe(redirect);
    expect(mockGetTenantLegalPagesApi).not.toHaveBeenCalled();
  });

  it("reads a role with no page as absent", async () => {
    mockGetTenantLegalPagesApi.mockResolvedValueOnce({ pages: {} });

    const { getTenantLegalPages } = await import("./tenant-legal-pages");
    const result = await getTenantLegalPages();

    expect(result).toEqual({
      ok: true,
      pages: { privacyPage: undefined, termsPage: undefined },
    });
  });

  it("reports a read the API could not answer", async () => {
    mockGetTenantLegalPagesApi.mockRejectedValueOnce(
      new ConnectError("legal pages unavailable", Code.Unavailable)
    );

    const { getTenantLegalPages } = await import("./tenant-legal-pages");
    const result = await getTenantLegalPages();

    expect(result).toMatchObject({ ok: false });
    expect(result).not.toHaveProperty("pages");
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenantLegalPagesApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantLegalPages } = await import("./tenant-legal-pages");

    await expect(getTenantLegalPages()).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("writes both ids and reads back what was stored", async () => {
    mockUpdateTenantLegalPagesApi.mockResolvedValueOnce({
      pages: {
        termsPage: {
          pageId: "page-1",
          published: true,
          slug: "terms",
          title: "Terms of service",
        },
      },
    });

    const { updateTenantLegalPages } = await import("./tenant-legal-pages");

    const result = await updateTenantLegalPages(
      { privacyPageId: "", tenantId: "TENANT001", termsPageId: "page-1" },
      "en"
    );

    expect(mockUpdateTenantLegalPagesApi).toHaveBeenCalledWith(
      {
        privacyPageId: "",
        tenant: { tenantId: "TENANT001" },
        termsPageId: "page-1",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      ok: true,
      pages: {
        privacyPage: undefined,
        termsPage: {
          pageId: "page-1",
          published: true,
          slug: "terms",
          title: "Terms of service",
        },
      },
    });
  });

  it.each([
    [
      "terms_page_id",
      "The page chosen as the terms of service is not published. Reload the page and choose again.",
    ],
    [
      "privacy_page_id",
      "The page chosen as the privacy policy is not published. Reload the page and choose again.",
    ],
  ])(
    "names the role whose page the API refused in %s",
    async (field, message) => {
      mockUpdateTenantLegalPagesApi.mockRejectedValueOnce(pageError(field));

      const { updateTenantLegalPages } = await import("./tenant-legal-pages");

      const result = await updateTenantLegalPages(
        {
          privacyPageId: "page-2",
          tenantId: "TENANT001",
          termsPageId: "page-1",
        },
        "en"
      );

      expect(result).toEqual({ message, ok: false });
    }
  );
});
