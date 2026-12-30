import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type * as PageModule from "./page";

const {
  mockCacheLife,
  mockCacheTag,
  mockCreatePage,
  mockCreatePageTranslation,
  mockCreateVersion,
  mockDeletePage,
  mockDeletePageTranslation,
  mockGetAccessToken,
  mockGetPage,
  mockGetVersion,
  mockListPages,
  mockListPageTranslations,
  mockListVersions,
  mockPublishVersion,
  mockRollbackToVersion,
  mockUnpublishPage,
  mockUpdatePage,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCreatePage: vi.fn(),
  mockCreatePageTranslation: vi.fn(),
  mockCreateVersion: vi.fn(),
  mockDeletePage: vi.fn(),
  mockDeletePageTranslation: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetPage: vi.fn(),
  mockGetVersion: vi.fn(),
  mockListPageTranslations: vi.fn(),
  mockListPages: vi.fn(),
  mockListVersions: vi.fn(),
  mockPublishVersion: vi.fn(),
  mockRollbackToVersion: vi.fn(),
  mockUnpublishPage: vi.fn(),
  mockUpdatePage: vi.fn(),
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    pages: {
      createPage: mockCreatePage,
      createPageTranslation: mockCreatePageTranslation,
      createVersion: mockCreateVersion,
      deletePage: mockDeletePage,
      deletePageTranslation: mockDeletePageTranslation,
      getPage: mockGetPage,
      getVersion: mockGetVersion,
      listPageTranslations: mockListPageTranslations,
      listPages: mockListPages,
      listVersions: mockListVersions,
      publishVersion: mockPublishVersion,
      rollbackToVersion: mockRollbackToVersion,
      unpublishPage: mockUnpublishPage,
      updatePage: mockUpdatePage,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

const page = (id: string, title: string) => ({
  id,
  title,
  createdAt: "2026-01-01T00:00:00Z",
  displayInFooter: false,
  publishedVersionId: "",
  slug: `/pages/${id}`,
  updatedAt: "2026-01-01T00:00:00Z",
});

describe("listPages", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("passes the cursor token and the limit through and returns the tokens of the response", async () => {
    mockListPages.mockResolvedValue({
      nextToken: "next-page",
      pages: [],
      previousToken: "previous-page",
    });

    const { listPages, pagesCacheTag } = await import("./page");

    const result = await listPages("TENANT001", "en", {
      limit: 20,
      token: "current-page",
    });

    expect(mockListPages).toHaveBeenCalledWith(
      {
        limit: 20,
        tenant: { tenantId: "TENANT001" },
        token: "current-page",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      nextToken: "next-page",
      ok: true,
      previousToken: "previous-page",
    });
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      pagesCacheTag("TENANT001")
    );
  });

  it("fetches the first page with an empty token", async () => {
    mockListPages.mockResolvedValue({ pages: [] });

    const { listPages } = await import("./page");
    const result = await listPages("TENANT001", "en", {});

    expect(mockListPages).toHaveBeenCalledWith(
      {
        limit: 20,
        tenant: { tenantId: "TENANT001" },
        token: "",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    // A response that names no token still answers with empty strings, so the
    // caller never has to branch on their absence.
    expect(result).toMatchObject({
      nextToken: "",
      ok: true,
      previousToken: "",
    });
  });

  it("returns the keyset order of the server without re-sorting it", async () => {
    mockListPages.mockResolvedValue({
      pages: [page("PAGE002", "Zulu"), page("PAGE001", "Alpha")],
    });

    const { listPages } = await import("./page");
    const result = await listPages("TENANT001", "en", {});

    expect(result.pages.map((item) => item.id)).toEqual(["PAGE002", "PAGE001"]);
  });

  it("returns a result with no token when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { listPages } = await import("./page");

    const result = await listPages("TENANT001", "en", {
      token: "current-page",
    });

    expect(mockListPages).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      nextToken: "",
      ok: false,
      pages: [],
      previousToken: "",
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("returns a result with no token when the fetch fails", async () => {
    mockListPages.mockRejectedValue(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { listPages } = await import("./page");

    const result = await listPages("TENANT001", "en", {
      token: "current-page",
    });

    expect(result).toMatchObject({
      nextToken: "",
      ok: false,
      pages: [],
      previousToken: "",
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListPages.mockRejectedValue(new ConnectError("boom", Code.Internal));

    const { listPages } = await import("./page");

    await expect(listPages("TENANT001", "en")).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

const slugViolation = (reason = "") =>
  new ConnectError("invalid slug", Code.InvalidArgument, undefined, [
    {
      desc: BadRequestSchema,
      value: { fieldViolations: [{ field: "slug", reason }] },
    },
  ]);

describe("listPublishedPages", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("walks every page of the list and keeps only the published pages, sorted by title", async () => {
    mockListPages
      .mockResolvedValueOnce({
        nextToken: "second",
        pages: [
          { ...page("p1", "Terms"), publishedVersionId: "v1" },
          page("p2", "Draft"),
        ],
      })
      .mockResolvedValueOnce({
        nextToken: "",
        pages: [{ ...page("p3", "Privacy"), publishedVersionId: "v3" }],
      });

    const { listPublishedPages, pagesCacheTag } = await import("./page");
    const result = await listPublishedPages("TENANT001", "en");

    expect(mockListPages).toHaveBeenNthCalledWith(
      2,
      { limit: 100, tenant: { tenantId: "TENANT001" }, token: "second" },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      ok: true,
      pages: [
        { id: "p3", title: "Privacy" },
        { id: "p1", title: "Terms" },
      ],
    });
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      pagesCacheTag("TENANT001")
    );
  });

  // A partial list would read as "these are all the published pages" and hide
  // the rest from the picker.
  it("fails rather than answering a list whose walk did not finish", async () => {
    mockListPages.mockResolvedValue({
      nextToken: "same",
      pages: [{ ...page("p1", "Terms"), publishedVersionId: "v1" }],
    });

    const { listPublishedPages } = await import("./page");
    const result = await listPublishedPages("TENANT001", "en");

    expect(result).toEqual({
      message: "Could not load the page. Please try again later.",
      ok: false,
      requiresSignIn: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("asks for a sign-in when there is no session", async () => {
    mockGetAccessToken.mockResolvedValueOnce("");

    const { listPublishedPages } = await import("./page");
    const result = await listPublishedPages("TENANT001", "en");

    expect(result).toMatchObject({ ok: false, requiresSignIn: true });
    expect(mockListPages).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("reports a failed page of the walk as a message", async () => {
    mockListPages.mockRejectedValue(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { listPublishedPages } = await import("./page");
    const result = await listPublishedPages("TENANT001", "en");

    expect(result).toMatchObject({ ok: false, requiresSignIn: false });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListPages.mockRejectedValue(new ConnectError("boom", Code.Internal));

    const { listPublishedPages } = await import("./page");

    await expect(listPublishedPages("TENANT001", "en")).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("createPage", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const input = { slug: "/login", tenantId: "TENANT001", title: "Help" };

  it("puts a reserved slug on the slug field with its own message", async () => {
    mockCreatePage.mockRejectedValue(slugViolation("PAGE_SLUG_RESERVED"));

    const { createPage } = await import("./page");
    const result = await createPage(input, "en");

    expect(result).toEqual({
      field: "slug",
      message:
        "The site keeps this path for signing in, signing up, the links in its emails, or account settings. Choose a different slug.",
      ok: false,
    });
  });

  it("puts a slug the site answers before its pages on the slug field with its own message", async () => {
    mockCreatePage.mockRejectedValue(slugViolation("PAGE_SLUG_UNREACHABLE"));

    const { createPage } = await import("./page");
    const result = await createPage({ ...input, slug: "/ja" }, "en");

    expect(result).toEqual({
      field: "slug",
      message:
        "The site answers this path itself, as a language prefix, its API, or a health check, before it looks for a page. Choose a different slug.",
      ok: false,
    });
  });

  it("puts a malformed slug on the slug field", async () => {
    mockCreatePage.mockRejectedValue(slugViolation());

    const { createPage } = await import("./page");
    const result = await createPage(input, "en");

    expect(result).toMatchObject({ field: "slug", ok: false });
    expect(result.ok ? "" : result.message).toContain("lowercase letters");
  });

  it("puts a duplicate slug on the slug field", async () => {
    mockCreatePage.mockRejectedValue(
      new ConnectError("exists", Code.AlreadyExists)
    );

    const { createPage } = await import("./page");
    const result = await createPage(input, "en");

    expect(result).toMatchObject({ field: "slug", ok: false });
  });

  it("tells the operator to delete a page once the tenant holds the most it may", async () => {
    mockCreatePage.mockRejectedValue(
      new ConnectError("page limit", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "PAGE_LIMIT" },
        },
      ])
    );

    const { createPage } = await import("./page");
    const result = await createPage({ ...input, slug: "/help" }, "en");

    expect(result).toEqual({
      message:
        "This site already holds as many pages as it may. Delete one it no longer needs, then try again.",
      ok: false,
    });
  });

  it("leaves a failure that is not about the slug on the form", async () => {
    mockCreatePage.mockRejectedValue(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const { createPage } = await import("./page");
    const result = await createPage(input, "en");

    expect(result).not.toHaveProperty("field");
    expect(result.ok).toBe(false);
  });
});

const SESSION_HEADERS = { headers: { Authorization: "Bearer session-token" } };

const translation = (locale: string, title: string) => ({
  locale,
  title,
  createdAt: "2026-01-01T00:00:00Z",
  id: `TRANSLATION-${locale}`,
  pageId: "PAGE001",
  publishedVersionId: "",
  updatedAt: "2026-01-01T00:00:00Z",
});

describe("updatePage", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockUpdatePage.mockResolvedValue({ page: page("PAGE001", "Help") });
  });

  it("leaves the title out of a request that does not set it", async () => {
    const { updatePage } = await import("./page");

    await updatePage(
      { displayInFooter: true, pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    const [request] = mockUpdatePage.mock.calls[0] ?? [];
    expect(request).toEqual(expect.objectContaining({ displayInFooter: true }));
    expect(request).not.toHaveProperty("title");
  });

  it("leaves Show in footer out of a request that does not set it", async () => {
    const { updatePage } = await import("./page");

    await updatePage(
      { pageId: "PAGE001", tenantId: "TENANT001", title: "Help" },
      "en"
    );

    const [request] = mockUpdatePage.mock.calls[0] ?? [];
    expect(request).toEqual(expect.objectContaining({ title: "Help" }));
    expect(request).not.toHaveProperty("displayInFooter");
  });
});

describe("the publication of a page", () => {
  const PAGE_GONE = "The page or version could not be found. Reload the page.";

  const SAVE_FAILED = "Could not save the page. Please try again later.";

  const publishedVersion = {
    agreementRequiredAt: "2026-02-01T00:00:00Z",
    authorUserId: "USER001",
    contentMarkdown: "# Terms",
    createdAt: "2026-01-01T00:00:00Z",
    id: "VERSION001",
    pageId: "PAGE001",
    publishAt: "",
    publishedAt: "2026-02-01T00:00:00Z",
    status: "published",
    versionNumber: 3,
  };

  const target = {
    pageId: "PAGE001",
    tenantId: "TENANT001",
    versionId: "VERSION001",
  };

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("publishes the version of the translation it names", async () => {
    mockPublishVersion.mockResolvedValueOnce({ version: publishedVersion });

    const { publishPageVersion } = await import("./page");

    await expect(
      publishPageVersion({ ...target, translationLocale: "ja" }, "en")
    ).resolves.toEqual({ ok: true, version: publishedVersion });
    expect(mockPublishVersion).toHaveBeenCalledWith(
      {
        locale: "ja",
        pageId: "PAGE001",
        requireAgreement: false,
        tenant: { tenantId: "TENANT001" },
        versionId: "VERSION001",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  // Asking every reader to agree again cannot be taken back, so only a caller
  // that says so may ask for it.
  it.each([
    [undefined, false],
    [false, false],
    [true, true],
  ])(
    "asks every reader to agree again only when told to (%s)",
    async (requireAgreement, sent) => {
      mockPublishVersion.mockResolvedValueOnce({ version: publishedVersion });

      const { publishPageVersion } = await import("./page");
      await publishPageVersion({ ...target, requireAgreement }, "en");

      expect(mockPublishVersion).toHaveBeenCalledWith(
        expect.objectContaining({ locale: "", requireAgreement: sent }),
        { headers: { Authorization: "Bearer session-token" } }
      );
    }
  );

  it("unpublishes the translation it names and answers the page", async () => {
    mockUnpublishPage.mockResolvedValueOnce({
      page: { ...page("PAGE001", "Terms"), locale: "ja" },
    });

    const { unpublishPage } = await import("./page");

    await expect(
      unpublishPage(
        { pageId: "PAGE001", tenantId: "TENANT001", translationLocale: "ja" },
        "en"
      )
    ).resolves.toEqual({
      ok: true,
      page: { ...page("PAGE001", "Terms"), locale: "ja" },
    });
    expect(mockUnpublishPage).toHaveBeenCalledWith(
      { locale: "ja", pageId: "PAGE001", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("rolls the translation it names back to the version", async () => {
    mockRollbackToVersion.mockResolvedValueOnce({ version: publishedVersion });

    const { rollbackPageVersion } = await import("./page");

    await expect(
      rollbackPageVersion({ ...target, translationLocale: "ja" }, "en")
    ).resolves.toEqual({ ok: true, version: publishedVersion });
    expect(mockRollbackToVersion).toHaveBeenCalledWith(
      {
        locale: "ja",
        pageId: "PAGE001",
        tenant: { tenantId: "TENANT001" },
        versionId: "VERSION001",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  const writes: [
    name: string,
    rpc: Mock,
    write: (lib: typeof PageModule) => Promise<{ ok: boolean }>,
  ][] = [
    [
      "publishPageVersion",
      mockPublishVersion,
      (lib) => lib.publishPageVersion(target, "en"),
    ],
    [
      "rollbackPageVersion",
      mockRollbackToVersion,
      (lib) => lib.rollbackPageVersion(target, "en"),
    ],
    [
      "unpublishPage",
      mockUnpublishPage,
      (lib) =>
        lib.unpublishPage({ pageId: "PAGE001", tenantId: "TENANT001" }, "en"),
    ],
  ];

  describe.each(writes)("%s", (_name, rpc, write) => {
    it.each([
      ["a page that is gone", Code.NotFound, PAGE_GONE],
      ["a failed precondition", Code.FailedPrecondition, SAVE_FAILED],
    ])("words a refusal of %s", async (_, code, message) => {
      rpc.mockRejectedValueOnce(new ConnectError("refused", code));

      await expect(write(await import("./page"))).resolves.toEqual({
        message,
        ok: false,
      });
    });
  });
});

describe("listPageTranslations", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("returns the translations in the server's order, under the page's tags", async () => {
    mockListPageTranslations.mockResolvedValue({
      translations: [
        translation("ja", "Privacy policy (ja)"),
        translation("en", "Privacy policy"),
      ],
    });

    const { listPageTranslations } = await import("./page");

    const result = await listPageTranslations(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(mockListPageTranslations).toHaveBeenCalledWith(
      { pageId: "PAGE001", tenant: { tenantId: "TENANT001" } },
      SESSION_HEADERS
    );
    expect(result).toEqual({
      ok: true,
      translations: [
        {
          id: "TRANSLATION-ja",
          locale: "ja",
          publishedVersionId: "",
          title: "Privacy policy (ja)",
        },
        {
          id: "TRANSLATION-en",
          locale: "en",
          publishedVersionId: "",
          title: "Privacy policy",
        },
      ],
    });
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:console-pages");
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:console-pages:PAGE001"
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("leaves out a translation in a locale this build does not serve", async () => {
    mockListPageTranslations.mockResolvedValue({
      translations: [
        translation("ja", "Privacy policy (ja)"),
        translation("fr", "Politique de confidentialité"),
      ],
    });

    const { listPageTranslations } = await import("./page");

    const result = await listPageTranslations(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(
      result.ok ? result.translations.map((item) => item.locale) : []
    ).toEqual(["ja"]);
  });

  it.each([
    ["a missing page", Code.NotFound],
    ["a page outside the tenant", Code.PermissionDenied],
    ["an id the server refuses as not a page id", Code.InvalidArgument],
  ])("reports %s as not found", async (_label, code) => {
    mockListPageTranslations.mockRejectedValue(
      new ConnectError("page not found", code)
    );

    const { listPageTranslations } = await import("./page");

    const result = await listPageTranslations(
      { pageId: "PAGE404", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({ notFound: true, ok: false });
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("asks for a sign-in without calling the RPC when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { listPageTranslations } = await import("./page");

    const result = await listPageTranslations(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(mockListPageTranslations).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, requiresSignIn: true });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("reports a failure other than a missing page as a message", async () => {
    mockListPageTranslations.mockRejectedValue(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { listPageTranslations } = await import("./page");

    const result = await listPageTranslations(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toMatchObject({ ok: false, requiresSignIn: false });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListPageTranslations.mockRejectedValue(
      new ConnectError("boom", Code.Internal)
    );

    const { listPageTranslations } = await import("./page");

    await expect(
      listPageTranslations({ pageId: "PAGE001", tenantId: "TENANT001" }, "en")
    ).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("getPage", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("returns the page without dropping the cache entry", async () => {
    mockGetPage.mockResolvedValue({ page: page("PAGE001", "Privacy") });

    const { getPage, pageCacheTag, pagesCacheTag } = await import("./page");

    const result = await getPage(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toMatchObject({ ok: true, page: { id: "PAGE001" } });
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockCacheTag.mock.calls).toEqual([
      [pagesCacheTag("TENANT001")],
      [pageCacheTag("TENANT001", "PAGE001")],
    ]);
  });

  it("asks for a sign-in without calling the RPC when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { getPage } = await import("./page");

    const result = await getPage(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(mockGetPage).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ok: false, requiresSignIn: true });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it.each([
    ["a missing page", Code.NotFound],
    ["a page outside the tenant", Code.PermissionDenied],
    ["an id the server refuses as not a page id", Code.InvalidArgument],
  ])("keeps %s as a cacheable not found", async (_label, code) => {
    mockGetPage.mockRejectedValue(new ConnectError("page not found", code));

    const { getPage } = await import("./page");

    const result = await getPage(
      { pageId: "PAGE404", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({ notFound: true, ok: false });
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it.each([
    ["no page", {}],
    ["a page with an empty id", { page: page("", "Privacy") }],
  ])(
    "keeps an answer with %s as a cacheable not found",
    async (_label, response) => {
      mockGetPage.mockResolvedValue(response);

      const { getPage } = await import("./page");

      const result = await getPage(
        { pageId: "PAGE001", tenantId: "TENANT001" },
        "en"
      );

      expect(result).toEqual({ notFound: true, ok: false });
      expect(mockCacheLife).not.toHaveBeenCalled();
    }
  );

  it("reports a failure other than a missing page as a message", async () => {
    mockGetPage.mockRejectedValue(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { getPage } = await import("./page");

    const result = await getPage(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toMatchObject({ ok: false, requiresSignIn: false });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetPage.mockRejectedValue(new ConnectError("boom", Code.Internal));

    const { getPage } = await import("./page");

    await expect(
      getPage({ pageId: "PAGE001", tenantId: "TENANT001" }, "en")
    ).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("listPageVersions", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("asks for one page of the history without bodies and returns its tokens", async () => {
    mockListVersions.mockResolvedValue({
      nextToken: "older",
      previousToken: "newer",
      versions: [
        {
          contentMarkdown: "",
          id: "VERSION001",
          pageId: "PAGE001",
          status: "published",
          versionNumber: 1,
        },
      ],
    });

    const { listPageVersions, pageCacheTag } = await import("./page");

    const result = await listPageVersions(
      {
        pageId: "PAGE001",
        tenantId: "TENANT001",
        token: "current",
        translationLocale: "en",
      },
      "en"
    );

    expect(mockListVersions).toHaveBeenCalledWith(
      {
        limit: 20,
        locale: "en",
        omitContentMarkdown: true,
        pageId: "PAGE001",
        tenant: { tenantId: "TENANT001" },
        token: "current",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      nextToken: "older",
      ok: true,
      previousToken: "newer",
      versions: [{ id: "VERSION001", status: "published" }],
    });
    expect(result.versions[0]).not.toHaveProperty("contentMarkdown");
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      pageCacheTag("TENANT001", "PAGE001")
    );
  });

  // The server of the release before ignores the limit and the token.
  it("reads an answer with every version and no token as a history of one page", async () => {
    mockListVersions.mockResolvedValue({
      versions: [
        { contentMarkdown: "# Two", id: "VERSION002", versionNumber: 2 },
        { contentMarkdown: "# One", id: "VERSION001", versionNumber: 1 },
      ],
    });

    const { listPageVersions } = await import("./page");

    const result = await listPageVersions(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toMatchObject({
      nextToken: "",
      ok: true,
      previousToken: "",
      versions: [{ id: "VERSION002" }, { id: "VERSION001" }],
    });
  });

  it("asks for a sign-in without calling the RPC when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { listPageVersions } = await import("./page");

    const result = await listPageVersions(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(mockListVersions).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: false,
      requiresSignIn: true,
      versions: [],
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("reports a failed read as a message", async () => {
    mockListVersions.mockRejectedValue(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { listPageVersions } = await import("./page");

    const result = await listPageVersions(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toMatchObject({
      ok: false,
      requiresSignIn: false,
      versions: [],
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListVersions.mockRejectedValue(new ConnectError("boom", Code.Internal));

    const { listPageVersions } = await import("./page");

    await expect(
      listPageVersions({ pageId: "PAGE001", tenantId: "TENANT001" }, "en")
    ).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("getLatestPageVersion", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads the newest version with its body as a page of one", async () => {
    mockListVersions.mockResolvedValue({
      nextToken: "older",
      versions: [
        { contentMarkdown: "# Two", id: "VERSION002", versionNumber: 2 },
      ],
    });

    const { getLatestPageVersion, pageCacheTag } = await import("./page");

    const result = await getLatestPageVersion(
      { pageId: "PAGE001", tenantId: "TENANT001", translationLocale: "en" },
      "en"
    );

    expect(mockListVersions).toHaveBeenCalledWith(
      {
        limit: 1,
        locale: "en",
        pageId: "PAGE001",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      ok: true,
      version: { contentMarkdown: "# Two", id: "VERSION002" },
    });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      pageCacheTag("TENANT001", "PAGE001")
    );
  });

  it("takes the first of every version from the server of the release before", async () => {
    mockListVersions.mockResolvedValue({
      versions: [
        { contentMarkdown: "# Two", id: "VERSION002", versionNumber: 2 },
        { contentMarkdown: "# One", id: "VERSION001", versionNumber: 1 },
      ],
    });

    const { getLatestPageVersion } = await import("./page");

    const result = await getLatestPageVersion(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toMatchObject({ ok: true, version: { id: "VERSION002" } });
  });

  it("answers no version for a translation without one", async () => {
    mockListVersions.mockResolvedValue({ versions: [] });

    const { getLatestPageVersion } = await import("./page");

    const result = await getLatestPageVersion(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({ ok: true, version: null });
  });

  it("reports a failed read as a message", async () => {
    mockListVersions.mockRejectedValue(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { getLatestPageVersion } = await import("./page");

    const result = await getLatestPageVersion(
      { pageId: "PAGE001", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toMatchObject({ ok: false, requiresSignIn: false });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListVersions.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getLatestPageVersion } = await import("./page");

    await expect(
      getLatestPageVersion({ pageId: "PAGE001", tenantId: "TENANT001" }, "en")
    ).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("getPageVersion", () => {
  const input = {
    pageId: "PAGE001",
    tenantId: "TENANT001",
    translationLocale: "en",
    versionId: "VERSION001",
  } as const;

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads one version with its body", async () => {
    mockGetVersion.mockResolvedValue({
      version: { contentMarkdown: "# One", id: "VERSION001", versionNumber: 1 },
    });

    const { getPageVersion } = await import("./page");

    const result = await getPageVersion(input, "en");

    expect(mockGetVersion).toHaveBeenCalledWith(
      {
        locale: "en",
        pageId: "PAGE001",
        tenant: { tenantId: "TENANT001" },
        versionId: "VERSION001",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockListVersions).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: true,
      version: { contentMarkdown: "# One", id: "VERSION001" },
    });
  });

  it("reads the version from the whole list on a server without GetVersion", async () => {
    mockGetVersion.mockRejectedValue(
      new ConnectError("not implemented", Code.Unimplemented)
    );
    mockListVersions.mockResolvedValue({
      versions: [
        { contentMarkdown: "# Two", id: "VERSION002", versionNumber: 2 },
        { contentMarkdown: "# One", id: "VERSION001", versionNumber: 1 },
      ],
    });

    const { getPageVersion } = await import("./page");

    const result = await getPageVersion(input, "en");

    expect(mockListVersions).toHaveBeenCalledWith(
      { locale: "en", pageId: "PAGE001", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      ok: true,
      version: { contentMarkdown: "# One", id: "VERSION001" },
    });
  });

  it("reports a version the server does not have as not found", async () => {
    mockGetVersion.mockRejectedValue(
      new ConnectError("version not found", Code.NotFound)
    );

    const { getPageVersion } = await import("./page");

    await expect(getPageVersion(input, "en")).resolves.toEqual({
      message: "The page or version could not be found. Reload the page.",
      ok: false,
    });
  });

  it("rethrows a rejected session for the sign-in flow", async () => {
    mockGetVersion.mockRejectedValue(
      new ConnectError("session expired", Code.Unauthenticated)
    );

    const { getPageVersion } = await import("./page");

    await expect(getPageVersion(input, "en")).rejects.toThrow(ConnectError);
  });

  it("rethrows an error it cannot classify", async () => {
    const error = new ConnectError("boom", Code.Internal);
    mockGetVersion.mockRejectedValueOnce(error);

    const { getPageVersion } = await import("./page");

    await expect(getPageVersion(input, "en")).rejects.toBe(error);
  });
});

describe("the translation a page RPC works on", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("names the translation's locale in the request", async () => {
    mockGetPage.mockResolvedValue({
      page: { ...page("PAGE001", "Privacy"), locale: "en" },
    });

    const { getPage } = await import("./page");

    const result = await getPage(
      { pageId: "PAGE001", tenantId: "TENANT001", translationLocale: "en" },
      "en"
    );

    expect(mockGetPage).toHaveBeenCalledWith(
      { locale: "en", pageId: "PAGE001", tenant: { tenantId: "TENANT001" } },
      SESSION_HEADERS
    );
    expect(result).toMatchObject({ ok: true, page: { locale: "en" } });
  });

  it("leaves the locale empty for the translation the tenant's default resolves to", async () => {
    mockCreateVersion.mockResolvedValue({
      version: { id: "VERSION001", pageId: "PAGE001" },
    });

    const { createPageVersion } = await import("./page");
    await createPageVersion(
      {
        contentMarkdown: "# Privacy",
        pageId: "PAGE001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockCreateVersion).toHaveBeenCalledWith(
      {
        contentMarkdown: "# Privacy",
        locale: "",
        pageId: "PAGE001",
        tenant: { tenantId: "TENANT001" },
      },
      SESSION_HEADERS
    );
  });
});

describe("createPageTranslation", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const input = {
    pageId: "PAGE001",
    tenantId: "TENANT001",
    title: "Privacy policy",
    translationLocale: "en" as const,
  };

  it("returns the translation it added", async () => {
    mockCreatePageTranslation.mockResolvedValue({
      translation: translation("en", "Privacy policy"),
    });

    const { createPageTranslation } = await import("./page");
    const result = await createPageTranslation(input, "en");

    expect(mockCreatePageTranslation).toHaveBeenCalledWith(
      {
        locale: "en",
        pageId: "PAGE001",
        tenant: { tenantId: "TENANT001" },
        title: "Privacy policy",
      },
      SESSION_HEADERS
    );
    expect(result).toMatchObject({
      ok: true,
      translation: { locale: "en", title: "Privacy policy" },
    });
  });

  it("says the page already has a translation in that locale", async () => {
    mockCreatePageTranslation.mockRejectedValue(
      new ConnectError("exists", Code.AlreadyExists)
    );

    const { createPageTranslation } = await import("./page");
    const result = await createPageTranslation(input, "en");

    expect(result).toEqual({
      message:
        "This page already has a translation in that language. Reload the page.",
      ok: false,
    });
  });
});

describe("deletePageTranslation", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const input = {
    pageId: "PAGE001",
    tenantId: "TENANT001",
    translationLocale: "ja" as const,
  };

  it("deletes the translation in the locale it names", async () => {
    mockDeletePageTranslation.mockResolvedValue({});

    const { deletePageTranslation } = await import("./page");
    const result = await deletePageTranslation(input, "en");

    expect(mockDeletePageTranslation).toHaveBeenCalledWith(
      { locale: "ja", pageId: "PAGE001", tenant: { tenantId: "TENANT001" } },
      SESSION_HEADERS
    );
    expect(result).toEqual({ ok: true });
  });

  it("explains why the page's last translation stays", async () => {
    mockDeletePageTranslation.mockRejectedValue(
      new ConnectError("last translation", Code.FailedPrecondition)
    );

    const { deletePageTranslation } = await import("./page");
    const result = await deletePageTranslation(input, "en");

    expect(result).toEqual({
      message:
        "A page keeps at least one translation, so its last one cannot be deleted.",
      ok: false,
    });
  });
});

const pageKeptError = (reason: string) =>
  new ConnectError("page has to be kept", Code.FailedPrecondition, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "publira", reason } },
  ]);

describe("deletePage", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const input = { pageId: "PAGE001", tenantId: "TENANT001" };

  it("deletes the page with the operator's session", async () => {
    mockDeletePage.mockResolvedValue({});

    const { deletePage } = await import("./page");
    const result = await deletePage(input, "en");

    expect(mockDeletePage).toHaveBeenCalledWith(
      { pageId: "PAGE001", tenant: { tenantId: "TENANT001" } },
      SESSION_HEADERS
    );
    expect(result).toEqual({ ok: true });
  });

  it.each([
    {
      message:
        "This page cannot be deleted while it is published. Unpublish each translation that is published first.",
      reason: "PAGE_PUBLISHED",
      reference: "unpublish",
    },
    {
      message:
        "This page cannot be deleted while it is named as the terms of service or the privacy policy. Name another page, or none, under Settings first.",
      reason: "PAGE_IS_LEGAL_PAGE",
      reference: "legal_pages",
    },
    {
      message:
        "This page cannot be deleted: readers agreed to one of its versions, and what they agreed to is kept.",
      reason: "PAGE_AGREED_TO",
      reference: undefined,
    },
  ])(
    "words $reason as what keeps the page",
    async ({ message, reason, reference }) => {
      mockDeletePage.mockRejectedValue(pageKeptError(reason));

      const { deletePage } = await import("./page");
      const result = await deletePage(input, "en");

      expect(result).toEqual({ message, reference, ok: false });
    }
  );

  // A server newer than this console may refuse for a reason it has no
  // sentence for yet, which is still a refusal rather than a failure.
  it("words a refusal for a reason it does not know as a refusal", async () => {
    mockDeletePage.mockRejectedValue(pageKeptError("PAGE_SOMETHING_NEW"));

    const { deletePage } = await import("./page");
    const result = await deletePage(input, "en");

    expect(result).toEqual({
      message:
        "This page cannot be deleted: a record that has to be kept refers to it.",
      ok: false,
    });
  });

  it("says a page deleted already is gone", async () => {
    mockDeletePage.mockRejectedValue(
      new ConnectError("page not found", Code.NotFound)
    );

    const { deletePage } = await import("./page");
    const result = await deletePage(input, "en");

    expect(result).toEqual({
      message: "This page has already been deleted. Go back to the page list.",
      ok: false,
    });
  });
});

describe("every write", () => {
  const writes: [
    name: string,
    rpc: Mock,
    write: (lib: typeof PageModule) => Promise<{ ok: boolean }>,
    /** The answer to a response without the record; absent where none is read. */
    failure?: string,
  ][] = [
    [
      "createPage",
      mockCreatePage,
      (lib) =>
        lib.createPage(
          { slug: "help", tenantId: "TENANT001", title: "Help" },
          "en"
        ),
      "Could not save the page. Please try again later.",
    ],
    [
      "createPageTranslation",
      mockCreatePageTranslation,
      (lib) =>
        lib.createPageTranslation(
          {
            pageId: "PAGE001",
            tenantId: "TENANT001",
            title: "Help",
            translationLocale: "ja",
          },
          "en"
        ),
      "Could not add the translation. Please try again later.",
    ],
    [
      "createPageVersion",
      mockCreateVersion,
      (lib) =>
        lib.createPageVersion(
          {
            contentMarkdown: "# Help",
            pageId: "PAGE001",
            tenantId: "TENANT001",
          },
          "en"
        ),
      "Could not save the page. Please try again later.",
    ],
    [
      "deletePage",
      mockDeletePage,
      (lib) =>
        lib.deletePage({ pageId: "PAGE001", tenantId: "TENANT001" }, "en"),
    ],
    [
      "deletePageTranslation",
      mockDeletePageTranslation,
      (lib) =>
        lib.deletePageTranslation(
          { pageId: "PAGE001", tenantId: "TENANT001", translationLocale: "ja" },
          "en"
        ),
    ],
    [
      "publishPageVersion",
      mockPublishVersion,
      (lib) =>
        lib.publishPageVersion(
          { pageId: "PAGE001", tenantId: "TENANT001", versionId: "VERSION001" },
          "en"
        ),
      "Could not save the page. Please try again later.",
    ],
    [
      "rollbackPageVersion",
      mockRollbackToVersion,
      (lib) =>
        lib.rollbackPageVersion(
          { pageId: "PAGE001", tenantId: "TENANT001", versionId: "VERSION001" },
          "en"
        ),
      "Could not save the page. Please try again later.",
    ],
    [
      "unpublishPage",
      mockUnpublishPage,
      (lib) =>
        lib.unpublishPage({ pageId: "PAGE001", tenantId: "TENANT001" }, "en"),
      "Could not save the page. Please try again later.",
    ],
    [
      "updatePage",
      mockUpdatePage,
      (lib) =>
        lib.updatePage(
          { pageId: "PAGE001", tenantId: "TENANT001", title: "Help" },
          "en"
        ),
      "Could not save the page. Please try again later.",
    ],
  ];

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each(writes)(
    "%s answers a missing session without calling the API",
    async (_, rpc, write) => {
      mockGetAccessToken.mockResolvedValue("");

      const result = await write(await import("./page"));

      expect(result).toMatchObject({
        message: "Your session is no longer valid. Please sign in again.",
        ok: false,
      });
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "%s rethrows a session the API rejects",
    async (_, rpc, write) => {
      const error = new ConnectError("session expired", Code.Unauthenticated);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./page"))).rejects.toBe(error);
    }
  );

  it.each(writes)(
    "%s rethrows an error it cannot classify",
    async (_, rpc, write) => {
      const error = new ConnectError("boom", Code.Internal);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./page"))).rejects.toBe(error);
    }
  );

  it.each(writes.filter((row) => row[3] !== undefined))(
    "%s reports the failure when the API answers no page, version, or translation",
    async (_, rpc, write, failure) => {
      rpc.mockResolvedValueOnce({});

      await expect(write(await import("./page"))).resolves.toEqual({
        message: failure,
        ok: false,
      });
    }
  );
});

describe("a read whose session the API rejects", () => {
  const reads: [
    name: string,
    rpc: Mock,
    read: (lib: typeof PageModule) => Promise<{ ok: boolean }>,
  ][] = [
    [
      "getLatestPageVersion",
      mockListVersions,
      (lib) =>
        lib.getLatestPageVersion(
          { pageId: "PAGE001", tenantId: "TENANT001" },
          "en"
        ),
    ],
    [
      "getPage",
      mockGetPage,
      (lib) => lib.getPage({ pageId: "PAGE001", tenantId: "TENANT001" }, "en"),
    ],
    [
      "listPageTranslations",
      mockListPageTranslations,
      (lib) =>
        lib.listPageTranslations(
          { pageId: "PAGE001", tenantId: "TENANT001" },
          "en"
        ),
    ],
    ["listPages", mockListPages, (lib) => lib.listPages("TENANT001", "en")],
    [
      "listPageVersions",
      mockListVersions,
      (lib) =>
        lib.listPageVersions(
          { pageId: "PAGE001", tenantId: "TENANT001" },
          "en"
        ),
    ],
    [
      "listPublishedPages",
      mockListPages,
      (lib) => lib.listPublishedPages("TENANT001", "en"),
    ],
  ];

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each(reads)("%s asks for a sign-in", async (_, rpc, read) => {
    rpc.mockRejectedValueOnce(
      new ConnectError("session expired", Code.Unauthenticated)
    );

    await expect(read(await import("./page"))).resolves.toMatchObject({
      ok: false,
      requiresSignIn: true,
    });
    expect(rpc).toHaveBeenCalledOnce();
  });
});
