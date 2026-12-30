import { Code, ConnectError } from "@publira/api-client/errors";
import { SitemapEntryKind } from "@publira/api-client/public/catalog";
import { getLocales } from "@publira/i18n";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getSitemapChunk,
  getSitemapFileTokens,
  renderSitemapIndex,
  renderSitemapUrlset,
  respondWithSitemap,
  respondWithSitemapFile,
  SITEMAP_BYTE_LIMIT,
  SITEMAP_URL_LIMIT,
  sitemapEntriesPerFile,
  toSitemapEntryItem,
} from "./sitemap";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetTenantPublicOrigin,
  mockGetTenantSiteInfo,
  mockListSitemapEntries,
  mockListSitemapFileStarts,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetTenantPublicOrigin: vi.fn(),
  mockGetTenantSiteInfo: vi.fn(),
  mockListSitemapEntries: vi.fn(),
  mockListSitemapFileStarts: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    catalog: {
      listSitemapEntries: mockListSitemapEntries,
      listSitemapFileStarts: mockListSitemapFileStarts,
    },
  },
}));

vi.mock("./tenant", () => ({
  getTenantPublicOrigin: mockGetTenantPublicOrigin,
  getTenantSiteInfo: mockGetTenantSiteInfo,
}));

const TENANT_ID = "019d008d-184d-7d31-a78a-89728a746e38";
const ORIGIN = "https://shop.example.com";

const ADDRESS = {
  defaultLocale: "en",
  origin: ORIGIN,
  supportedLocales: getLocales(),
} as const;

const LOCALE_COUNT = getLocales().length;

/** A tenant that offers Japanese and English, Japanese being its default. */
const BILINGUAL_ADDRESS = {
  defaultLocale: "ja",
  origin: ORIGIN,
  supportedLocales: ["ja", "en"],
} as const;

const entry = (overrides: {
  kind: SitemapEntryKind;
  lastModifiedAt?: string;
  publicId?: string;
  publishedLocales?: string[];
  seriesPublicId?: string;
  slug?: string;
}) => ({
  lastModifiedAt: "",
  publicId: "",
  publishedLocales: [],
  seriesPublicId: "",
  slug: "",
  ...overrides,
});

/** A series translated into every locale. */
const seriesEntry = (publicId: string) =>
  entry({
    publicId,
    kind: SitemapEntryKind.SERIES,
    publishedLocales: [...getLocales()],
  });

/** A page at a slug as long as the column holds: the most bytes an entry takes. */
const longestEntry = (publishedLocales: readonly string[]) =>
  toSitemapEntryItem(
    entry({
      kind: SitemapEntryKind.PAGE,
      lastModifiedAt: "2026-01-01T00:00:00Z",
      publishedLocales: [...publishedLocales],
      slug: "/".concat("p".repeat(254)),
    })
  );

/** A series translated into no locale the tenant offers. */
const untranslatedSeriesEntry = (publicId: string) =>
  entry({ kind: SitemapEntryKind.SERIES, publicId });

/**
 * A list of `total` entries, answered by both RPCs as the server answers them:
 * a token names the position it points at, and a file of `entriesPerFile`
 * entries starts at every multiple of it.
 */
const answerCatalogue = (
  total: number,
  entryAt: (position: number) => ReturnType<typeof entry> = (position) =>
    seriesEntry(`S${position}`)
) => {
  mockListSitemapEntries.mockImplementation(
    ({ limit, token }: { limit: number; token: string }) => {
      const start = token ? Number(token.slice(1)) : 0;
      const end = Math.min(start + limit, total);

      return {
        entries: Array.from({ length: end - start }, (_, index) =>
          entryAt(start + index)
        ),
        nextToken: end < total ? `o${end}` : "",
      };
    }
  );
  mockListSitemapFileStarts.mockImplementation(
    ({ entriesPerFile }: { entriesPerFile: number }) => ({
      tokens: Array.from(
        { length: Math.max(1, Math.ceil(total / entriesPerFile)) },
        (_, file) => (file === 0 ? "" : `o${file * entriesPerFile}`)
      ),
    })
  );
};

