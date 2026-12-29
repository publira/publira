import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getPublishedPage,
  listPublishedPageLinks,
  normalizePublishedPageSlug,
  publishedPageHrefFromSlug,
} from "./pages";

const { mockCacheTag, mockGetPublishedPage, mockListPublishedPages } =
  vi.hoisted(() => ({
    mockCacheTag: vi.fn(),
    mockGetPublishedPage: vi.fn(),
    mockListPublishedPages: vi.fn(),
  }));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    pages: {
      getPublishedPage: mockGetPublishedPage,
      listPublishedPages: mockListPublishedPages,
    },
  },
}));

describe("normalizePublishedPageSlug", () => {
  it("normalizes an empty slug and one of slashes alone to an empty string", () => {
    expect(normalizePublishedPageSlug("")).toBe("");
    expect(normalizePublishedPageSlug(" / ")).toBe("");
    expect(normalizePublishedPageSlug("/")).toBe("");
    expect(normalizePublishedPageSlug("//")).toBe("");
  });

  it("normalizes a slug to one leading slash and no repeated ones", () => {
    expect(normalizePublishedPageSlug("privacy")).toBe("/privacy");
    expect(normalizePublishedPageSlug("/terms")).toBe("/terms");
    expect(normalizePublishedPageSlug("  /privacy  ")).toBe("/privacy");
    expect(normalizePublishedPageSlug("//privacy//")).toBe("/privacy");
    expect(normalizePublishedPageSlug("legal/terms")).toBe("/legal/terms");
    expect(normalizePublishedPageSlug(["legal", "terms"])).toBe("/legal/terms");
  });
});

describe("publishedPageHrefFromSlug", () => {
  it("links to the same path as the stored slug", () => {
    expect(publishedPageHrefFromSlug("/privacy")).toBe("/privacy");
    expect(publishedPageHrefFromSlug("legal/terms")).toBe("/legal/terms");
    expect(publishedPageHrefFromSlug("")).toBe("/");
  });
});

describe("listPublishedPageLinks", () => {
  beforeEach(() => {
    mockCacheTag.mockReset();
    mockListPublishedPages.mockReset();
  });

  it("maps the published pages to their labels and paths", async () => {
    mockListPublishedPages.mockResolvedValueOnce({
      pages: [
        {
          displayInFooter: true,
          id: "page-1",
          slug: "/privacy",
          title: "Privacy Policy",
        },
        {
          displayInFooter: true,
          id: "page-2",
          slug: "/terms",
          title: "Terms of Service",
        },
      ],
    });

    const links = await listPublishedPageLinks("tenant-uuid", "ja");

    expect(mockListPublishedPages).toHaveBeenCalledWith({
      locale: "ja",
      tenant: { tenantId: "tenant-uuid" },
    });
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:tenant-uuid:pages");
    expect(links).toEqual([
      {
        href: "/privacy",
        id: "page-1",
        label: "Privacy Policy",
        slug: "/privacy",
      },
      {
        href: "/terms",
        id: "page-2",
        label: "Terms of Service",
        slug: "/terms",
      },
    ]);
  });

  it("answers no links for an empty tenant ID or a failed read, and asks again after the failure", async () => {
    expect(await listPublishedPageLinks("", "en")).toEqual([]);
    expect(mockListPublishedPages).not.toHaveBeenCalled();

    mockListPublishedPages.mockRejectedValueOnce(new Error("boom"));
    expect(await listPublishedPageLinks("tenant-uuid", "en")).toEqual([]);
    expect(mockListPublishedPages).toHaveBeenCalledTimes(1);

    // A subsequent success after a soft failure still hits the API (failure was not cached).
    mockListPublishedPages.mockResolvedValueOnce({
      pages: [
        {
          displayInFooter: true,
          id: "page-1",
          slug: "/privacy",
          title: "Privacy Policy",
        },
      ],
    });
    const links = await listPublishedPageLinks("tenant-uuid", "en");
    expect(mockListPublishedPages).toHaveBeenCalledTimes(2);
    expect(links).toEqual([
      {
        href: "/privacy",
        id: "page-1",
        label: "Privacy Policy",
        slug: "/privacy",
      },
    ]);
  });
});

