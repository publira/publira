import { Code, rpcErrorCode } from "@publira/api-client/errors";
import { forEachPageWithToken } from "@publira/api-client/pagination";
import type { CursorWalkStop } from "@publira/api-client/pagination";
import { SitemapEntryKind } from "@publira/api-client/public/catalog";
import type { SitemapEntry } from "@publira/api-client/public/catalog";
import { isLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { cachedReadFailure } from "@publira/utils/cached-read";
import type { CachedReadResult } from "@publira/utils/cached-read";
import {
  parseRouteParams,
  routeParamString,
} from "@publira/utils/route-params";
import type { RouteParams } from "@publira/utils/route-params";
import { z } from "zod";

import { apiClient } from "./api-client";
import {
  applyCacheTag,
  tenantCreatorsTag,
  tenantLabelsTag,
  tenantPagesTag,
  tenantSeriesDetailTag,
  tenantSeriesListTag,
} from "./cache-tags";
import { localeAlternates, publishedLocaleAlternates } from "./locale-path";
import { publishedPageHrefFromSlug } from "./pages";
import { getTenantPublicOrigin, getTenantSiteInfo } from "./tenant";
import { isTenantIdFormat } from "./tenant-id-format";

/** One page of the storefront a sitemap lists, as a bare path. */
export interface SitemapEntryItem {
  href: string;
  /** RFC 3339; absent where the rows behind the page keep no such time. */
  lastModifiedAt?: string;
  /**
   * The locales a series, an episode, or a page has a translation in, in
   * registry order. Absent for any other page, which is shown in every offered
   * locale.
   */
  publishedLocales?: readonly Locale[];
}

/**
 * Where the tenant publishes, which every URL of its sitemap is written at, and
 * the locales it publishes each page in.
 */
export interface SitemapAddress {
  defaultLocale: Locale;
  origin: string;
  /** In registry order, and always holding `defaultLocale`. */
  supportedLocales: readonly Locale[];
}

/**
 * The catalogue's own index pages, listed at the head of the first file. They
 * change with every entry below them, so they carry no time of their own.
 */
const CATALOGUE_INDEX_PATHS = [
  "/",
  "/series",
  "/ranking",
  "/labels",
  "/creators",
  "/genres",
] as const;

/** The protocol's limits on one sitemap file. */
export const SITEMAP_URL_LIMIT = 50_000;
export const SITEMAP_BYTE_LIMIT = 50 * 1024 * 1024;

/** Entries per API call while a file is read: the most one page answers. */
export const SITEMAP_PAGE_SIZE = 1000;

/**
 * The longest entry there is: a page whose slug fills its 255-character column,
 * written in every offered locale. A slug is lowercase ASCII, hyphens, and
 * slashes, and a public ID Base58, so no path grows when it is escaped, and the
 * API writes every time in UTC to the second.
 */
const LONGEST_ENTRY: SitemapEntryItem = {
  href: `/${"a".repeat(254)}`,
  lastModifiedAt: "2026-01-01T00:00:00Z",
};

/** Far past any catalogue a tenant runs, and under the index's own limit. */
const MAX_SITEMAP_FILES = 1000;

/** The generated `SitemapEntry` fields {@link toSitemapEntryItem} reads. */
type RawSitemapEntry = Pick<
  SitemapEntry,
  | "kind"
  | "lastModifiedAt"
  | "publicId"
  | "publishedLocales"
  | "seriesPublicId"
  | "slug"
>;

const sitemapEntryHref = (entry: RawSitemapEntry): string | null => {
  const publicId = entry.publicId?.trim() ?? "";

  switch (entry.kind) {
    case SitemapEntryKind.SERIES: {
      return publicId ? `/series/${publicId}` : null;
    }

    case SitemapEntryKind.EPISODE: {
      const seriesPublicId = entry.seriesPublicId?.trim() ?? "";

      return publicId && seriesPublicId
        ? `/series/${seriesPublicId}/episodes/${publicId}`
        : null;
    }

    case SitemapEntryKind.LABEL: {
      return publicId ? `/labels/${publicId}` : null;
    }

    case SitemapEntryKind.CREATOR: {
      return publicId ? `/creators/${publicId}` : null;
    }

    case SitemapEntryKind.GENRE: {
      return publicId ? `/genres/${publicId}` : null;
    }

    case SitemapEntryKind.PAGE: {
      const href = publishedPageHrefFromSlug(entry.slug ?? "");

      return href === "/" ? null : href;
    }

    default: {
      return null;
    }
  }
};

/** The kinds whose page is written per locale, and so names its translations. */
const TRANSLATED_KINDS: ReadonlySet<SitemapEntryKind> = new Set([
  SitemapEntryKind.SERIES,
  SitemapEntryKind.EPISODE,
  SitemapEntryKind.PAGE,
]);

/**
 * The storefront path an entry names, and the locales it is translated into.
 * An entry missing the identifiers its URL is made of, or of a kind this build
 * does not know, is dropped rather than listed at a path that answers 404. So
 * is a series, an episode, or a page translated into no locale the tenant
 * offers: its page names no URL of its own to list.
 */
export const toSitemapEntryItem = (
  entry: RawSitemapEntry
): SitemapEntryItem[] => {
  const href = sitemapEntryHref(entry);

  if (!href) {
    return [];
  }

  const lastModifiedAt = entry.lastModifiedAt?.trim();

  const item: SitemapEntryItem = lastModifiedAt
    ? { href, lastModifiedAt }
    : { href };

  if (!TRANSLATED_KINDS.has(entry.kind)) {
    return [item];
  }

  const publishedLocales = [
    ...new Set((entry.publishedLocales ?? []).filter(isLocale)),
  ];

  return publishedLocales.length > 0 ? [{ ...item, publishedLocales }] : [];
};

const escapeXml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

const absoluteUrl = (origin: string, href: string): string =>
  escapeXml(`${origin}${encodeURI(href)}`);

/**
 * The locales `entry` is listed in: those it is translated into that the
 * tenant offers, or every offered locale where it is not written per locale.
 */
const entryLocales = (
  { supportedLocales }: SitemapAddress,
  { publishedLocales }: SitemapEntryItem
): readonly Locale[] => {
  if (!publishedLocales) {
    return supportedLocales;
  }

  const translated = new Set(publishedLocales);

  return supportedLocales.filter((locale) => translated.has(locale));
};

/**
 * One `<url>` for each locale {@link entryLocales} lists `entry` in, each naming
 * the alternates the page at that URL names itself: every listed locale's URL
 * and `x-default`.
 */
const renderEntryUrls = (
  address: SitemapAddress,
  entry: SitemapEntryItem
): string => {
  const { defaultLocale, origin, supportedLocales } = address;
  const { href, lastModifiedAt, publishedLocales } = entry;
  const locales = entryLocales(address, entry);

  const lastmod = lastModifiedAt
    ? `<lastmod>${escapeXml(lastModifiedAt)}</lastmod>`
    : "";

  // Its URLs name the same alternates but for `x-default`, which is either
  // shared or each URL's own, so the links are written once per `x-default`.
  const linkSets = new Map<string, string>();

  return locales
    .map((locale) => {
      const { canonical, languages } = publishedLocales
        ? publishedLocaleAlternates(
            defaultLocale,
            supportedLocales,
            href,
            locales,
            locale
          )
        : localeAlternates(locale, defaultLocale, supportedLocales, href);

      const linksKey = languages["x-default"];

      const links =
        linkSets.get(linksKey) ??
        Object.entries(languages)
          .map(
            ([hreflang, path]) =>
              `<xhtml:link rel="alternate" hreflang="${hreflang}" href="${absoluteUrl(origin, path)}"/>`
          )
          .join("");

      linkSets.set(linksKey, links);

      return `<url><loc>${absoluteUrl(origin, canonical)}</loc>${links}${lastmod}</url>`;
    })
    .join("\n");
};

/** A `<urlset>` of `entries`, each in the locales {@link entryLocales} lists. */
export const renderSitemapUrlset = (
  address: SitemapAddress,
  entries: readonly SitemapEntryItem[]
): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...entries.flatMap((entry) => {
      const urls = renderEntryUrls(address, entry);

      return urls ? [urls] : [];
    }),
    "</urlset>",
    "",
  ].join("\n");