/** A server of the previous release, which has no `ListSitemapFileStarts`. */
const answerAsPreviousRelease = () =>
  mockListSitemapFileStarts.mockRejectedValue(
    new ConnectError("not implemented", Code.Unimplemented)
  );

/** Entries in each file of the sitemap at `ADDRESS`. */
const PER_FILE = sitemapEntriesPerFile(ADDRESS);

/** The `ListSitemapEntries` calls that read the file of `ADDRESS` at `start`. */
const pageReadsOfFile = (start: number) =>
  Array.from({ length: Math.ceil(PER_FILE / 1000) }, (_, page) => [
    {
      limit: Math.min(1000, PER_FILE - page * 1000),
      tenant: { tenantId: TENANT_ID },
      token: `o${start + page * 1000}`,
    },
  ]);

const countOf = (xml: string, needle: string): number =>
  xml.split(needle).length - 1;

const utf8Bytes = (value: string): number =>
  new TextEncoder().encode(value).byteLength;

beforeEach(() => {
  mockCacheLife.mockReset();
  mockCacheTag.mockReset();
  mockGetTenantPublicOrigin.mockReset();
  mockGetTenantSiteInfo.mockReset();
  mockListSitemapEntries.mockReset();
  mockListSitemapFileStarts.mockReset();
  mockGetTenantPublicOrigin.mockResolvedValue(ORIGIN);
  mockGetTenantSiteInfo.mockResolvedValue({
    defaultLocale: "en",
    supportedLocales: getLocales(),
  });
});

describe("toSitemapEntryItem", () => {
  it("names each kind at the path the storefront serves it on", () => {
    expect(
      [
        seriesEntry("SERIES000001"),
        entry({
          kind: SitemapEntryKind.EPISODE,
          publicId: "EPISODE00001",
          publishedLocales: ["en"],
          seriesPublicId: "SERIES000001",
        }),
        entry({ kind: SitemapEntryKind.LABEL, publicId: "LABEL0000001" }),
        entry({ kind: SitemapEntryKind.CREATOR, publicId: "CREATOR00001" }),
        entry({ kind: SitemapEntryKind.GENRE, publicId: "GENRE0000001" }),
        entry({
          kind: SitemapEntryKind.PAGE,
          publishedLocales: ["en"],
          slug: "/legal/terms",
        }),
      ].flatMap(toSitemapEntryItem)
    ).toStrictEqual([
      { href: "/series/SERIES000001", publishedLocales: getLocales() },
      {
        href: "/series/SERIES000001/episodes/EPISODE00001",
        publishedLocales: ["en"],
      },
      { href: "/labels/LABEL0000001" },
      { href: "/creators/CREATOR00001" },
      { href: "/genres/GENRE0000001" },
      { href: "/legal/terms", publishedLocales: ["en"] },
    ]);
  });

  it("carries the time an entry last changed where the API names one", () => {
    expect(
      toSitemapEntryItem(
        entry({
          kind: SitemapEntryKind.SERIES,
          lastModifiedAt: "2026-09-28T01:02:03Z",
          publicId: "SERIES000001",
          publishedLocales: ["en"],
        })
      )
    ).toStrictEqual([
      {
        href: "/series/SERIES000001",
        lastModifiedAt: "2026-09-28T01:02:03Z",
        publishedLocales: ["en"],
      },
    ]);
  });

  it("carries the locales an entry is translated into, without a code this build does not know", () => {
    expect(
      toSitemapEntryItem(
        entry({
          kind: SitemapEntryKind.SERIES,
          publicId: "SERIES000001",
          publishedLocales: ["ja", "xx", "en"],
        })
      )
    ).toStrictEqual([
      { href: "/series/SERIES000001", publishedLocales: ["ja", "en"] },
    ]);
  });

  it("drops a series, an episode, or a page with no translation the API names in a locale this build knows", () => {
    expect(
      [
        entry({ kind: SitemapEntryKind.SERIES, publicId: "SERIES000001" }),
        entry({
          kind: SitemapEntryKind.EPISODE,
          publicId: "EPISODE00001",
          publishedLocales: ["xx"],
          seriesPublicId: "SERIES000001",
        }),
        entry({ kind: SitemapEntryKind.PAGE, slug: "/legal/terms" }),
      ].flatMap(toSitemapEntryItem)
    ).toStrictEqual([]);
  });

  it("drops an entry its URL cannot be made for", () => {
    expect(
      [
        entry({ kind: SitemapEntryKind.EPISODE, publicId: "EPISODE00001" }),
        entry({ kind: SitemapEntryKind.LABEL }),
        entry({ kind: SitemapEntryKind.PAGE, slug: "/" }),
        entry({
          kind: SitemapEntryKind.UNSPECIFIED,
          publicId: "SERIES000001",
        }),
      ].flatMap(toSitemapEntryItem)
    ).toStrictEqual([]);
  });
});