describe("getPublishedPage", () => {
  beforeEach(() => {
    mockCacheTag.mockReset();
    mockGetPublishedPage.mockReset();
  });

  it("maps the published page and its version", async () => {
    mockGetPublishedPage.mockResolvedValueOnce({
      page: {
        id: "page-1",
        slug: "/privacy",
        title: "Privacy Policy",
      },
      version: {
        contentMarkdown: "# Heading\n\nBody",
        id: "ver-1",
        publishedAt: "2026-04-01T00:00:00Z",
        versionNumber: 2,
      },
    });

    const result = await getPublishedPage("tenant-uuid", "privacy", "en");

    expect(mockGetPublishedPage).toHaveBeenCalledWith({
      locale: "en",
      slug: "/privacy",
      tenant: { tenantId: "tenant-uuid" },
    });
    expect(result).toEqual({
      ok: true,
      value: {
        contentMarkdown: "# Heading\n\nBody",
        id: "page-1",
        locale: "en",
        publishedAt: "2026-04-01T00:00:00Z",
        publishedLocales: ["en"],
        slug: "/privacy",
        title: "Privacy Policy",
        versionId: "ver-1",
        versionNumber: 2,
      },
    });
    // The locale is a cache-key argument, not part of the tag, so dropping
    // the page tag clears every locale of it.
    expect(mockCacheTag.mock.calls.map((call) => call[0])).toEqual([
      "tenant:tenant-uuid:pages",
      "tenant:tenant-uuid:pages:page-1",
    ]);
  });

  it("keeps the served translation and only its published locales", async () => {
    mockGetPublishedPage.mockResolvedValueOnce({
      page: {
        id: "page-1",
        locale: "ja",
        slug: "/terms",
        title: "Terms of Service",
      },
      publishedLocales: ["ja", "zz", "en"],
      version: {
        contentMarkdown: "Body",
        id: "ver-1",
        publishedAt: "2026-04-01T00:00:00Z",
        versionNumber: 1,
      },
    });

    const result = await getPublishedPage("tenant-uuid", "terms", "en");

    expect(mockGetPublishedPage).toHaveBeenCalledWith({
      locale: "en",
      slug: "/terms",
      tenant: { tenantId: "tenant-uuid" },
    });
    expect(result.ok && result.value).toMatchObject({
      locale: "ja",
      publishedLocales: ["ja", "en"],
      title: "Terms of Service",
    });
    expect(mockCacheTag.mock.calls.map((call) => call[0])).toEqual([
      "tenant:tenant-uuid:pages",
      "tenant:tenant-uuid:pages:page-1",
    ]);
  });

  it("answers null for a page the API does not find, with the leading slash or without it", async () => {
    mockGetPublishedPage.mockRejectedValue(
      new ConnectError("page not found", Code.NotFound)
    );

    await expect(
      getPublishedPage("tenant-uuid", "missing", "en")
    ).resolves.toEqual({
      ok: true,
      value: null,
    });

    // Leading-slash form first, then bare form for legacy storage.
    expect(mockGetPublishedPage).toHaveBeenCalledWith({
      locale: "en",
      slug: "/missing",
      tenant: { tenantId: "tenant-uuid" },
    });
    expect(mockGetPublishedPage).toHaveBeenCalledWith({
      locale: "en",
      slug: "missing",
      tenant: { tenantId: "tenant-uuid" },
    });
  });

  it("tries the slug without its leading slash when the one with it is not found", async () => {
    mockGetPublishedPage
      .mockRejectedValueOnce(new ConnectError("page not found", Code.NotFound))
      .mockResolvedValueOnce({
        page: {
          id: "page-1",
          slug: "privacy",
          title: "Privacy Policy",
        },
        version: {
          contentMarkdown: "body",
          id: "ver-1",
          publishedAt: "2026-04-01T00:00:00Z",
          versionNumber: 1,
        },
      });

    const result = await getPublishedPage("tenant-uuid", "privacy", "en");
    expect(result.ok && result.value?.slug).toBe("privacy");
    expect(mockGetPublishedPage).toHaveBeenNthCalledWith(1, {
      locale: "en",
      slug: "/privacy",
      tenant: { tenantId: "tenant-uuid" },
    });
    expect(mockGetPublishedPage).toHaveBeenNthCalledWith(2, {
      locale: "en",
      slug: "privacy",
      tenant: { tenantId: "tenant-uuid" },
    });
  });

  it("answers null when the response carries no version", async () => {
    mockGetPublishedPage.mockResolvedValueOnce({
      page: { id: "page-1", slug: "/privacy", title: "P" },
      version: undefined,
    });

    await expect(
      getPublishedPage("tenant-uuid", "privacy", "en")
    ).resolves.toEqual({
      ok: true,
      value: null,
    });
  });

  it("answers null when the page has no ID", async () => {
    mockGetPublishedPage.mockResolvedValueOnce({
      page: { slug: "/privacy", title: "P" },
      version: { contentMarkdown: "body", id: "ver-1", versionNumber: 1 },
    });

    await expect(
      getPublishedPage("tenant-uuid", "privacy", "en")
    ).resolves.toEqual({
      ok: true,
      value: null,
    });
  });

  it("answers null for the root slug without calling the API", async () => {
    await expect(getPublishedPage("tenant-uuid", "/", "en")).resolves.toEqual({
      ok: true,
      value: null,
    });
    expect(mockGetPublishedPage).not.toHaveBeenCalled();
  });

  it("answers null for an empty tenant ID without calling the API", async () => {
    await expect(getPublishedPage("  ", "privacy", "en")).resolves.toEqual({
      ok: true,
      value: null,
    });
    expect(mockGetPublishedPage).not.toHaveBeenCalled();
  });

  /**
   * `internal` and friends are not "missing": the page must render a failure,
   * not a 404. It comes back as a value because a `"use cache"` fill that
   * throws fails the whole request before the page can render either.
   */
  it("answers an error it cannot classify as a value instead of throwing", async () => {
    mockGetPublishedPage.mockRejectedValue(
      new ConnectError("boom", Code.Internal)
    );

    await expect(
      getPublishedPage("tenant-uuid", "privacy", "en")
    ).resolves.toEqual({
      message: "Could not load the page content. Please try again later.",
      ok: false,
    });
  });
});