/** One file's worth of entries, and where the next file starts. */
export interface SitemapChunk {
  entries: SitemapEntryItem[];
  /** Empty where this chunk ends the list. */
  nextToken: string;
}

const utf8Bytes = (value: string): number =>
  new TextEncoder().encode(value).byteLength;

/**
 * How many of the list's entries each file of the sitemap at `address` holds.
 * No entry writes more URLs than there are offered locales, or more bytes than
 * {@link LONGEST_ENTRY}, so a file of this many, with the first file's index
 * pages on top, stays within {@link SITEMAP_URL_LIMIT} and
 * {@link SITEMAP_BYTE_LIMIT} without being rendered to measure it. One count for
 * every file is what lets the API name where each file starts.
 */
export const sitemapEntriesPerFile = (address: SitemapAddress): number => {
  const urlsPerEntry = address.supportedLocales.length;

  // A page translated into every offered locale names its alternates as one
  // written per locale does; whichever renders longer bounds them both.
  const bytesPerEntry =
    Math.max(
      utf8Bytes(renderEntryUrls(address, LONGEST_ENTRY)),
      utf8Bytes(
        renderEntryUrls(address, {
          ...LONGEST_ENTRY,
          publishedLocales: address.supportedLocales,
        })
      )
    ) + "\n".length;

  const envelopeBytes = utf8Bytes(renderSitemapUrlset(address, []));

  return (
    Math.min(
      Math.floor(SITEMAP_URL_LIMIT / urlsPerEntry),
      Math.floor((SITEMAP_BYTE_LIMIT - envelopeBytes) / bytesPerEntry)
    ) - CATALOGUE_INDEX_PATHS.length
  );
};