describe("renderSitemapUrlset", () => {
  it("lists a page once in each locale, each naming every locale as an alternate", () => {
    const xml = renderSitemapUrlset(ADDRESS, [
      { href: "/series/SERIES000001", lastModifiedAt: "2026-09-28T01:02:03Z" },
    ]);

    expect(xml).toContain(
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'
    );
    expect(countOf(xml, "<url>")).toBe(LOCALE_COUNT);
    expect(xml).toContain(`<url><loc>${ORIGIN}/series/SERIES000001</loc>`);
    expect(xml).toContain(`<url><loc>${ORIGIN}/ja/series/SERIES000001</loc>`);
    expect(
      countOf(
        xml,
        `<xhtml:link rel="alternate" hreflang="ja" href="${ORIGIN}/ja/series/SERIES000001"/>`
      )
    ).toBe(LOCALE_COUNT);
    expect(
      countOf(
        xml,
        `<xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}/series/SERIES000001"/><lastmod>2026-09-28T01:02:03Z</lastmod></url>`
      )
    ).toBe(LOCALE_COUNT);
  });

  it("lists a page only in the locales the tenant offers", () => {
    const xml = renderSitemapUrlset(BILINGUAL_ADDRESS, [
      { href: "/series/SERIES000001" },
    ]);

    expect(countOf(xml, "<url>")).toBe(2);
    expect(xml).toContain(`<url><loc>${ORIGIN}/series/SERIES000001</loc>`);
    expect(xml).toContain(`<url><loc>${ORIGIN}/en/series/SERIES000001</loc>`);
    expect(countOf(xml, 'hreflang="ja"')).toBe(2);
    expect(countOf(xml, 'hreflang="en"')).toBe(2);
    expect(xml).not.toContain('hreflang="ko"');
    expect(xml).not.toContain(`${ORIGIN}/ko/`);
  });

  it("lists a page translated into some locales at those locales' URLs alone", () => {
    const xml = renderSitemapUrlset(ADDRESS, [
      { href: "/series/SERIES000001", publishedLocales: ["ja", "en"] },
    ]);

    expect(
      xml.split("\n").filter((line) => line.startsWith("<url>"))
    ).toStrictEqual([
      [
        `<url><loc>${ORIGIN}/ja/series/SERIES000001</loc>`,
        `<xhtml:link rel="alternate" hreflang="ja" href="${ORIGIN}/ja/series/SERIES000001"/>`,
        `<xhtml:link rel="alternate" hreflang="en" href="${ORIGIN}/series/SERIES000001"/>`,
        `<xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}/series/SERIES000001"/>`,
        "</url>",
      ].join(""),
      [
        `<url><loc>${ORIGIN}/series/SERIES000001</loc>`,
        `<xhtml:link rel="alternate" hreflang="ja" href="${ORIGIN}/ja/series/SERIES000001"/>`,
        `<xhtml:link rel="alternate" hreflang="en" href="${ORIGIN}/series/SERIES000001"/>`,
        `<xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}/series/SERIES000001"/>`,
        "</url>",
      ].join(""),
    ]);
  });

  it("names as x-default the URL a page names itself where the default locale has no translation", () => {
    const xml = renderSitemapUrlset(BILINGUAL_ADDRESS, [
      { href: "/series/SERIES000001", publishedLocales: ["en"] },
    ]);

    expect(xml).toContain(
      [
        `<url><loc>${ORIGIN}/en/series/SERIES000001</loc>`,
        `<xhtml:link rel="alternate" hreflang="en" href="${ORIGIN}/en/series/SERIES000001"/>`,
        `<xhtml:link rel="alternate" hreflang="x-default" href="${ORIGIN}/en/series/SERIES000001"/>`,
        "</url>",
      ].join("")
    );
    expect(countOf(xml, "<url>")).toBe(1);
  });

  it("lists nowhere a page translated into no locale the tenant offers", () => {
    const xml = renderSitemapUrlset(BILINGUAL_ADDRESS, [
      { href: "/series/SERIES000001", publishedLocales: ["ko"] },
      { href: "/labels/LABEL0000001" },
    ]);

    expect(xml).not.toContain("/series/SERIES000001");
    expect(countOf(xml, "<url>")).toBe(2);
    expect(xml).not.toContain("\n\n");
  });

  it("names the root in each locale", () => {
    const xml = renderSitemapUrlset(ADDRESS, [{ href: "/" }]);

    expect(xml).toContain(`<url><loc>${ORIGIN}/</loc>`);
    expect(xml).toContain(`<url><loc>${ORIGIN}/ja</loc>`);
  });

  it("escapes what a page slug may hold", () => {
    const xml = renderSitemapUrlset(ADDRESS, [{ href: "/q&a" }]);

    expect(xml).toContain(`<loc>${ORIGIN}/q&amp;a</loc>`);
  });
});