/**
 * The entries of one sitemap file, starting at `token`: the next
 * {@link sitemapEntriesPerFile} entries of the list, read in pages of
 * {@link SITEMAP_PAGE_SIZE}. The first file opens with the catalogue's index
 * pages. A token names a position in the list rather than a row, so a file
 * keeps its place when the rows around its boundary change.
 *
 * It carries the tags every write that adds, removes, or renames a listed page
 * drops, the worker's publication of a scheduled episode included, so a newly
 * published page is listed without waiting for the entry to age out.
 *
 * `ok: false` when the read failed or met a token it had already read. A cache fill
 * must not throw, so an error the API answered with is reported rather than
 * rethrown, whatever its code.
 */
export const getSitemapChunk = async (
  tenantId: string,
  address: SitemapAddress,
  token: string
): Promise<CachedReadResult<SitemapChunk>> => {
  // Shared public content: remote so multi-instance hosts share entries.
  "use cache: remote";

  const normalizedTenantId = tenantId.trim();
  applyCacheTag(tenantSeriesListTag(normalizedTenantId));
  applyCacheTag(tenantSeriesDetailTag(normalizedTenantId));
  applyCacheTag(tenantLabelsTag(normalizedTenantId));
  applyCacheTag(tenantCreatorsTag(normalizedTenantId));
  applyCacheTag(tenantPagesTag(normalizedTenantId));

  const entriesPerFile = sitemapEntriesPerFile(address);

  const entries: SitemapEntryItem[] =
    token === "" ? CATALOGUE_INDEX_PATHS.map((href) => ({ href })) : [];

  let nextToken = "";
  let stop: CursorWalkStop;

  try {
    stop = await forEachPageWithToken(
      async (pageToken, limit) => {
        const response = await apiClient.catalog.listSitemapEntries({
          limit,
          tenant: { tenantId: normalizedTenantId },
          // The walk starts from "", which for this file is `token`.
          token: pageToken || token,
        });

        nextToken = response.nextToken ?? "";

        return { items: response.entries ?? [], nextToken };
      },
      (items) => {
        entries.push(...items.flatMap(toSitemapEntryItem));
      },
      {
        // The last page asks for what is left of the file, so the read ends
        // on the token the next file starts at.
        maxPages: Math.ceil(entriesPerFile / SITEMAP_PAGE_SIZE),
        maxRows: entriesPerFile,
        pageSize: SITEMAP_PAGE_SIZE,
      }
    );
  } catch (error) {
    console.warn("[web-storefront] listSitemapEntries failed", error);

    return cachedReadFailure("The sitemap is unavailable.");
  }

  // A full file stops with the rest of the list behind `nextToken`, which is
  // empty when the list happened to end there.
  if (stop === "repeated-token") {
    return cachedReadFailure("The sitemap is unavailable.");
  }

  return { ok: true, value: { entries, nextToken } };
};