describe("renderSitemapIndex", () => {
  it("names each file at the tenant's origin", () => {
    expect(renderSitemapIndex(ORIGIN, 2)).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
        `<sitemap><loc>${ORIGIN}/sitemap/0.xml</loc></sitemap>`,
        `<sitemap><loc>${ORIGIN}/sitemap/1.xml</loc></sitemap>`,
        "</sitemapindex>",
        "",
      ].join("\n")
    );
  });
});

describe("sitemapEntriesPerFile", () => {
  it.each([
    ["every locale", ADDRESS],
    ["two locales", BILINGUAL_ADDRESS],
    [
      "one locale at a long host",
      {
        defaultLocale: "en",
        origin: `https://${"a".repeat(63)}.example.com`,
        supportedLocales: ["en"],
      },
    ],
  ] as const)(
    "fills the first file of a tenant offering %s to the nearest limit with the longest entries",
    (_, address) => {
      const perFile = sitemapEntriesPerFile(address);
      const longest = longestEntry(address.supportedLocales);
      const emptyBytes = utf8Bytes(renderSitemapUrlset(address, []));

      const entryBytes =
        utf8Bytes(renderSitemapUrlset(address, longest)) - emptyBytes;

      const entryUrls = countOf(renderSitemapUrlset(address, longest), "<url>");

      // The first file holds the catalogue's six index pages on top, each
      // counted here as if it were as long as the longest entry.
      const urls = (perFile + 6) * entryUrls;
      const bytes = emptyBytes + (perFile + 6) * entryBytes;

      expect(urls).toBeLessThanOrEqual(SITEMAP_URL_LIMIT);
      expect(bytes).toBeLessThanOrEqual(SITEMAP_BYTE_LIMIT);
      expect(
        urls + entryUrls > SITEMAP_URL_LIMIT ||
          bytes + entryBytes > SITEMAP_BYTE_LIMIT
      ).toBe(true);
    }
  );

  it("bounds an entry whose translations leave out the default locale", () => {
    const emptyBytes = utf8Bytes(renderSitemapUrlset(ADDRESS, []));

    const bytesOf = (locales: readonly string[]) =>
      utf8Bytes(renderSitemapUrlset(ADDRESS, longestEntry(locales))) -
      emptyBytes;

    expect(
      bytesOf(getLocales().filter((locale) => locale !== "en"))
    ).toBeLessThan(bytesOf(getLocales()));
  });
});

describe("getSitemapChunk", () => {
  it("reads the list from its token under the tags that publication drops", async () => {
    mockListSitemapEntries
      .mockResolvedValueOnce({
        entries: [seriesEntry("SERIES000001")],
        nextToken: "next",
      })
      .mockResolvedValueOnce({
        entries: [seriesEntry("SERIES000002")],
        nextToken: "",
      });

    await expect(
      getSitemapChunk(` ${TENANT_ID} `, ADDRESS, "start")
    ).resolves.toStrictEqual({
      ok: true,
      value: {
        entries: [
          { href: "/series/SERIES000001", publishedLocales: getLocales() },
          { href: "/series/SERIES000002", publishedLocales: getLocales() },
        ],
        nextToken: "",
      },
    });
    expect(mockListSitemapEntries.mock.calls).toStrictEqual([
      [{ limit: 1000, tenant: { tenantId: TENANT_ID }, token: "start" }],
      [{ limit: 1000, tenant: { tenantId: TENANT_ID }, token: "next" }],
    ]);
    expect(mockCacheTag.mock.calls.map(([tag]) => tag)).toStrictEqual([
      `tenant:${TENANT_ID}:series:list`,
      `tenant:${TENANT_ID}:series:detail`,
      `tenant:${TENANT_ID}:labels`,
      `tenant:${TENANT_ID}:creators`,
      `tenant:${TENANT_ID}:pages`,
    ]);
  });

  it("opens the first file with the catalogue's index pages", async () => {
    mockListSitemapEntries.mockResolvedValueOnce({
      entries: [seriesEntry("SERIES000001")],
      nextToken: "",
    });

    const chunk = await getSitemapChunk(TENANT_ID, ADDRESS, "");

    expect(
      chunk.ok && chunk.value.entries.map(({ href }) => href)
    ).toStrictEqual([
      "/",
      "/series",
      "/ranking",
      "/labels",
      "/creators",
      "/genres",
      "/series/SERIES000001",
    ]);
  });

  it("reads one file's entries and hands on the token the next file starts at", async () => {
    answerCatalogue(3 * PER_FILE);

    const chunk = await getSitemapChunk(TENANT_ID, ADDRESS, `o${PER_FILE}`);

    expect(chunk.ok && chunk.value.entries.length).toBe(PER_FILE);
    expect(chunk.ok && chunk.value.entries.at(0)?.href).toBe(
      `/series/S${PER_FILE}`
    );
    expect(chunk.ok && chunk.value.nextToken).toBe(`o${2 * PER_FILE}`);
    expect(mockListSitemapEntries.mock.calls).toStrictEqual(
      pageReadsOfFile(PER_FILE)
    );
  });

  it("ends a file where the list ends", async () => {
    answerCatalogue(PER_FILE + 10);

    const chunk = await getSitemapChunk(TENANT_ID, ADDRESS, `o${PER_FILE}`);

    expect(chunk.ok && chunk.value.entries.length).toBe(10);
    expect(chunk.ok && chunk.value.nextToken).toBe("");
  });

  it("counts a row that writes no URL toward its file", async () => {
    answerCatalogue(3 * PER_FILE, (position) =>
      untranslatedSeriesEntry(`S${position}`)
    );

    await expect(
      getSitemapChunk(TENANT_ID, ADDRESS, `o${PER_FILE}`)
    ).resolves.toStrictEqual({
      ok: true,
      value: { entries: [], nextToken: `o${2 * PER_FILE}` },
    });
  });

  it("reports an unavailable API as a failure and keeps it out of the cache", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {
      /* expected outage log from getSitemapChunk */
    });
    mockListSitemapEntries.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );

    await expect(
      getSitemapChunk(TENANT_ID, ADDRESS, "")
    ).resolves.toMatchObject({ ok: false });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("getSitemapFileTokens", () => {
  it("asks the API where each file starts, under the tags its files carry", async () => {
    answerCatalogue(2 * PER_FILE + 1);

    await expect(
      getSitemapFileTokens(` ${TENANT_ID} `, ADDRESS)
    ).resolves.toStrictEqual({
      ok: true,
      value: ["", `o${PER_FILE}`, `o${2 * PER_FILE}`],
    });
    expect(mockListSitemapFileStarts.mock.calls).toStrictEqual([
      [{ entriesPerFile: PER_FILE, tenant: { tenantId: TENANT_ID } }],
    ]);
    expect(mockListSitemapEntries).not.toHaveBeenCalled();
    expect(mockCacheTag.mock.calls.map(([tag]) => tag)).toStrictEqual([
      `tenant:${TENANT_ID}:series:list`,
      `tenant:${TENANT_ID}:series:detail`,
      `tenant:${TENANT_ID}:labels`,
      `tenant:${TENANT_ID}:creators`,
      `tenant:${TENANT_ID}:pages`,
    ]);
  });

  it("sizes the files by the locales the tenant offers", async () => {
    answerCatalogue(1);

    await getSitemapFileTokens(TENANT_ID, BILINGUAL_ADDRESS);

    expect(mockListSitemapFileStarts).toHaveBeenCalledWith({
      entriesPerFile: sitemapEntriesPerFile(BILINGUAL_ADDRESS),
      tenant: { tenantId: TENANT_ID },
    });
    expect(sitemapEntriesPerFile(BILINGUAL_ADDRESS)).toBeGreaterThan(PER_FILE);
  });

  it("refuses a sitemap of more files than its index lists", async () => {
    mockListSitemapFileStarts.mockResolvedValueOnce({
      tokens: Array.from({ length: 1001 }, (_, file) =>
        file === 0 ? "" : `o${file}`
      ),
    });

    await expect(
      getSitemapFileTokens(TENANT_ID, ADDRESS)
    ).resolves.toMatchObject({ ok: false });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("reports an unavailable API as a failure and keeps it out of the cache", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {
      /* expected outage log from getSitemapFileTokens */
    });
    mockListSitemapFileStarts.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );

    await expect(
      getSitemapFileTokens(TENANT_ID, ADDRESS)
    ).resolves.toMatchObject({ ok: false });
    expect(mockListSitemapEntries).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  describe("on a server of the previous release", () => {
    it("finds where each file starts by reading the files in turn", async () => {
      answerCatalogue(2 * PER_FILE + 1);
      answerAsPreviousRelease();

      await expect(
        getSitemapFileTokens(TENANT_ID, ADDRESS)
      ).resolves.toStrictEqual({
        ok: true,
        value: ["", `o${PER_FILE}`, `o${2 * PER_FILE}`],
      });
    });

    it("leaves out a file whose rows write no URL", async () => {
      answerCatalogue(3 * PER_FILE, (position) =>
        position < 2 * PER_FILE
          ? untranslatedSeriesEntry(`S${position}`)
          : seriesEntry(`S${position}`)
      );
      answerAsPreviousRelease();

      await expect(
        getSitemapFileTokens(TENANT_ID, ADDRESS)
      ).resolves.toStrictEqual({ ok: true, value: ["", `o${2 * PER_FILE}`] });
    });

    it("leaves out a file whose entries are translated into no locale the tenant offers", async () => {
      const perFile = sitemapEntriesPerFile(BILINGUAL_ADDRESS);

      answerCatalogue(3 * perFile, (position) =>
        entry({
          kind: SitemapEntryKind.SERIES,
          publicId: `S${position}`,
          publishedLocales: position < 2 * perFile ? ["ko"] : ["ja"],
        })
      );
      answerAsPreviousRelease();

      await expect(
        getSitemapFileTokens(TENANT_ID, BILINGUAL_ADDRESS)
      ).resolves.toStrictEqual({ ok: true, value: ["", `o${2 * perFile}`] });
    });
  });
});

describe("respondWithSitemap", () => {
  it("answers the whole sitemap as one file while it fits", async () => {
    answerCatalogue(1);

    const response = await respondWithSitemap({ tenant_id: TENANT_ID });
    const xml = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(
      "application/xml; charset=utf-8"
    );
    expect(xml).toContain("<urlset");
    expect(xml).toContain(`<loc>${ORIGIN}/</loc>`);
    expect(xml).toContain(`<loc>${ORIGIN}/series</loc>`);
    expect(xml).toContain(`<loc>${ORIGIN}/series/S0</loc>`);
    expect(xml).toContain(`<loc>${ORIGIN}/ja/series/S0</loc>`);
  });

  it("answers an index of files once the sitemap outgrows one, without reading their entries", async () => {
    answerCatalogue(2 * PER_FILE + 1);

    const response = await respondWithSitemap({ tenant_id: TENANT_ID });
    const xml = await response.text();

    expect(xml).toContain("<sitemapindex");
    expect(xml).toContain(`<loc>${ORIGIN}/sitemap/0.xml</loc>`);
    expect(xml).toContain(`<loc>${ORIGIN}/sitemap/2.xml</loc>`);
    expect(xml).not.toContain(`${ORIGIN}/sitemap/3.xml`);
    expect(mockListSitemapEntries).not.toHaveBeenCalled();
  });

  it("answers an index of files from a server of the previous release", async () => {
    answerCatalogue(2 * PER_FILE + 1);
    answerAsPreviousRelease();

    const response = await respondWithSitemap({ tenant_id: TENANT_ID });
    const xml = await response.text();

    expect(xml).toContain(`<loc>${ORIGIN}/sitemap/2.xml</loc>`);
    expect(xml).not.toContain(`${ORIGIN}/sitemap/3.xml`);
  });

  it("answers 503 while the API cannot be asked", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {
      /* expected outage log from getSitemapFileTokens */
    });
    mockListSitemapFileStarts.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const response = await respondWithSitemap({ tenant_id: TENANT_ID });

    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("30");
  });

  it("answers 503 while the tenant's address is unavailable", async () => {
    mockGetTenantPublicOrigin.mockResolvedValue(null);

    const response = await respondWithSitemap({ tenant_id: TENANT_ID });

    expect(response.status).toBe(503);
    expect(mockListSitemapFileStarts).not.toHaveBeenCalled();
    expect(mockListSitemapEntries).not.toHaveBeenCalled();
  });

  it("answers 503 while the entries of its one file cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {
      /* expected outage log from getSitemapChunk */
    });
    answerCatalogue(1);
    mockListSitemapEntries.mockRejectedValue(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const response = await respondWithSitemap({ tenant_id: TENANT_ID });

    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("30");
  });

  it("answers 404 for a segment proxy.ts would never rewrite onto", async () => {
    answerCatalogue(1);

    const response = await respondWithSitemap({ tenant_id: "favicon.ico" });

    expect(response.status).toBe(404);
    expect(mockGetTenantPublicOrigin).not.toHaveBeenCalled();
    expect(mockGetTenantSiteInfo).not.toHaveBeenCalled();
    expect(mockListSitemapFileStarts).not.toHaveBeenCalled();
    expect(mockListSitemapEntries).not.toHaveBeenCalled();
  });
});