/**
 * The start tokens of the files after `tokens`, read from a server of the
 * previous release, which cannot name them: each file is read for the token
 * that ends it, one after another. That server also lists rows that write no
 * URL, so a file can write none; it is not a file, as a `<urlset>` needs at
 * least one `<url>`, and the next one takes its place. `reads` counts the files
 * read so far, those dropped included.
 */
const walkSitemapFileTokens = async (
  tenantId: string,
  address: SitemapAddress,
  tokens: readonly string[],
  reads: number
): Promise<CachedReadResult<string[]>> => {
  if (reads >= MAX_SITEMAP_FILES) {
    return { message: "The sitemap has too many files.", ok: false };
  }

  const chunk = await getSitemapChunk(tenantId, address, tokens.at(-1) ?? "");

  if (!chunk.ok) {
    return chunk;
  }

  const { entries, nextToken } = chunk.value;

  const writesUrls = entries.some(
    (entry) => entryLocales(address, entry).length > 0
  );

  const kept = writesUrls ? tokens : tokens.slice(0, -1);

  return nextToken
    ? walkSitemapFileTokens(tenantId, address, [...kept, nextToken], reads + 1)
    : { ok: true, value: [...kept] };
};

/**
 * Where each of the tenant's sitemap files starts: `""` for the first, then
 * the token each later one starts at, as `ListSitemapFileStarts` names them
 * for files of {@link sitemapEntriesPerFile} entries. It is what the index
 * counts and what a file starts its own read from, so neither reads the
 * entries of any other file. Every entry the API lists writes a URL, so every
 * file it names does too.
 *
 * A server of the previous release answers that RPC `unimplemented`, and the
 * files are found by reading them in turn instead.
 *
 * `ok: false` when the API failed or named more files than the index lists. A
 * cache fill must not throw, so any other error the API answered with is
 * reported rather than rethrown.
 *
 * It carries the tags {@link getSitemapChunk} does, since those files decide it.
 */
export const getSitemapFileTokens = async (
  tenantId: string,
  address: SitemapAddress
): Promise<CachedReadResult<string[]>> => {
  // Shared public content: remote so multi-instance hosts share entries.
  "use cache: remote";

  const normalizedTenantId = tenantId.trim();
  applyCacheTag(tenantSeriesListTag(normalizedTenantId));
  applyCacheTag(tenantSeriesDetailTag(normalizedTenantId));
  applyCacheTag(tenantLabelsTag(normalizedTenantId));
  applyCacheTag(tenantCreatorsTag(normalizedTenantId));
  applyCacheTag(tenantPagesTag(normalizedTenantId));

  let tokens: CachedReadResult<string[]>;

  try {
    const response = await apiClient.catalog.listSitemapFileStarts({
      entriesPerFile: sitemapEntriesPerFile(address),
      tenant: { tenantId: normalizedTenantId },
    });

    tokens =
      response.tokens.length > MAX_SITEMAP_FILES
        ? { message: "The sitemap has too many files.", ok: false }
        : { ok: true, value: [...response.tokens] };
  } catch (error) {
    if (rpcErrorCode(error) !== Code.Unimplemented) {
      console.warn("[web-storefront] listSitemapFileStarts failed", error);

      return cachedReadFailure("The sitemap is unavailable.");
    }

    tokens = await walkSitemapFileTokens(normalizedTenantId, address, [""], 0);
  }

  return tokens.ok ? tokens : cachedReadFailure(tokens.message);
};

/** The path of sitemap file `index` behind a `<sitemapindex>`. */
export const sitemapFileHref = (index: number): string =>
  `/sitemap/${index}.xml`;

/** A `<sitemapindex>` naming `count` files. */
export const renderSitemapIndex = (origin: string, count: number): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...Array.from(
      { length: count },
      (_, index) =>
        `<sitemap><loc>${absoluteUrl(origin, sitemapFileHref(index))}</loc></sitemap>`
    ),
    "</sitemapindex>",
    "",
  ].join("\n");

const unavailable = (): Response =>
  new Response("Service Unavailable", {
    headers: { "Cache-Control": "no-store", "Retry-After": "30" },
    status: 503,
  });

const notFound = (): Response => new Response("Not Found", { status: 404 });

const xmlResponse = (body: string): Response =>
  new Response(body, {
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });

/**
 * The tenant `proxy.ts` rewrote the request onto. A value that is not a
 * tenant UUID means the request bypassed `proxy.ts`.
 */
const tenantRouteParamsSchema = z.object({
  tenant_id: routeParamString().refine(isTenantIdFormat),
});

/** Where the tenant publishes, or `null` where its read is unavailable. */
const tenantAddress = async (
  tenantId: string
): Promise<SitemapAddress | null> => {
  const [tenant, origin] = await Promise.all([
    getTenantSiteInfo(tenantId),
    getTenantPublicOrigin(tenantId),
  ]);

  return tenant && origin
    ? {
        origin,
        defaultLocale: tenant.defaultLocale,
        supportedLocales: tenant.supportedLocales,
      }
    : null;
};

/**
 * `/sitemap.xml`: the whole sitemap while it fits one file, and an index of
 * its files once it does not. An API that could not be asked is a 503, so a
 * crawler retries instead of recording that the site lists nothing.
 */
export const respondWithSitemap = async (
  params: RouteParams
): Promise<Response> => {
  const parsed = parseRouteParams(tenantRouteParamsSchema, params);

  if (!parsed) {
    return notFound();
  }

  const address = await tenantAddress(parsed.tenant_id);

  if (!address) {
    return unavailable();
  }

  const tokens = await getSitemapFileTokens(parsed.tenant_id, address);

  if (!tokens.ok) {
    return unavailable();
  }

  if (tokens.value.length > 1) {
    return xmlResponse(renderSitemapIndex(address.origin, tokens.value.length));
  }

  const chunk = await getSitemapChunk(parsed.tenant_id, address, "");

  return chunk.ok
    ? xmlResponse(renderSitemapUrlset(address, chunk.value.entries))
    : unavailable();
};

/** `0.xml`, `1.xml`, …: a file number no larger than {@link MAX_SITEMAP_FILES}. */
const SITEMAP_FILE_NAME = /^\d{1,4}\.xml$/u;

const sitemapFileRouteParamsSchema = tenantRouteParamsSchema.extend({
  sitemap_id: routeParamString().refine((value) =>
    SITEMAP_FILE_NAME.test(value)
  ),
});

/** `/sitemap/{n}.xml`: one file of a sitemap that `/sitemap.xml` indexes. */
export const respondWithSitemapFile = async (
  params: RouteParams
): Promise<Response> => {
  const parsed = parseRouteParams(sitemapFileRouteParamsSchema, params);

  if (!parsed) {
    return notFound();
  }

  const index = Number(parsed.sitemap_id.slice(0, -".xml".length));

  const address = await tenantAddress(parsed.tenant_id);

  if (!address) {
    return unavailable();
  }

  const tokens = await getSitemapFileTokens(parsed.tenant_id, address);

  if (!tokens.ok) {
    return unavailable();
  }

  const token = tokens.value[index];

  if (token === undefined) {
    return notFound();
  }

  const chunk = await getSitemapChunk(parsed.tenant_id, address, token);

  return chunk.ok
    ? xmlResponse(renderSitemapUrlset(address, chunk.value.entries))
    : unavailable();
};