describe("respondWithSitemapFile", () => {
  it("answers the first file of an indexed sitemap with the index pages", async () => {
    answerCatalogue(2 * PER_FILE + 1);

    const response = await respondWithSitemapFile({
      sitemap_id: "0.xml",
      tenant_id: TENANT_ID,
    });

    const xml = await response.text();

    expect(xml).toContain(`<loc>${ORIGIN}/</loc>`);
    expect(xml).toContain(`<loc>${ORIGIN}/series/S0</loc>`);
  });

  it("answers a later file of an indexed sitemap without the index pages", async () => {
    answerCatalogue(2 * PER_FILE + 1);

    const response = await respondWithSitemapFile({
      sitemap_id: "2.xml",
      tenant_id: TENANT_ID,
    });

    const xml = await response.text();

    expect(xml).not.toContain(`<loc>${ORIGIN}/</loc>`);
    expect(xml).toContain(`<loc>${ORIGIN}/series/S${2 * PER_FILE}</loc>`);
    expect(countOf(xml, "<url>")).toBe(LOCALE_COUNT);
  });

  it("reads only the rows of its own file", async () => {
    answerCatalogue(3 * PER_FILE);

    const response = await respondWithSitemapFile({
      sitemap_id: "1.xml",
      tenant_id: TENANT_ID,
    });

    const xml = await response.text();

    expect(mockListSitemapFileStarts).toHaveBeenCalledOnce();
    expect(mockListSitemapEntries.mock.calls).toStrictEqual(
      pageReadsOfFile(PER_FILE)
    );
    expect(countOf(xml, "<url>")).toBe(PER_FILE * LOCALE_COUNT);
  });

  it("answers a file from a server of the previous release", async () => {
    answerCatalogue(2 * PER_FILE + 1);
    answerAsPreviousRelease();

    const response = await respondWithSitemapFile({
      sitemap_id: "2.xml",
      tenant_id: TENANT_ID,
    });

    const xml = await response.text();

    expect(xml).toContain(`<loc>${ORIGIN}/series/S${2 * PER_FILE}</loc>`);
    expect(countOf(xml, "<url>")).toBe(LOCALE_COUNT);
  });

  it.each(["3.xml", "one.xml", "1"])(
    "answers 404 for the file %s the sitemap does not have",
    async (sitemapId) => {
      answerCatalogue(2 * PER_FILE + 1);

      const response = await respondWithSitemapFile({
        sitemap_id: sitemapId,
        tenant_id: TENANT_ID,
      });

      expect(response.status).toBe(404);
    }
  );

  it("answers 404 for a segment proxy.ts would never rewrite onto", async () => {
    answerCatalogue(1);

    const response = await respondWithSitemapFile({
      sitemap_id: "0.xml",
      tenant_id: "favicon.ico",
    });

    expect(response.status).toBe(404);
    expect(mockGetTenantPublicOrigin).not.toHaveBeenCalled();
    expect(mockGetTenantSiteInfo).not.toHaveBeenCalled();
    expect(mockListSitemapFileStarts).not.toHaveBeenCalled();
    expect(mockListSitemapEntries).not.toHaveBeenCalled();
  });

  it("answers 503 while the API cannot say where its files start", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {
      /* expected outage log from getSitemapFileTokens */
    });
    mockListSitemapFileStarts.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const response = await respondWithSitemapFile({
      sitemap_id: "0.xml",
      tenant_id: TENANT_ID,
    });

    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(mockListSitemapEntries).not.toHaveBeenCalled();
  });

  it("answers 503 while its own entries cannot be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {
      /* expected outage log from getSitemapChunk */
    });
    answerCatalogue(2 * PER_FILE + 1);
    mockListSitemapEntries.mockRejectedValue(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const response = await respondWithSitemapFile({
      sitemap_id: "1.xml",
      tenant_id: TENANT_ID,
    });

    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("30");
  });

  it("answers 503 while the tenant's address is unavailable", async () => {
    answerCatalogue(1);
    mockGetTenantPublicOrigin.mockResolvedValue(null);

    const response = await respondWithSitemapFile({
      sitemap_id: "0.xml",
      tenant_id: TENANT_ID,
    });

    expect(response.status).toBe(503);
    expect(mockListSitemapFileStarts).not.toHaveBeenCalled();
    expect(mockListSitemapEntries).not.toHaveBeenCalled();
  });
});
