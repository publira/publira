import { Code, ConnectError } from "@publira/api-client/errors";
import {
  EpisodeAccess,
  EpisodeAccessSchema,
  EpisodeEntitlementSource,
  RankingPeriod,
  SeriesOrder,
} from "@publira/api-client/public/catalog";
import {
  ClientSurface,
  CommentMode,
  ReadingDirection,
  SeriesAgeRating,
  SeriesStatus,
  SurfaceAvailability,
} from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  creatorsCacheTag,
  findPublishedTagBySlug,
  getEpisodeDetail,
  getEpisodeViewer,
  getSeriesDetail,
  isPublicEpisodeBody,
  labelsCacheTag,
  listPublishedGenres,
  listPublishedLabels,
  listMyRecommendedSeries,
  listPublishedEpisodes,
  listPublishedSeries,
  listRankedSeries,
  listReaderRankedSeries,
  listRecommendedSeries,
  listRelatedSeries,
  readerAccessCacheTag,
  renewEpisodeImageUrls,
  searchPublishedLabels,
  seriesCacheTag,
  seriesDetailCacheTag,
  toEpisodeAccessState,
  toEpisodeEntitlementSource,
  toEpisodePurchaseSurface,
} from "./catalog";
import { seriesListCacheTag } from "./published-tag-table";
import type * as PublishedTagTableModule from "./published-tag-table";

const { mockCacheLife, mockCacheTag } = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

const {
  mockGetEpisodeDetail,
  mockGetSeriesDetail,
  mockListMyRecommendedSeries,
  mockListPublishedEpisodes,
  mockListPublishedGenres,
  mockListPublishedLabels,
  mockListPublishedSeries,
  mockListPublishedTags,
  mockListRankedSeries,
  mockListRecommendedSeries,
  mockListRelatedSeries,
  mockSearchPublishedLabels,
} = vi.hoisted(() => ({
  mockGetEpisodeDetail: vi.fn(),
  mockGetSeriesDetail: vi.fn(),
  mockListMyRecommendedSeries: vi.fn(),
  mockListPublishedEpisodes: vi.fn(),
  mockListPublishedGenres: vi.fn(),
  mockListPublishedLabels: vi.fn(),
  mockListPublishedSeries: vi.fn(),
  mockListPublishedTags: vi.fn(),
  mockListRankedSeries: vi.fn(),
  mockListRecommendedSeries: vi.fn(),
  mockListRelatedSeries: vi.fn(),
  mockSearchPublishedLabels: vi.fn(),
}));

vi.mock("./api-client", () => ({
  apiClient: {
    catalog: {
      getEpisodeDetail: mockGetEpisodeDetail,
      getSeriesDetail: mockGetSeriesDetail,
      listMyRecommendedSeries: mockListMyRecommendedSeries,
      listPublishedEpisodes: mockListPublishedEpisodes,
      listPublishedGenres: mockListPublishedGenres,
      listPublishedLabels: mockListPublishedLabels,
      listPublishedSeries: mockListPublishedSeries,
      listPublishedTags: mockListPublishedTags,
      listRankedSeries: mockListRankedSeries,
      listRecommendedSeries: mockListRecommendedSeries,
      listRelatedSeries: mockListRelatedSeries,
      searchPublishedLabels: mockSearchPublishedLabels,
    },
  },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

/**
 * Stands in for the `"use cache"` around the tag table, which these tests run
 * without: one entry per distinct argument list, the way Next.js keys one, and
 * no entry for a failed read, which the table drops.
 */
const { tagTableEntries } = vi.hoisted(() => ({
  tagTableEntries: new Map<string, Promise<unknown>>(),
}));

vi.mock("./published-tag-table", async (importOriginal) => {
  const original = await importOriginal<typeof PublishedTagTableModule>();

  return {
    ...original,
    readPublishedTagTable: (
      ...args: Parameters<typeof original.readPublishedTagTable>
    ) => {
      const key = JSON.stringify(args);
      const cached = tagTableEntries.get(key);

      if (cached) {
        return cached;
      }

      const entry = (async () => {
        const table = await original.readPublishedTagTable(...args);

        if (!table.ok) {
          tagTableEntries.delete(key);
        }

        return table;
      })();

      tagTableEntries.set(key, entry);

      return entry;
    },
  };
});

describe("toEpisodeAccessState", () => {
  it("maps the access the server names", () => {
    expect(toEpisodeAccessState(EpisodeAccess.FREE, 0)).toBe("free");
    expect(toEpisodeAccessState(EpisodeAccess.LOCKED, 500)).toBe("locked");
    expect(toEpisodeAccessState(EpisodeAccess.ENTITLED, 500)).toBe("entitled");
  });

  it("reads the age rule's refusal whatever the episode costs", () => {
    expect(toEpisodeAccessState(EpisodeAccess.AGE_RESTRICTED, 0)).toBe(
      "age_restricted"
    );
    expect(toEpisodeAccessState(EpisodeAccess.AGE_RESTRICTED, 500)).toBe(
      "age_restricted"
    );
  });

  it("falls back to the price when the access is unspecified", () => {
    expect(toEpisodeAccessState(EpisodeAccess.UNSPECIFIED, 0)).toBe("free");
    expect(toEpisodeAccessState(undefined, 500)).toBe("locked");
  });

  it("counts only a free body as public", () => {
    expect(isPublicEpisodeBody("free")).toBe(true);
    expect(isPublicEpisodeBody("locked")).toBe(false);
    expect(isPublicEpisodeBody("entitled")).toBe(false);
  });
});

describe("toEpisodePurchaseSurface", () => {
  it("names the surfaces the server resolved", () => {
    expect(toEpisodePurchaseSurface(SurfaceAvailability.ALL)).toBe("all");
    expect(toEpisodePurchaseSurface(SurfaceAvailability.WEB)).toBe("web");
    expect(toEpisodePurchaseSurface(SurfaceAvailability.APP)).toBe("app");
  });

  it("reads an unspecified value as sold on both surfaces", () => {
    expect(toEpisodePurchaseSurface(SurfaceAvailability.UNSPECIFIED)).toBe(
      "all"
    );
  });
});

describe("catalog.getSeriesDetail", () => {
  beforeEach(() => {
    mockGetSeriesDetail.mockReset();
  });

  it("maps the resolved comment mode returned for a series", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      commentMode: CommentMode.APPROVAL_REQUIRED,
      episodes: [],
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    await expect(
      getSeriesDetail("TENANT_001", "SERIES_001", "en")
    ).resolves.toMatchObject({
      ok: true,
      value: {
        episodes: [],
        series: {
          commentMode: "approval_required",
          publicId: "SERIES_001",
        },
      },
    });
  });

  it("lists the volumes on sale in the tenant's order, each with the episodes it holds, its cover, and its bookstore links", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [],
      series: { publicId: "SERIES_001", title: "Night Train" },
      volumes: [
        {
          episodeIds: ["EPISODE_ID_3"],
          id: "VOLUME_ID_2",
          orderIndex: 2,
          price: 400,
          publicId: "VOLUME_002",
          title: "Volume 2",
        },
        {
          bookstoreLinks: [
            { label: "Bookstore A", url: "https://books.example.com/volume-1" },
            { label: "Bookstore B", url: "https://shop.example.net/v1" },
          ],
          coverImageVariants: [
            {
              contentType: "image/webp",
              fileSizeBytes: 1200n,
              height: 400,
              label: "portrait-300",
              url: "/images/volume.webp",
              variantType: "portrait",
              width: 300,
            },
          ],
          episodeIds: ["EPISODE_ID_1", "EPISODE_ID_2"],
          id: "VOLUME_ID_1",
          orderIndex: 1,
          price: 500,
          publicId: "VOLUME_001",
          title: "Volume 1",
        },
      ],
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_001", "en");

    expect(result.ok && result.value?.volumes).toEqual([
      {
        bookstoreLinks: [
          { label: "Bookstore A", url: "https://books.example.com/volume-1" },
          { label: "Bookstore B", url: "https://shop.example.net/v1" },
        ],
        coverImageVariants: [
          {
            contentType: "image/webp",
            fileSizeBytes: 1200n,
            height: 400,
            label: "portrait-300",
            url: "/images/volume.webp",
            variantType: "portrait",
            width: 300,
          },
        ],
        episodeIds: ["EPISODE_ID_1", "EPISODE_ID_2"],
        id: "VOLUME_ID_1",
        orderIndex: 1,
        price: 500,
        publicId: "VOLUME_001",
        title: "Volume 1",
      },
      {
        bookstoreLinks: [],
        coverImageVariants: undefined,
        episodeIds: ["EPISODE_ID_3"],
        id: "VOLUME_ID_2",
        orderIndex: 2,
        price: 400,
        publicId: "VOLUME_002",
        title: "Volume 2",
      },
    ]);
  });

  it("asks for the reader's locale and names the one each title was served in", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [
        { locale: "en", orderIndex: 1, publicId: "EP_001", title: "Arrival" },
        { locale: "ja", orderIndex: 2, publicId: "EP_002", title: "Untitled" },
      ],
      publishedLocales: ["en", "ko"],
      series: { locale: "en", publicId: "SERIES_001", title: "Night Train" },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_001", "ko");

    expect(mockGetSeriesDetail).toHaveBeenCalledWith({
      locale: "ko",
      publicId: "SERIES_001",
      surface: ClientSurface.WEB,
      tenant: { tenantId: "TENANT_001" },
    });
    expect(result.ok && result.value?.series).toMatchObject({
      locale: "en",
      publishedLocales: ["en", "ko"],
      title: "Night Train",
    });
    expect(
      result.ok && result.value?.episodes.map((episode) => episode.locale)
    ).toEqual(["en", "ja"]);
  });

  it("counts the served locale among the published ones when the tenant no longer offers it", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [],
      publishedLocales: ["en"],
      series: { locale: "ko", publicId: "SERIES_001", title: "Night Train" },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_001", "ja");

    expect(result.ok && result.value?.series).toMatchObject({
      locale: "ko",
      publishedLocales: ["en", "ko"],
    });
  });

  it("reads a series that names no locale as written in the reader's", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [{ orderIndex: 1, publicId: "EP_001", title: "Arrival" }],
      series: { publicId: "SERIES_001", title: "Night Train" },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_001", "en");

    expect(result.ok && result.value?.series).toMatchObject({
      locale: "en",
      publishedLocales: ["en"],
    });
    expect(result.ok && result.value?.episodes[0]?.locale).toBe("en");
  });

  it("carries the series' wait-for-free rule and the episodes it keeps a ticket off", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [],
      series: { publicId: "SERIES_001", title: "Series Title" },
      waitFree: {
        accessHours: 72,
        excludedEpisodeIds: ["EP_ID_003"],
        excludedLatestCount: 1,
        rechargeHours: 23,
      },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_001", "en");

    expect(result.ok && result.value?.series.waitFree).toEqual({
      accessHours: 72,
      excludedEpisodeIds: ["EP_ID_003"],
      excludedLatestCount: 1,
      rechargeHours: 23,
    });
  });

  it("leaves the rule out of a series that does not offer it", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [],
      series: { publicId: "SERIES_001", title: "Series Title" },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_001", "en");

    expect(result.ok && result.value?.series.waitFree).toBeUndefined();
  });

  it("carries where each listed episode may be bought", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [
        {
          orderIndex: 1,
          price: 300,
          publicId: "EP_001",
          purchaseAvailability: SurfaceAvailability.APP,
        },
        {
          orderIndex: 2,
          price: 300,
          publicId: "EP_002",
          purchaseAvailability: SurfaceAvailability.ALL,
        },
      ],
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_001", "en");

    expect(
      result.ok && result.value?.episodes.map((e) => e.purchaseSurface)
    ).toEqual(["app", "all"]);
  });

  it("carries the end of the free reading period open on a listed episode", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [
        {
          freeUntil: "2026-10-11T14:59:00Z",
          orderIndex: 1,
          price: 300,
          publicId: "EP_001",
        },
        { freeUntil: "", orderIndex: 2, price: 300, publicId: "EP_002" },
      ],
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_001", "en");

    expect(
      result.ok &&
        result.value?.episodes.map(({ freeUntil, price }) => ({
          freeUntil,
          price,
        }))
    ).toEqual([
      { freeUntil: "2026-10-11T14:59:00Z", price: 300 },
      { freeUntil: undefined, price: 300 },
    ]);
  });

  it("carries the campaign price open on a listed episode, and none where no campaign is open", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [
        {
          campaignEndsAt: "2026-10-11T14:59:00Z",
          campaignPrice: 200,
          orderIndex: 1,
          price: 300,
          publicId: "EP_001",
        },
        {
          campaignEndsAt: "",
          campaignPrice: 0,
          orderIndex: 2,
          price: 300,
          publicId: "EP_002",
        },
      ],
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_001", "en");

    expect(
      result.ok &&
        result.value?.episodes.map(({ campaign, price }) => ({
          campaign,
          price,
        }))
    ).toEqual([
      { campaign: { endsAt: "2026-10-11T14:59:00Z", price: 200 }, price: 300 },
      { campaign: undefined, price: 300 },
    ]);
  });

  it("carries each listed episode's own eye-catch, and none for an episode without one", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [
        {
          eyeCatchImageVariants: [
            {
              contentType: "image/webp",
              fileSizeBytes: 4096n,
              height: 360,
              label: "landscape 640",
              url: "/images/episode-eye-catches/00000000-0000-4000-8000-000000000001/landscape/640",
              variantType: "landscape",
              width: 640,
            },
          ],
          orderIndex: 1,
          publicId: "EP_001",
        },
        { eyeCatchImageVariants: [], orderIndex: 2, publicId: "EP_002" },
      ],
      series: { publicId: "SERIES_001", title: "Series Title" },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_001", "en");

    expect(
      result.ok &&
        result.value?.episodes.map((episode) => episode.eyeCatchImageVariants)
    ).toEqual([
      [
        {
          contentType: "image/webp",
          fileSizeBytes: 4096n,
          height: 360,
          label: "landscape 640",
          url: "/images/episode-eye-catches/00000000-0000-4000-8000-000000000001/landscape/640",
          variantType: "landscape",
          width: 640,
        },
      ],
      undefined,
    ]);
  });
});

describe("catalog.getEpisodeDetail", () => {
  beforeEach(() => {
    mockGetEpisodeDetail.mockReset();
  });

  it("maps the episode and its page images, in reading order", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.LOCKED,
      episode: {
        orderIndex: 2,
        price: 300,
        publicId: "EP_001",
        publishedAt: "2026-03-26T00:00:00Z",
        ratingCount: 12n,
        readingPeriodHours: 72,
        scheduledAt: "",
        status: "published",
        title: "Episode 2",
      },
      images: [
        {
          contentType: "image/png",
          displayOrder: 2,
          fileSizeBytes: 2048n,
          height: 1800,
          id: "img_2",
          imageUrl: "https://cdn.example/img2.png",
          width: 1200,
        },
        {
          contentType: "image/png",
          displayOrder: 1,
          fileSizeBytes: 1024n,
          height: 1800,
          id: "img_1",
          imageUrl: "https://cdn.example/img1.png",
          width: 1200,
        },
      ],
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_001",
      "en"
    );

    expect(mockGetEpisodeDetail).toHaveBeenCalledWith({
      locale: "en",
      publicId: "EP_001",
      surface: ClientSurface.WEB,
      tenant: { tenantId: "TENANT_001" },
    });
    const detail = result.ok ? result.value : null;
    expect(detail?.series).toEqual({
      locale: "en",
      publicId: "SERIES_001",
      title: "Series Title",
    });
    expect(detail?.series?.ageRating).toBeUndefined();
    expect(detail?.episode.title).toBe("Episode 2");
    expect(detail?.episode.ratingCount).toBe(12n);
    expect(detail?.episode.readingDirection).toBe("rtl");
    expect(detail?.episode.spreadStartIndex).toBe(1);
    expect(detail?.episode.purchaseSurface).toBe("all");
    expect(detail?.access).toBe("locked");
    expect(detail?.images.map((image) => image.id)).toEqual(["img_1", "img_2"]);
    expect(detail?.images[0]?.fileSizeBytes).toBe(1024n);
  });

  it("names the locale the episode and its series were each served in", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.FREE,
      episode: { locale: "ja", publicId: "EP_001", title: "Arrival" },
      publishedLocales: ["ja"],
      series: { locale: "en", publicId: "SERIES_001", title: "Night Train" },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_001",
      "en"
    );

    const detail = result.ok ? result.value : null;
    expect(detail?.episode.locale).toBe("ja");
    expect(detail?.publishedLocales).toEqual(["ja"]);
    expect(detail?.series.locale).toBe("en");
  });

  it("carries the episode's own eye-catch apart from its series'", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.FREE,
      episode: {
        eyeCatchImageVariants: [
          {
            contentType: "image/webp",
            fileSizeBytes: 8192n,
            height: 630,
            label: "og 1200",
            url: "/images/episode-eye-catches/00000000-0000-4000-8000-000000000001/og/1200",
            variantType: "og",
            width: 1200,
          },
        ],
        publicId: "EP_001",
      },
      series: { publicId: "SERIES_001", title: "Series Title" },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_001",
      "en"
    );

    const detail = result.ok ? result.value : null;
    expect(detail?.episode.eyeCatchImageVariants).toEqual([
      {
        contentType: "image/webp",
        fileSizeBytes: 8192n,
        height: 630,
        label: "og 1200",
        url: "/images/episode-eye-catches/00000000-0000-4000-8000-000000000001/og/1200",
        variantType: "og",
        width: 1200,
      },
    ]);
    expect(detail?.series.eyeCatchImageVariants).toBeUndefined();
  });

  it("carries the end of the free reading period open on the episode", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.FREE,
      episode: {
        freeUntil: "2026-10-11T14:59:00Z",
        price: 300,
        publicId: "EP_001",
      },
      series: { publicId: "SERIES_001", title: "Series Title" },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_001",
      "en"
    );

    const detail = result.ok ? result.value : null;
    expect(detail?.access).toBe("free");
    expect(detail?.episode.price).toBe(300);
    expect(detail?.episode.freeUntil).toBe("2026-10-11T14:59:00Z");
  });

  it("carries the campaign price open on the episode and on the episodes it links to", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.LOCKED,
      episode: {
        campaignEndsAt: "2026-10-11T14:59:00Z",
        campaignPrice: 200,
        price: 300,
        publicId: "EP_002",
      },
      nextEpisode: { campaignEndsAt: "", campaignPrice: 0, publicId: "EP_003" },
      previousEpisode: {
        campaignEndsAt: "2026-10-12T14:59:00Z",
        campaignPrice: 100,
        publicId: "EP_001",
      },
      series: { publicId: "SERIES_001", title: "Series Title" },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_002",
      "en"
    );

    const detail = result.ok ? result.value : null;
    expect(detail?.episode.price).toBe(300);
    expect(detail?.episode.campaign).toEqual({
      endsAt: "2026-10-11T14:59:00Z",
      price: 200,
    });
    expect(detail?.previousEpisode?.campaign).toEqual({
      endsAt: "2026-10-12T14:59:00Z",
      price: 100,
    });
    expect(detail?.nextEpisode?.campaign).toBeUndefined();
  });

  it("carries an episode sold in the app alone", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.LOCKED,
      episode: {
        orderIndex: 1,
        price: 300,
        publicId: "EP_001",
        purchaseAvailability: SurfaceAvailability.APP,
        title: "Episode 1",
      },
      images: [],
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_001",
      "en"
    );

    expect(result.ok && result.value?.episode.purchaseSurface).toBe("app");
  });

  it("carries the series rating so the episode page can interpose a confirmation", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.FREE,
      episode: {
        orderIndex: 1,
        price: 0,
        publicId: "EP_001",
        publishedAt: "2026-03-26T00:00:00Z",
        readingPeriodHours: 0,
        scheduledAt: "",
        status: "published",
        title: "Episode 1",
      },
      images: [],
      series: {
        ageRating: SeriesAgeRating.R15,
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_001",
      "en"
    );

    expect(result.ok && result.value?.series.ageRating).toBe("r15");
  });

  it("hands the viewer the episode's resolved reading direction and spread start", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.FREE,
      episode: {
        orderIndex: 1,
        price: 0,
        publicId: "EP_001",
        publishedAt: "2026-03-26T00:00:00Z",
        readingDirection: ReadingDirection.LEFT_TO_RIGHT,
        readingPeriodHours: 0,
        scheduledAt: "",
        spreadStartIndex: 0,
        status: "published",
        title: "Episode 1",
      },
      images: [],
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_001",
      "en"
    );

    expect(result.ok && result.value?.episode.readingDirection).toBe("ltr");
    expect(result.ok && result.value?.episode.spreadStartIndex).toBe(0);
  });

  it("carries the episode's own credits in the order the API sent them", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.FREE,
      episode: {
        creators: [
          {
            name: "Jane Doe",
            publicId: "CREATOR_1",
            role: { name: "Story", publicId: "ROLE_1" },
          },
          {
            name: "John Roe",
            publicId: "CREATOR_2",
            role: { name: "Art", publicId: "ROLE_2" },
          },
          { name: "Mary Poe", publicId: "CREATOR_3" },
        ],
        orderIndex: 12,
        price: 0,
        publicId: "EP_012",
        publishedAt: "2026-03-26T00:00:00Z",
        readingPeriodHours: 0,
        scheduledAt: "",
        status: "published",
        title: "Episode 12",
      },
      images: [],
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_012",
      "en"
    );

    expect(result.ok && result.value?.episode.credits).toEqual([
      { name: "Jane Doe", publicId: "CREATOR_1", roleName: "Story" },
      { name: "John Roe", publicId: "CREATOR_2", roleName: "Art" },
      // A credit written before the tenant curated roles states none, and it
      // is still a credit.
      { name: "Mary Poe", publicId: "CREATOR_3", roleName: "" },
    ]);
  });

  it("leaves an episode nobody is credited on with no credits", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.FREE,
      episode: {
        orderIndex: 1,
        price: 0,
        publicId: "EP_001",
        publishedAt: "2026-03-26T00:00:00Z",
        readingPeriodHours: 0,
        scheduledAt: "",
        status: "published",
        title: "Episode 1",
      },
      images: [],
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_001",
      "en"
    );

    expect(result.ok && result.value?.episode.credits).toEqual([]);
  });

  it("carries the episodes either side of this one", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.FREE,
      episode: {
        orderIndex: 2,
        price: 0,
        publicId: "EP_002",
        publishedAt: "2026-03-26T00:00:00Z",
        readingPeriodHours: 0,
        scheduledAt: "",
        status: "published",
        title: "Episode 2",
      },
      images: [],
      // Priced, and free until the window on it closes: the link says free
      // and still knows what it costs afterwards.
      nextEpisode: {
        isFree: true,
        orderIndex: 3,
        price: 500,
        publicId: "EP_003",
        purchaseAvailability: SurfaceAvailability.APP,
        title: "Episode 3",
      },
      // Unspecified, which reads as both surfaces.
      previousEpisode: {
        isFree: true,
        orderIndex: 1,
        price: 0,
        publicId: "EP_001",
        title: "Episode 1",
      },
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_002",
      "en"
    );

    const detail = result.ok ? result.value : null;
    expect(detail?.previousEpisode).toEqual({
      isFree: true,
      orderIndex: 1,
      price: 0,
      publicId: "EP_001",
      purchaseSurface: "all",
      title: "Episode 1",
    });
    expect(detail?.nextEpisode).toEqual({
      isFree: true,
      orderIndex: 3,
      price: 500,
      publicId: "EP_003",
      purchaseSurface: "app",
      title: "Episode 3",
    });
  });

  it("leaves the ends of a series with no neighbour", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.FREE,
      episode: {
        orderIndex: 1,
        price: 0,
        publicId: "EP_001",
        publishedAt: "2026-03-26T00:00:00Z",
        readingPeriodHours: 0,
        scheduledAt: "",
        status: "published",
        title: "Episode 1",
      },
      images: [],
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_001",
      "en"
    );

    const detail = result.ok ? result.value : null;
    expect(detail?.previousEpisode).toBeUndefined();
    expect(detail?.nextEpisode).toBeUndefined();
    expect(detail?.nextFreeEpisode).toBeUndefined();
  });

  it("carries the blurred preview and the next free episode of a locked body", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.LOCKED,
      episode: {
        orderIndex: 2,
        price: 300,
        publicId: "EP_002",
        title: "Episode 2",
      },
      images: [],
      nextFreeEpisode: {
        isFree: true,
        orderIndex: 4,
        price: 0,
        publicId: "EP_004",
        title: "Episode 4",
      },
      previewImages: [
        {
          contentType: "image/webp",
          displayOrder: 2,
          height: 320,
          id: "img_2",
          imageUrl: "/images/episodes/img_2/preview",
          width: 226,
        },
        {
          contentType: "image/webp",
          displayOrder: 1,
          height: 320,
          id: "img_1",
          imageUrl: "/images/episodes/img_1/preview",
          width: 226,
        },
      ],
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_002",
      "en"
    );

    const detail = result.ok ? result.value : null;
    expect(detail?.images).toEqual([]);
    expect(detail?.previewImages.map((image) => image.imageUrl)).toEqual([
      "/images/episodes/img_1/preview",
      "/images/episodes/img_2/preview",
    ]);
    expect(detail?.nextFreeEpisode).toEqual({
      isFree: true,
      orderIndex: 4,
      price: 0,
      publicId: "EP_004",
      purchaseSurface: "all",
      title: "Episode 4",
    });
  });

  it("carries the preview pages of a locked body in reading order", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.LOCKED,
      episode: { price: 300, publicId: "EP_002", title: "Episode 2" },
      images: [],
      previewPages: [
        {
          contentType: "image/jpeg",
          displayOrder: 2,
          fileSizeBytes: 2048n,
          height: 1500,
          id: "img_2",
          imageUrl: "/images/episodes/img_2?token=free",
          width: 1050,
        },
        {
          contentType: "image/jpeg",
          displayOrder: 1,
          fileSizeBytes: 1024n,
          height: 1500,
          id: "img_1",
          imageUrl: "/images/episodes/img_1?token=free",
          width: 1050,
        },
      ],
      series: { publicId: "SERIES_001", title: "Series Title" },
    });

    const result = await getEpisodeDetail(
      "TENANT_001",
      "SERIES_001",
      "EP_002",
      "en"
    );

    const detail = result.ok ? result.value : null;
    expect(detail?.images).toEqual([]);
    expect(detail?.previewPages).toEqual([
      {
        contentType: "image/jpeg",
        displayOrder: 1,
        fileSizeBytes: 1024n,
        height: 1500,
        id: "img_1",
        imageUrl: "/images/episodes/img_1?token=free",
        width: 1050,
      },
      {
        contentType: "image/jpeg",
        displayOrder: 2,
        fileSizeBytes: 2048n,
        height: 1500,
        id: "img_2",
        imageUrl: "/images/episodes/img_2?token=free",
        width: 1050,
      },
    ]);
  });

  it("answers null when the response carries no episode", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      episode: undefined,
      images: [],
      series: {
        publicId: "SERIES_001",
        title: "Series Title",
      },
    });

    await expect(
      getEpisodeDetail("TENANT_001", "SERIES_001", "EP_001", "en")
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("answers null for an episode of another series than the URL names", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      episode: {
        orderIndex: 1,
        price: 0,
        publicId: "EP_001",
        publishedAt: "2026-03-26T00:00:00Z",
        readingPeriodHours: 0,
        scheduledAt: "",
        status: "published",
        title: "Episode 1",
      },
      images: [],
      series: {
        publicId: "SERIES_OTHER",
        title: "Another Series",
      },
    });

    await expect(
      getEpisodeDetail("TENANT_001", "SERIES_001", "EP_001", "en")
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("answers null for an episode the API does not find", async () => {
    mockGetEpisodeDetail.mockRejectedValueOnce(
      new ConnectError("episode not found", Code.NotFound)
    );

    await expect(
      getEpisodeDetail("TENANT_001", "SERIES_001", "EP_001", "en")
    ).resolves.toEqual({ ok: true, value: null });
  });

  // Another tenant's episode comes back as permission_denied, not not_found.
  it("answers null for an episode the API refuses to serve", async () => {
    mockGetEpisodeDetail.mockRejectedValueOnce(
      new ConnectError("episode is not published", Code.PermissionDenied)
    );

    await expect(
      getEpisodeDetail("TENANT_001", "SERIES_001", "EP_001", "en")
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("trims the ids before it asks the API and checks the episode's series", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.FREE,
      episode: {
        orderIndex: 1,
        price: 0,
        publicId: "EP_001",
        publishedAt: "2026-03-26T00:00:00Z",
        readingPeriodHours: 0,
        scheduledAt: "",
        status: "published",
        title: "Episode 1",
      },
      images: [],
      series: { publicId: "SERIES_001", title: "Series Title" },
    });

    const result = await getEpisodeDetail(
      " TENANT_001 ",
      " SERIES_001 ",
      " EP_001 ",
      "en"
    );

    expect(mockGetEpisodeDetail).toHaveBeenCalledWith({
      locale: "en",
      publicId: "EP_001",
      surface: ClientSurface.WEB,
      tenant: { tenantId: "TENANT_001" },
    });
    expect(result.ok && result.value?.episode.title).toBe("Episode 1");
  });

  it("answers a failed read as a value instead of throwing", async () => {
    mockGetEpisodeDetail.mockRejectedValueOnce(
      new ConnectError("connect ECONNREFUSED", Code.Unavailable)
    );

    await expect(
      getEpisodeDetail("TENANT_001", "SERIES_001", "EP_001", "en")
    ).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });
});

describe("toEpisodeEntitlementSource", () => {
  it("names the grant that opens an entitled body", () => {
    expect(toEpisodeEntitlementSource(EpisodeEntitlementSource.PURCHASE)).toBe(
      "purchase"
    );
    expect(
      toEpisodeEntitlementSource(EpisodeEntitlementSource.ACCESS_TICKET)
    ).toBe("access_ticket");
    expect(toEpisodeEntitlementSource(EpisodeEntitlementSource.CREATOR)).toBe(
      "creator"
    );
    expect(toEpisodeEntitlementSource(EpisodeEntitlementSource.STAFF)).toBe(
      "staff"
    );
  });

  it("reports no grant when the API names none", () => {
    expect(
      toEpisodeEntitlementSource(EpisodeEntitlementSource.UNSPECIFIED)
    ).toBeUndefined();
    expect(toEpisodeEntitlementSource(99)).toBeUndefined();
  });
});

describe("catalog.getEpisodeViewer", () => {
  beforeEach(() => {
    mockGetEpisodeDetail.mockReset();
  });

  it("answers a guest as locked without asking the API", async () => {
    await expect(
      getEpisodeViewer("TENANT_001", "SERIES_001", "EP_010", "", "en")
    ).resolves.toEqual({
      ok: true,
      value: {
        access: "locked",
        entitlementEndsAt: "",
        images: [],
        previewPages: [],
      },
    });
    expect(mockGetEpisodeDetail).not.toHaveBeenCalled();
  });

  it("carries the tags of its series and the one the wait-for-free Action drops", async () => {
    mockCacheTag.mockReset();

    await getEpisodeViewer("TENANT_001", "SERIES_001", "EP_010", "", "en");

    expect(mockCacheTag.mock.calls).toEqual([
      [seriesDetailCacheTag("TENANT_001")],
      [seriesCacheTag("TENANT_001", "SERIES_001")],
      [readerAccessCacheTag("TENANT_001")],
    ]);
  });

  it("carries the page images a valid access ticket opens for the reader's session", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.ENTITLED,
      entitlementEndsAt: "2026-04-01T00:00:00Z",
      entitlementSource: EpisodeEntitlementSource.ACCESS_TICKET,
      episode: {
        orderIndex: 10,
        price: 500,
        publicId: "EP_010",
        publishedAt: "2026-03-26T00:00:00Z",
        readingPeriodHours: 72,
        scheduledAt: "",
        status: "published",
        title: "Episode 10",
      },
      images: [
        {
          contentType: "image/png",
          displayOrder: 1,
          fileSizeBytes: 1024n,
          height: 1800,
          id: "img_1",
          imageUrl: "https://cdn.example/img1.png",
          width: 1200,
        },
      ],
      series: { publicId: "SERIES_001", title: "Series Title" },
    });

    const result = await getEpisodeViewer(
      "TENANT_001",
      "SERIES_001",
      "EP_010",
      "session-token",
      "en"
    );

    expect(mockGetEpisodeDetail).toHaveBeenCalledWith(
      {
        locale: "en",
        publicId: "EP_010",
        surface: ClientSurface.WEB,
        tenant: { tenantId: "TENANT_001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      ok: true,
      value: {
        access: "entitled",
        entitlementEndsAt: "2026-04-01T00:00:00Z",
        entitlementSource: "access_ticket",
        images: [
          {
            contentType: "image/png",
            displayOrder: 1,
            fileSizeBytes: 1024n,
            height: 1800,
            id: "img_1",
            imageUrl: "https://cdn.example/img1.png",
            width: 1200,
          },
        ],
        previewPages: [],
      },
    });
  });

  it("carries the preview pages of a body that stays locked to the reader", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.LOCKED,
      episode: { price: 500, publicId: "EP_010", title: "Episode 10" },
      images: [],
      previewPages: [
        {
          contentType: "image/jpeg",
          displayOrder: 2,
          height: 1500,
          id: "img_2",
          imageUrl: "/images/episodes/img_2?token=reader",
          width: 1050,
        },
        {
          contentType: "image/jpeg",
          displayOrder: 1,
          height: 1500,
          id: "img_1",
          imageUrl: "/images/episodes/img_1?token=reader",
          width: 1050,
        },
      ],
      series: { publicId: "SERIES_001", title: "Series Title" },
    });

    const result = await getEpisodeViewer(
      "TENANT_001",
      "SERIES_001",
      "EP_010",
      "session-token",
      "en"
    );

    const viewer = result.ok ? result.value : null;
    expect(viewer?.access).toBe("locked");
    expect(viewer?.images).toEqual([]);
    expect(viewer?.previewPages.map((image) => image.imageUrl)).toEqual([
      "/images/episodes/img_1?token=reader",
      "/images/episodes/img_2?token=reader",
    ]);
  });

  it("names the author's own episode apart from a bought one", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.ENTITLED,
      entitlementSource: EpisodeEntitlementSource.CREATOR,
      episode: { price: 500, publicId: "EP_010", title: "Episode 10" },
      images: [],
      series: { publicId: "SERIES_001", title: "Series Title" },
    });

    await expect(
      getEpisodeViewer(
        "TENANT_001",
        "SERIES_001",
        "EP_010",
        "session-token",
        "en"
      )
    ).resolves.toEqual({
      ok: true,
      value: {
        access: "entitled",
        entitlementEndsAt: "",
        entitlementSource: "creator",
        images: [],
        previewPages: [],
      },
    });
  });

  it("names an episode opened by a staff role apart from a bought one", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.ENTITLED,
      entitlementSource: EpisodeEntitlementSource.STAFF,
      episode: { price: 500, publicId: "EP_010", title: "Episode 10" },
      images: [],
      series: { publicId: "SERIES_001", title: "Series Title" },
    });

    await expect(
      getEpisodeViewer(
        "TENANT_001",
        "SERIES_001",
        "EP_010",
        "session-token",
        "en"
      )
    ).resolves.toEqual({
      ok: true,
      value: {
        access: "entitled",
        entitlementEndsAt: "",
        entitlementSource: "staff",
        images: [],
        previewPages: [],
      },
    });
  });

  it("answers a signed-in reader without access as locked", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.LOCKED,
      episode: {
        orderIndex: 10,
        price: 500,
        publicId: "EP_010",
        publishedAt: "2026-03-26T00:00:00Z",
        readingPeriodHours: 72,
        scheduledAt: "",
        status: "published",
        title: "Episode 10",
      },
      images: [],
      series: { publicId: "SERIES_001", title: "Series Title" },
    });

    await expect(
      getEpisodeViewer(
        "TENANT_001",
        "SERIES_001",
        "EP_010",
        "session-token",
        "en"
      )
    ).resolves.toEqual({
      ok: true,
      value: {
        access: "locked",
        entitlementEndsAt: "",
        images: [],
        previewPages: [],
      },
    });
  });

  it("answers a refused read as locked", async () => {
    mockGetEpisodeDetail.mockRejectedValueOnce(
      new ConnectError("episode is not published", Code.PermissionDenied)
    );

    await expect(
      getEpisodeViewer(
        "TENANT_001",
        "SERIES_001",
        "EP_010",
        "session-token",
        "en"
      )
    ).resolves.toEqual({
      ok: true,
      value: {
        access: "locked",
        entitlementEndsAt: "",
        images: [],
        previewPages: [],
      },
    });
  });

  it("answers null for an episode the API does not find", async () => {
    mockGetEpisodeDetail.mockRejectedValueOnce(
      new ConnectError("episode not found", Code.NotFound)
    );

    await expect(
      getEpisodeViewer(
        "TENANT_001",
        "SERIES_001",
        "EP_010",
        "session-token",
        "en"
      )
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("answers null for an episode of another series than the URL names", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      access: EpisodeAccess.ENTITLED,
      episode: {
        orderIndex: 10,
        price: 500,
        publicId: "EP_010",
        publishedAt: "2026-03-26T00:00:00Z",
        readingPeriodHours: 72,
        scheduledAt: "",
        status: "published",
        title: "Episode 10",
      },
      images: [],
      series: { publicId: "SERIES_OTHER", title: "Another Series" },
    });

    await expect(
      getEpisodeViewer(
        "TENANT_001",
        "SERIES_001",
        "EP_010",
        "session-token",
        "en"
      )
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("answers a failed read as a value instead of throwing", async () => {
    mockGetEpisodeDetail.mockRejectedValueOnce(
      new ConnectError("connect ECONNREFUSED", Code.Unavailable)
    );

    await expect(
      getEpisodeViewer(
        "TENANT_001",
        "SERIES_001",
        "EP_010",
        "session-token",
        "en"
      )
    ).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });
});

describe("catalog.listPublishedEpisodes", () => {
  beforeEach(() => {
    mockCacheTag.mockReset();
    mockListPublishedEpisodes.mockReset();
  });

  it("maps each episode beside the card of its series", async () => {
    mockListPublishedEpisodes.mockResolvedValueOnce({
      episodes: [
        {
          episode: {
            freeUntil: "2026-10-11T14:59:00Z",
            orderIndex: 3,
            price: 300,
            publicId: "EP_1",
            publishedAt: "2026-03-20T00:00:00Z",
            title: "Episode 3",
          },
          series: {
            ageRating: SeriesAgeRating.R15,
            creators: [],
            publicId: "SERIES_1",
            synopsis: "",
            title: "Series 1",
          },
        },
        { episode: { publicId: "EP_2", title: "Without a series" } },
      ],
    });

    const result = await listPublishedEpisodes("TENANT_001", {
      latestPerSeries: true,
      limit: 6,
      locale: "en",
    });

    expect(mockListPublishedEpisodes).toHaveBeenCalledWith({
      latestPerSeries: true,
      limit: 6,
      locale: "en",
      surface: ClientSurface.WEB,
      tenant: { tenantId: "TENANT_001" },
    });
    expect(result).toEqual({
      ok: true,
      value: [
        {
          episode: expect.objectContaining({
            freeUntil: "2026-10-11T14:59:00Z",
            orderIndex: 3,
            publicId: "EP_1",
            publishedAt: "2026-03-20T00:00:00Z",
            title: "Episode 3",
          }),
          series: expect.objectContaining({
            ageRating: "r15",
            publicId: "SERIES_1",
            title: "Series 1",
          }),
        },
      ],
    });
  });

  it("carries the tags an episode, its series, and its Authors are dropped by", async () => {
    mockListPublishedEpisodes.mockResolvedValueOnce({ episodes: [] });

    await listPublishedEpisodes("TENANT_001", { locale: "en" });

    expect(mockCacheTag.mock.calls.map((call) => call[0])).toEqual([
      "tenant:TENANT_001:series:detail",
      "tenant:TENANT_001:series:list",
      "tenant:TENANT_001:creators",
    ]);
  });

  it("answers a failed read as a value", async () => {
    mockListPublishedEpisodes.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );

    await expect(
      listPublishedEpisodes("TENANT_001", { locale: "en" })
    ).resolves.toEqual({ message: expect.any(String), ok: false });
  });
});

describe("catalog.listPublishedSeries", () => {
  beforeEach(() => {
    mockListPublishedSeries.mockReset();
  });

  it("carries how many episodes of a series can be read without paying", async () => {
    mockListPublishedSeries.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      series: [
        {
          creators: [],
          freeEpisodeCount: 3,
          publicId: "SERIES_1",
          synopsis: "S1",
          title: "Series 1",
        },
        {
          creators: [],
          publicId: "SERIES_2",
          synopsis: "S2",
          title: "Series 2",
        },
      ],
    });

    const result = await listPublishedSeries("TENANT_001", {
      limit: 24,
      locale: "en",
    });

    expect(mockListPublishedSeries).toHaveBeenCalledWith({
      genrePublicId: "",
      hasFreeEpisodes: false,
      limit: 24,
      locale: "en",
      order: SeriesOrder.PUBLISHED_AT_DESC,
      status: SeriesStatus.UNSPECIFIED,
      surface: ClientSurface.WEB,
      tagSlug: "",
      tenant: { tenantId: "TENANT_001" },
      token: "",
    });
    expect(
      result.ok && result.value.series.map((item) => item.freeEpisodeCount)
    ).toEqual([3, 0]);
  });

  it("carries the age rating a card needs to badge and hide", async () => {
    mockListPublishedSeries.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      series: [
        {
          ageRating: SeriesAgeRating.R15,
          creators: [],
          publicId: "SERIES_1",
          synopsis: "S1",
          title: "Series 1",
        },
        {
          ageRating: SeriesAgeRating.ALL,
          creators: [],
          publicId: "SERIES_2",
          synopsis: "S2",
          title: "Series 2",
        },
      ],
    });

    const result = await listPublishedSeries("TENANT_001", {
      limit: 24,
      locale: "en",
    });

    expect(
      result.ok && result.value.series.map((item) => item.ageRating)
    ).toEqual(["r15", undefined]);
  });

  /**
   * The count is settled per read, so a page filtered here would keep a series
   * whose free window closed between the two.
   */
  it("leaves the free-to-read filter to the server", async () => {
    mockListPublishedSeries.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      series: [],
    });

    await listPublishedSeries("TENANT_001", {
      hasFreeEpisodes: true,
      limit: 6,
      locale: "en",
    });

    expect(mockListPublishedSeries).toHaveBeenCalledWith({
      genrePublicId: "",
      hasFreeEpisodes: true,
      limit: 6,
      locale: "en",
      order: SeriesOrder.PUBLISHED_AT_DESC,
      status: SeriesStatus.UNSPECIFIED,
      surface: ClientSurface.WEB,
      tagSlug: "",
      tenant: { tenantId: "TENANT_001" },
      token: "",
    });
  });

  it("translates the sort and the classification filters into the RPC enums", async () => {
    mockListPublishedSeries.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      series: [],
    });

    await listPublishedSeries("TENANT_001", {
      genrePublicId: "SeedGENRAAA1",
      limit: 24,
      locale: "en",
      order: "updated",
      status: "completed",
      tagSlug: "time-travel",
    });

    expect(mockListPublishedSeries).toHaveBeenCalledWith({
      genrePublicId: "SeedGENRAAA1",
      hasFreeEpisodes: false,
      limit: 24,
      locale: "en",
      order: SeriesOrder.LATEST_EPISODE_AT_DESC,
      status: SeriesStatus.COMPLETED,
      surface: ClientSurface.WEB,
      tagSlug: "time-travel",
      tenant: { tenantId: "TENANT_001" },
      token: "",
    });
  });

  it("sorts by title ascending, which is the one direction the control offers", async () => {
    mockListPublishedSeries.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      series: [],
    });

    await listPublishedSeries("TENANT_001", {
      limit: 24,
      locale: "en",
      order: "title",
    });

    expect(mockListPublishedSeries).toHaveBeenCalledWith(
      expect.objectContaining({ order: SeriesOrder.TITLE_ASC })
    );
  });

  /**
   * Sunday is 0, so the weekday cannot be left out of the request to mean "no
   * weekday" the way an empty genre id does.
   */
  it("sends Sunday as a weekday rather than as no filter at all", async () => {
    mockListPublishedSeries.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      series: [],
    });

    await listPublishedSeries("TENANT_001", {
      limit: 6,
      locale: "en",
      weekday: 0,
    });

    expect(mockListPublishedSeries).toHaveBeenCalledWith(
      expect.objectContaining({ weekday: 0 })
    );
  });

  it("applies no weekday filter when none was asked for", async () => {
    mockListPublishedSeries.mockResolvedValueOnce({
      nextToken: "",
      previousToken: "",
      series: [],
    });

    await listPublishedSeries("TENANT_001", { limit: 6, locale: "en" });

    expect(mockListPublishedSeries.mock.calls[0]?.[0]?.weekday).toBeUndefined();
  });
});

describe("catalog.getSeriesDetail", () => {
  it.each([
    [0, 0],
    [3.7, 12],
  ])(
    "carries the public rating %s and reader count from the series read",
    async (ratingAverage, ratingCount) => {
      mockGetSeriesDetail.mockResolvedValueOnce({
        episodes: [],
        series: {
          ratingAverage,
          publicId: "SERIES_1",
          ratingCount: BigInt(ratingCount),
          title: "Series 1",
        },
      });
      const result = await getSeriesDetail("TENANT_001", "SERIES_1", "en");
      expect(result.ok && result.value?.series).toMatchObject({
        ratingAverage,
        ratingCount: BigInt(ratingCount),
      });
    }
  );

  beforeEach(() => {
    mockGetSeriesDetail.mockReset();
  });

  it("carries the classification the series page shows beside the title", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [],
      series: {
        creators: [],
        genres: [
          {
            locale: "en",
            name: "Fantasy",
            publicId: "SeedGENRAAA1",
            slug: "fantasy",
          },
          {
            locale: "ja",
            name: "Mystery (Japanese edition)",
            publicId: "SeedGENRAAA2",
            slug: "mystery",
          },
        ],
        publicId: "SERIES_1",
        scheduleWeekdays: [1, 4],
        status: SeriesStatus.HIATUS,
        synopsis: "S1",
        tags: [{ name: "Time travel", slug: "time-travel" }],
        title: "Series 1",
      },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_1", "en");

    expect(result.ok && result.value?.series).toMatchObject({
      genres: [
        { locale: "en", name: "Fantasy", publicId: "SeedGENRAAA1" },
        {
          locale: "ja",
          name: "Mystery (Japanese edition)",
          publicId: "SeedGENRAAA2",
        },
      ],
      scheduleWeekdays: [1, 4],
      status: "hiatus",
      tags: [{ name: "Time travel", slug: "time-travel" }],
    });
  });

  it("carries the series credits with the role each is held in", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [],
      series: {
        creators: [
          {
            name: "Jane Doe",
            publicId: "CREATOR_1",
            role: { name: "Story", publicId: "ROLE_1" },
          },
          {
            name: "John Roe",
            publicId: "CREATOR_2",
            role: { name: "Art", publicId: "ROLE_2" },
          },
        ],
        publicId: "SERIES_1",
        synopsis: "S1",
        title: "Series 1",
      },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_1", "en");

    expect(result.ok && result.value?.series.credits).toEqual([
      { name: "Jane Doe", publicId: "CREATOR_1", roleName: "Story" },
      { name: "John Roe", publicId: "CREATOR_2", roleName: "Art" },
    ]);
  });

  it("carries an r18 rating so the page can interpose a confirmation", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [],
      series: {
        ageRating: SeriesAgeRating.R18,
        creators: [],
        publicId: "SERIES_1",
        synopsis: "S1",
        title: "Series 1",
      },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_1", "en");

    expect(result.ok && result.value?.series.ageRating).toBe("r18");
  });

  it("omits the rating on an all-ages series", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [],
      series: {
        ageRating: SeriesAgeRating.ALL,
        creators: [],
        publicId: "SERIES_1",
        synopsis: "S1",
        title: "Series 1",
      },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_1", "en");

    expect(result.ok && result.value?.series.ageRating).toBeUndefined();
  });

  /**
   * A chip is a link, so a genre with no id and a tag with no slug have
   * nowhere to point; a weekday outside 0 to 6 would be written into the
   * schedule sentence as the digit it is.
   */
  it("drops a classification entry that could not be rendered as a link or a day", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [],
      series: {
        creators: [],
        genres: [
          { name: "Fantasy", publicId: "", slug: "fantasy" },
          { name: "", publicId: "SeedGENRAAA2", slug: "mystery" },
        ],
        publicId: "SERIES_1",
        scheduleWeekdays: [1, 9],
        synopsis: "S1",
        tags: [
          { name: "Time travel", slug: "" },
          { name: "Slow burn", slug: "slow-burn" },
        ],
        title: "Series 1",
      },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_1", "en");

    expect(result.ok && result.value?.series).toMatchObject({
      genres: [],
      scheduleWeekdays: [1],
      tags: [{ name: "Slow burn", slug: "slow-burn" }],
    });
  });

  it("reports a series that carries no classification as carrying none", async () => {
    mockGetSeriesDetail.mockResolvedValueOnce({
      episodes: [],
      series: {
        creators: [],
        publicId: "SERIES_1",
        synopsis: "S1",
        title: "Series 1",
      },
    });

    const result = await getSeriesDetail("TENANT_001", "SERIES_1", "en");

    expect(result.ok && result.value?.series).toMatchObject({
      genres: [],
      scheduleWeekdays: [],
      status: undefined,
      tags: [],
    });
  });
});

describe("catalog.listPublishedLabels", () => {
  beforeEach(() => {
    mockListPublishedLabels.mockReset();
  });

  it("carries each label's published series count, zero included", async () => {
    mockListPublishedLabels.mockResolvedValueOnce({
      labels: [
        {
          eyeCatchImageUpdatedAt: "",
          eyeCatchImageVariants: [],
          name: "Moonlight Comics",
          publicId: "LABEL_1",
          publishedSeriesCount: 4,
        },
        {
          eyeCatchImageUpdatedAt: "",
          eyeCatchImageVariants: [],
          name: "Daybreak Comics",
          publicId: "LABEL_2",
          publishedSeriesCount: 0,
        },
        // A partial response, as a mock passes in, still counts as zero.
        {
          eyeCatchImageUpdatedAt: "",
          eyeCatchImageVariants: [],
          name: "Nightfall Comics",
          publicId: "LABEL_3",
        },
      ],
      nextToken: "",
      previousToken: "",
    });

    const result = await listPublishedLabels("TENANT_001", { locale: "en" });

    expect(
      result.ok &&
        result.value.labels.map(({ publicId, seriesCount }) => ({
          publicId,
          seriesCount,
        }))
    ).toEqual([
      { publicId: "LABEL_1", seriesCount: 4 },
      { publicId: "LABEL_2", seriesCount: 0 },
      { publicId: "LABEL_3", seriesCount: 0 },
    ]);
  });

  it("lists a label with no published series unless asked to narrow", async () => {
    mockListPublishedLabels.mockResolvedValue({
      labels: [],
      nextToken: "",
      previousToken: "",
    });

    await listPublishedLabels("TENANT_001", { locale: "en" });
    await listPublishedLabels("TENANT_001", {
      hasPublishedSeries: true,
      locale: "en",
    });

    expect(mockListPublishedLabels.mock.calls).toEqual([
      [expect.objectContaining({ hasPublishedSeries: false })],
      [expect.objectContaining({ hasPublishedSeries: true })],
    ]);
  });
});

describe("catalog.listPublishedGenres", () => {
  beforeEach(() => {
    mockListPublishedGenres.mockReset();
  });

  it("walks every page, because the classification is read whole", async () => {
    mockListPublishedGenres
      .mockResolvedValueOnce({
        genres: [
          {
            locale: "en",
            name: " Fantasy ",
            publicId: "SeedGENRAAA1",
            publishedSeriesCount: 4,
            slug: "fantasy",
          },
        ],
        nextToken: "page-2",
      })
      .mockResolvedValueOnce({
        genres: [
          {
            locale: "en",
            name: "Romance",
            publicId: "SeedGENRAAA2",
            publishedSeriesCount: 0,
            slug: "romance",
          },
        ],
        nextToken: "",
      });

    const result = await listPublishedGenres("TENANT_001", "en");

    expect(mockListPublishedGenres).toHaveBeenCalledTimes(2);
    expect(mockListPublishedGenres).toHaveBeenCalledWith(
      expect.objectContaining({ includeAgeRatedFeaturedSeries: true })
    );
    expect(result.ok && result.value).toEqual([
      {
        featuredSeries: [],
        locale: "en",
        name: "Fantasy",
        publicId: "SeedGENRAAA1",
        publishedSeriesCount: 4,
        slug: "fantasy",
      },
      {
        featuredSeries: [],
        locale: "en",
        name: "Romance",
        publicId: "SeedGENRAAA2",
        publishedSeriesCount: 0,
        slug: "romance",
      },
    ]);
  });

  it("names each genre in the reader's locale, and says which locale a fallback came from", async () => {
    mockListPublishedGenres.mockResolvedValueOnce({
      genres: [
        {
          locale: "en",
          name: "Fantasy",
          publicId: "SeedGENRAAA1",
          publishedSeriesCount: 4,
          slug: "fantasy",
        },
        {
          locale: "ja",
          name: "Romance (Japanese edition)",
          publicId: "SeedGENRAAA2",
          publishedSeriesCount: 0,
          slug: "romance",
        },
        {
          name: "Mystery",
          publicId: "SeedGENRAAA3",
          publishedSeriesCount: 1,
          slug: "mystery",
        },
      ],
      nextToken: "",
    });

    const result = await listPublishedGenres("TENANT_001", "en");

    expect(mockListPublishedGenres).toHaveBeenCalledWith(
      expect.objectContaining({ locale: "en" })
    );
    // A genre whose served locale is missing is read as the requested one.
    expect(
      result.ok && result.value.map(({ locale, name }) => ({ locale, name }))
    ).toStrictEqual([
      { locale: "en", name: "Fantasy" },
      { locale: "ja", name: "Romance (Japanese edition)" },
      { locale: "en", name: "Mystery" },
    ]);
  });

  it("carries each genre's covers in the order the server sent them", async () => {
    mockListPublishedGenres.mockResolvedValueOnce({
      genres: [
        {
          featuredSeries: [
            {
              eyeCatchImageVariants: [
                {
                  contentType: "image/webp",
                  fileSizeBytes: 1024n,
                  height: 800,
                  label: "600",
                  url: "/images/series/SERIES01/portrait/600",
                  variantType: "portrait",
                  width: 600,
                },
              ],
              ageRating: SeriesAgeRating.R18,
              publicId: "SERIES01",
              title: "Leading Series",
            },
            { publicId: "SERIES02", title: "Series Without Art" },
          ],
          name: "Fantasy",
          publicId: "SeedGENRAAA1",
          publishedSeriesCount: 2,
          slug: "fantasy",
        },
      ],
      nextToken: "",
    });

    const result = await listPublishedGenres("TENANT_001", "en");

    expect(result.ok && result.value[0]?.featuredSeries).toEqual([
      {
        eyeCatchImageVariants: [
          {
            contentType: "image/webp",
            fileSizeBytes: 1024n,
            height: 800,
            label: "600",
            url: "/images/series/SERIES01/portrait/600",
            variantType: "portrait",
            width: 600,
          },
        ],
        ageRating: "r18",
        publicId: "SERIES01",
      },
      { eyeCatchImageVariants: undefined, publicId: "SERIES02" },
    ]);
  });

  it("carries the eye-catch the console uploaded, and none for a genre without one", async () => {
    mockListPublishedGenres.mockResolvedValueOnce({
      genres: [
        {
          eyeCatchImageVariants: [
            {
              contentType: "image/webp",
              fileSizeBytes: 2048n,
              height: 1600,
              label: "1200",
              url: "/images/genres/GENRE01/portrait/1200",
              variantType: "portrait",
              width: 1200,
            },
          ],
          name: "Fantasy",
          publicId: "SeedGENRAAA1",
          publishedSeriesCount: 2,
          slug: "fantasy",
        },
        {
          eyeCatchImageVariants: [],
          name: "Romance",
          publicId: "SeedGENRAAA2",
          publishedSeriesCount: 0,
          slug: "romance",
        },
      ],
      nextToken: "",
    });

    const result = await listPublishedGenres("TENANT_001", "en");

    expect(
      result.ok && result.value.map((genre) => genre.eyeCatchImageVariants)
    ).toStrictEqual([
      [
        {
          contentType: "image/webp",
          fileSizeBytes: 2048n,
          height: 1600,
          label: "1200",
          url: "/images/genres/GENRE01/portrait/1200",
          variantType: "portrait",
          width: 1200,
        },
      ],
      undefined,
    ]);
  });

  it("drops a cover that names no series", async () => {
    mockListPublishedGenres.mockResolvedValueOnce({
      genres: [
        {
          featuredSeries: [
            { publicId: " ", title: "Nameless" },
            { publicId: "SERIES02", title: "Kept Series" },
          ],
          name: "Fantasy",
          publicId: "SeedGENRAAA1",
          publishedSeriesCount: 2,
          slug: "fantasy",
        },
      ],
      nextToken: "",
    });

    const result = await listPublishedGenres("TENANT_001", "en");

    expect(result.ok && result.value[0]?.featuredSeries).toEqual([
      { eyeCatchImageVariants: undefined, publicId: "SERIES02" },
    ]);
  });

  it("reports a failed read as a value rather than throwing", async () => {
    mockListPublishedGenres.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );

    await expect(listPublishedGenres("TENANT_001", "en")).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });

  /**
   * The genre page decides a 404 on a genre being absent from this list, so a
   * walk that stopped on its own budget must not be passed off as the whole
   * classification.
   */
  it("reports a walk that gave up part way as a failure rather than a short list", async () => {
    mockListPublishedGenres.mockResolvedValue({
      genres: [
        {
          name: "Fantasy",
          publicId: "SeedGENRAAA1",
          publishedSeriesCount: 4,
          slug: "fantasy",
        },
      ],
      nextToken: "always-more",
    });

    await expect(listPublishedGenres("TENANT_001", "en")).resolves.toEqual({
      message: "Could not load the genre list. Please try again later.",
      ok: false,
    });
  });
});

describe("catalog.findPublishedTagBySlug", () => {
  beforeEach(() => {
    mockCacheLife.mockReset();
    mockListPublishedTags.mockReset();
    tagTableEntries.clear();
  });

  it("finds a slug on any page of the vocabulary", async () => {
    mockListPublishedTags
      .mockResolvedValueOnce({
        nextToken: "page-2",
        tags: [
          { name: "School life", publishedSeriesCount: 2, slug: "school-life" },
        ],
      })
      .mockResolvedValueOnce({
        nextToken: "",
        tags: [
          { name: "Time travel", publishedSeriesCount: 5, slug: "time-travel" },
        ],
      });

    const result = await findPublishedTagBySlug(
      "TENANT_001",
      "time-travel",
      "en"
    );

    expect(result.ok && result.value).toEqual({
      name: "Time travel",
      publishedSeriesCount: 5,
      slug: "time-travel",
    });
  });

  /**
   * The vocabulary is one cache entry per tenant, so a slug nobody has given a
   * tag costs no read of its own — a client asking for one made-up slug after
   * another would otherwise read the whole vocabulary each time.
   */
  it("reads the vocabulary once per tenant, however many slugs are asked for", async () => {
    mockListPublishedTags
      .mockResolvedValueOnce({
        nextToken: "page-2",
        tags: [
          { name: "School life", publishedSeriesCount: 2, slug: "school-life" },
        ],
      })
      .mockResolvedValueOnce({
        nextToken: "",
        tags: [
          { name: "Time travel", publishedSeriesCount: 5, slug: "time-travel" },
        ],
      });

    const results = await Promise.all(
      ["time-travel", "school-life", "no-such-tag", "another-made-up-tag"].map(
        (slug) => findPublishedTagBySlug("TENANT_001", slug, "en")
      )
    );

    expect(results.map((result) => result.ok && result.value?.slug)).toEqual([
      "time-travel",
      "school-life",
      undefined,
      undefined,
    ]);
    // Two pages, read once: one vocabulary read, not one per slug.
    expect(mockListPublishedTags).toHaveBeenCalledTimes(2);
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      seriesListCacheTag("TENANT_001")
    );

    mockListPublishedTags.mockResolvedValueOnce({ nextToken: "", tags: [] });

    await findPublishedTagBySlug("TENANT_002", "time-travel", "en");

    expect(mockListPublishedTags).toHaveBeenCalledTimes(3);
    expect(mockListPublishedTags).toHaveBeenLastCalledWith(
      expect.objectContaining({ tenant: { tenantId: "TENANT_002" } })
    );
  });

  it("answers a slug no published series carries as null, not as a failure", async () => {
    mockListPublishedTags.mockResolvedValueOnce({ nextToken: "", tags: [] });

    await expect(
      findPublishedTagBySlug("TENANT_001", "time-travel", "en")
    ).resolves.toEqual({ ok: true, value: null });
  });

  /**
   * A walk that never ends is stopped by the page budget rather than by the
   * list running out, and the slug may well have been on the page it did not
   * reach. Reporting `null` there would send the tag page to `notFound()` for
   * a tag that exists; a tag the walk did reach is still found, and the
   * partial vocabulary is kept so the next slug does not walk it again.
   */
  it("finds what a walk that gave up part way did read, and fails the rest", async () => {
    mockListPublishedTags.mockResolvedValue({
      nextToken: "always-more",
      tags: [{ name: "School life", publishedSeriesCount: 2, slug: "school" }],
    });

    await expect(
      findPublishedTagBySlug("TENANT_001", "time-travel", "en")
    ).resolves.toEqual({
      message: "Could not load the tag. Please try again later.",
      ok: false,
    });

    const walked = mockListPublishedTags.mock.calls.length;
    // The tag page asks outside every cache scope, where `cacheLife()` throws.
    expect(mockCacheLife).not.toHaveBeenCalled();

    await expect(
      findPublishedTagBySlug("TENANT_001", "school", "en")
    ).resolves.toEqual({
      ok: true,
      value: { name: "School life", publishedSeriesCount: 2, slug: "school" },
    });
    expect(mockListPublishedTags).toHaveBeenCalledTimes(walked);
  });

  /**
   * The vocabulary entry has no locale, so the failure is worded once the
   * reader's language is known: the shared sentence for the RPC code it
   * failed with, in that language.
   */
  it("words a failed read in the reader's language", async () => {
    mockListPublishedTags.mockRejectedValue(
      new ConnectError("down", Code.Unavailable)
    );

    await expect(
      findPublishedTagBySlug("TENANT_001", "school", "en")
    ).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
    await expect(
      findPublishedTagBySlug("TENANT_001", "school", "ja")
    ).resolves.toEqual({
      message:
        "サーバーに接続できませんでした。時間をおいて再試行してください。",
      ok: false,
    });
  });
});

describe("catalog.listRankedSeries", () => {
  beforeEach(() => {
    mockListRankedSeries.mockReset();
  });

  it("asks for the period and rating the caller named and keeps the positions the snapshot recorded", async () => {
    mockListRankedSeries.mockResolvedValueOnce({
      computedAt: "2026-03-26T21:00:00Z",
      nextToken: "next-token",
      periodEnd: "2026-03-25",
      periodStart: "2026-03-19",
      previousToken: "",
      rankedSeries: [
        {
          previousRank: 4,
          rank: 1,
          series: {
            creators: [{ name: "Creator A", publicId: "CREATOR_1" }],
            publicId: "SERIES_1",
            synopsis: "S1",
            title: "Series 1",
          },
        },
        {
          rank: 3,
          series: {
            creators: [],
            publicId: "SERIES_2",
            synopsis: "S2",
            title: "Series 2",
          },
        },
      ],
    });

    const result = await listRankedSeries("TENANT_001", {
      ageRating: "all",
      limit: 10,
      locale: "en",
      period: "weekly",
    });

    expect(mockListRankedSeries).toHaveBeenCalledWith({
      ageRating: SeriesAgeRating.ALL,
      genrePublicId: "",
      limit: 10,
      locale: "en",
      period: RankingPeriod.WEEKLY,
      surface: ClientSurface.WEB,
      tenant: { tenantId: "TENANT_001" },
      token: "",
    });
    expect(result).toEqual({
      ok: true,
      value: {
        computedAt: "2026-03-26T21:00:00Z",
        nextToken: "next-token",
        periodEnd: "2026-03-25",
        periodStart: "2026-03-19",
        previousToken: "",
        rankedSeries: [
          {
            previousRank: 4,
            rank: 1,
            series: {
              credits: [
                { name: "Creator A", publicId: "CREATOR_1", roleName: "" },
              ],
              eyeCatchImageUpdatedAt: undefined,
              eyeCatchImageVariants: undefined,
              freeEpisodeCount: 0,
              labelName: "",
              labelPublicId: "",
              publicId: "SERIES_1",
              synopsis: "S1",
              title: "Series 1",
            },
          },
          {
            previousRank: undefined,
            rank: 3,
            series: {
              credits: [],
              eyeCatchImageUpdatedAt: undefined,
              eyeCatchImageVariants: undefined,
              freeEpisodeCount: 0,
              labelName: "",
              labelPublicId: "",
              publicId: "SERIES_2",
              synopsis: "S2",
              title: "Series 2",
            },
          },
        ],
      },
    });
  });

  it("asks for one genre's own leaderboard when the caller names a genre", async () => {
    mockListRankedSeries.mockResolvedValueOnce({});

    await listRankedSeries("TENANT_001", {
      ageRating: "all",
      genrePublicId: "GENRE0000001",
      limit: 6,
      locale: "en",
      period: "weekly",
    });

    expect(mockListRankedSeries).toHaveBeenCalledWith({
      ageRating: SeriesAgeRating.ALL,
      genrePublicId: "GENRE0000001",
      limit: 6,
      locale: "en",
      period: RankingPeriod.WEEKLY,
      surface: ClientSurface.WEB,
      tenant: { tenantId: "TENANT_001" },
      token: "",
    });
  });

  it("answers a tenant nothing has ranked yet as an empty chart rather than a failure", async () => {
    mockListRankedSeries.mockResolvedValueOnce({});

    await expect(
      listRankedSeries("TENANT_001", {
        ageRating: "all",
        locale: "en",
        period: "daily",
      })
    ).resolves.toEqual({
      ok: true,
      value: {
        computedAt: "",
        nextToken: "",
        periodEnd: "",
        periodStart: "",
        previousToken: "",
        rankedSeries: [],
      },
    });
  });

  it("answers a failed read as a value instead of throwing", async () => {
    mockListRankedSeries.mockRejectedValueOnce(
      new ConnectError("connect ECONNREFUSED", Code.Unavailable)
    );

    await expect(
      listRankedSeries("TENANT_001", {
        ageRating: "all",
        locale: "en",
        period: "daily",
      })
    ).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });
});

describe("catalog.listReaderRankedSeries", () => {
  beforeEach(() => {
    mockListRankedSeries.mockReset();
  });

  it("asks for a rated ranking with the reader's session", async () => {
    mockListRankedSeries.mockResolvedValueOnce({
      computedAt: "2026-03-26T21:00:00Z",
      rankedSeries: [
        {
          rank: 1,
          series: {
            ageRating: SeriesAgeRating.R18,
            creators: [],
            publicId: "SERIES_1",
            synopsis: "S1",
            title: "Series 1",
          },
        },
      ],
    });

    const result = await listReaderRankedSeries("TENANT_001", "SESSION_1", {
      ageRating: "r18",
      locale: "en",
      period: "daily",
      token: "djF8Zg",
    });

    expect(mockListRankedSeries).toHaveBeenCalledWith(
      {
        ageRating: SeriesAgeRating.R18,
        limit: 20,
        locale: "en",
        period: RankingPeriod.DAILY,
        surface: ClientSurface.WEB,
        tenant: { tenantId: "TENANT_001" },
        token: "djF8Zg",
      },
      { headers: { Authorization: "Bearer SESSION_1" } }
    );
    expect(
      result.ok &&
        result.value.access === "open" &&
        result.value.page.rankedSeries.map(({ rank, series }) => [
          rank,
          series.publicId,
          series.ageRating,
        ])
    ).toEqual([[1, "SERIES_1", "r18"]]);
  });

  it("answers a guest as restricted without asking the server", async () => {
    await expect(
      listReaderRankedSeries("TENANT_001", "", {
        ageRating: "r15",
        locale: "en",
        period: "daily",
      })
    ).resolves.toEqual({ ok: true, value: { access: "age_restricted" } });
    expect(mockListRankedSeries).not.toHaveBeenCalled();
  });

  it("reads the server's refusal as the age rule stopping the reader", async () => {
    mockListRankedSeries.mockRejectedValueOnce(
      new ConnectError("age verification required", Code.PermissionDenied)
    );

    await expect(
      listReaderRankedSeries("TENANT_001", "SESSION_1", {
        ageRating: "r18",
        locale: "en",
        period: "weekly",
      })
    ).resolves.toEqual({ ok: true, value: { access: "age_restricted" } });
  });

  it("returns any other error as a failure value", async () => {
    mockListRankedSeries.mockRejectedValueOnce(
      new ConnectError("connect ECONNREFUSED", Code.Unavailable)
    );

    await expect(
      listReaderRankedSeries("TENANT_001", "SESSION_1", {
        ageRating: "r18",
        locale: "en",
        period: "weekly",
      })
    ).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });
});

describe("catalog.listMyRecommendedSeries", () => {
  beforeEach(() => {
    mockCacheTag.mockReset();
    mockListMyRecommendedSeries.mockReset();
  });

  /**
   * The private entry follows the catalogue the way the shared shelf does: a
   * series published, unpublished, or re-credited has to reach the reader's
   * own order without waiting out the cache profile.
   */
  it("carries the series list and creators tags, guest or not", async () => {
    mockListMyRecommendedSeries.mockResolvedValueOnce({});

    await listMyRecommendedSeries(" TENANT_001 ", "SESSION_1", {
      locale: "en",
    });
    await listMyRecommendedSeries("TENANT_001", "", { locale: "en" });

    expect(mockCacheTag.mock.calls.map((call) => call[0])).toEqual([
      "tenant:TENANT_001:series:list",
      "tenant:TENANT_001:creators",
      "tenant:TENANT_001:series:list",
      "tenant:TENANT_001:creators",
    ]);
  });

  it("asks for the reader's own order with their session and keeps it", async () => {
    mockListMyRecommendedSeries.mockResolvedValueOnce({
      nextToken: "next-token",
      previousToken: "",
      series: [
        {
          creators: [],
          publicId: "SERIES_2",
          synopsis: "S2",
          title: "Series 2",
        },
        {
          creators: [],
          publicId: "SERIES_1",
          synopsis: "S1",
          title: "Series 1",
        },
      ],
    });

    const result = await listMyRecommendedSeries("TENANT_001", "SESSION_1", {
      limit: 6,
      locale: "en",
    });

    expect(mockListMyRecommendedSeries).toHaveBeenCalledWith(
      {
        limit: 6,
        locale: "en",
        surface: ClientSurface.WEB,
        tenant: { tenantId: "TENANT_001" },
        token: "",
      },
      { headers: { Authorization: "Bearer SESSION_1" } }
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        access: "signed_in",
        page: { nextToken: "next-token", previousToken: "" },
      },
    });
    expect(
      result.ok &&
        result.value.access === "signed_in" &&
        result.value.page.series.map((series) => series.publicId)
    ).toEqual(["SERIES_2", "SERIES_1"]);
  });

  it("answers a guest as signed out without asking the server", async () => {
    await expect(
      listMyRecommendedSeries("TENANT_001", "", { locale: "en" })
    ).resolves.toEqual({ ok: true, value: { access: "signed_out" } });
    expect(mockListMyRecommendedSeries).not.toHaveBeenCalled();
  });

  it("reads a rejected session as signed out rather than as a failure", async () => {
    mockListMyRecommendedSeries.mockRejectedValueOnce(
      new ConnectError("session expired", Code.Unauthenticated)
    );

    await expect(
      listMyRecommendedSeries("TENANT_001", "SESSION_1", { locale: "en" })
    ).resolves.toEqual({ ok: true, value: { access: "signed_out" } });
  });

  it("returns any other error as a failure value", async () => {
    mockListMyRecommendedSeries.mockRejectedValueOnce(
      new ConnectError("connect ECONNREFUSED", Code.Unavailable)
    );

    await expect(
      listMyRecommendedSeries("TENANT_001", "SESSION_1", { locale: "en" })
    ).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });
});

describe("catalog cache lifetimes", () => {
  const reads = [
    {
      lifetime: { expire: 86_400, revalidate: 900 },
      name: "listPublishedGenres",
      read: () => listPublishedGenres("TENANT_001", "en"),
    },
    {
      lifetime: { stale: 30 },
      name: "listMyRecommendedSeries",
      read: () => listMyRecommendedSeries("TENANT_001", "", { locale: "en" }),
    },
    {
      lifetime: { stale: 30 },
      name: "listReaderRankedSeries",
      read: () =>
        listReaderRankedSeries("TENANT_001", "", {
          ageRating: "r18",
          locale: "en",
          period: "daily",
        }),
    },
    {
      lifetime: { expire: 3600, revalidate: 900 },
      name: "getEpisodeDetail",
      read: () => getEpisodeDetail("TENANT_001", "SERIES_001", "EP_001", "en"),
    },
    {
      lifetime: { stale: 30 },
      name: "getEpisodeViewer",
      read: () =>
        getEpisodeViewer("TENANT_001", "SERIES_001", "EP_001", "", "en"),
    },
  ];

  beforeEach(() => {
    mockCacheLife.mockReset();
    mockGetEpisodeDetail.mockReset();
    mockListPublishedGenres.mockReset();
  });

  it.each(reads)("$name declares its own", async ({ lifetime, read }) => {
    mockGetEpisodeDetail.mockRejectedValue(
      new ConnectError("missing", Code.NotFound)
    );
    mockListPublishedGenres.mockResolvedValue({ genres: [], nextToken: "" });

    await expect(read()).resolves.toMatchObject({ ok: true });

    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith(lifetime);
  });

  it.each(reads)("$name fails when it cannot be declared", async ({ read }) => {
    mockCacheLife.mockImplementationOnce(() => {
      throw new Error("no cache scope");
    });

    await expect(read()).rejects.toThrow("no cache scope");
  });
});

describe("catalog cache tags", () => {
  const catalogueTags = [
    seriesListCacheTag("TENANT_001"),
    creatorsCacheTag("TENANT_001"),
  ];

  const labelTags = [
    labelsCacheTag("TENANT_001"),
    seriesListCacheTag("TENANT_001"),
  ];

  const seriesTags = [
    seriesDetailCacheTag("TENANT_001"),
    seriesCacheTag("TENANT_001", "SERIES_001"),
  ];

  beforeEach(() => {
    for (const rpc of [
      mockGetEpisodeDetail,
      mockGetSeriesDetail,
      mockListPublishedGenres,
      mockListPublishedLabels,
      mockListPublishedSeries,
      mockListRankedSeries,
      mockListRecommendedSeries,
      mockListRelatedSeries,
      mockSearchPublishedLabels,
    ]) {
      rpc.mockReset();
      rpc.mockResolvedValue({});
    }
  });

  it.each([
    {
      name: "listPublishedSeries",
      read: () => listPublishedSeries("TENANT_001", { locale: "en" }),
      tags: catalogueTags,
    },
    {
      name: "listPublishedGenres",
      read: () => listPublishedGenres("TENANT_001", "en"),
      tags: [seriesListCacheTag("TENANT_001")],
    },
    {
      name: "listRecommendedSeries",
      read: () => listRecommendedSeries("TENANT_001", { locale: "en" }),
      tags: catalogueTags,
    },
    {
      name: "listRelatedSeries",
      read: () =>
        listRelatedSeries("TENANT_001", {
          locale: "en",
          seriesId: "SERIES_ID_001",
          seriesPublicId: "SERIES_001",
        }),
      tags: [...catalogueTags, seriesCacheTag("TENANT_001", "SERIES_001")],
    },
    {
      name: "listRankedSeries",
      read: () =>
        listRankedSeries("TENANT_001", {
          ageRating: "all",
          locale: "en",
          period: "daily",
        }),
      tags: catalogueTags,
    },
    {
      name: "listReaderRankedSeries",
      read: () =>
        listReaderRankedSeries("TENANT_001", "SESSION_1", {
          ageRating: "r18",
          locale: "en",
          period: "daily",
        }),
      tags: catalogueTags,
    },
    {
      name: "listPublishedLabels",
      read: () => listPublishedLabels("TENANT_001", { locale: "en" }),
      tags: labelTags,
    },
    {
      name: "searchPublishedLabels",
      read: () =>
        searchPublishedLabels("TENANT_001", { locale: "en", query: "Label" }),
      tags: labelTags,
    },
    {
      name: "getSeriesDetail",
      read: () => getSeriesDetail("TENANT_001", "SERIES_001", "en"),
      tags: seriesTags,
    },
    {
      name: "getEpisodeDetail",
      read: () => getEpisodeDetail("TENANT_001", "SERIES_001", "EP_001", "en"),
      tags: seriesTags,
    },
  ])("$name carries its own", async ({ read, tags }) => {
    await expect(read()).resolves.toMatchObject({ ok: true });

    expect(mockCacheTag.mock.calls.flat()).toEqual(tags);
  });
});

describe("catalog.listRelatedSeries", () => {
  beforeEach(() => {
    mockListRelatedSeries.mockReset();
  });

  it("names the series to relate to and keeps the order the server scored", async () => {
    mockListRelatedSeries.mockResolvedValueOnce({
      nextToken: "next-token",
      previousToken: "",
      series: [
        {
          creators: [{ name: "Jane Doe", publicId: "CREATOR_1" }],
          freeEpisodeCount: 2,
          publicId: "SERIES_2",
          synopsis: "S2",
          title: "Series 2",
        },
        {
          creators: [],
          publicId: "SERIES_3",
          synopsis: "S3",
          title: "Series 3",
        },
      ],
    });

    const result = await listRelatedSeries("  TENANT_001  ", {
      limit: 4,
      locale: "en",
      seriesId: "  dddddddd-dddd-4ddd-8ddd-dddddddddddd  ",
      seriesPublicId: "  SERIES_1  ",
    });

    expect(mockListRelatedSeries).toHaveBeenCalledWith({
      limit: 4,
      locale: "en",
      seriesId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      surface: ClientSurface.WEB,
      tenant: { tenantId: "TENANT_001" },
      token: "",
    });
    expect(
      result.ok && result.value.series.map((item) => item.publicId)
    ).toEqual(["SERIES_2", "SERIES_3"]);
    expect(result.ok && result.value.nextToken).toBe("next-token");
  });

  /**
   * The section hangs under a series that was published when the page read it,
   * so a `not_found` here means it stopped being published in between. An empty
   * strip is that answer; a failure would replace the section with a message
   * about a series the reader is still looking at.
   */
  it("answers a series that is gone as an empty page rather than a failure", async () => {
    mockListRelatedSeries.mockRejectedValueOnce(
      new ConnectError("series not found", Code.NotFound)
    );

    await expect(
      listRelatedSeries("TENANT_001", {
        locale: "en",
        seriesId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        seriesPublicId: "SERIES_1",
      })
    ).resolves.toEqual({
      ok: true,
      value: { nextToken: "", previousToken: "", series: [] },
    });
  });

  it("answers a failed read as a value instead of throwing", async () => {
    mockListRelatedSeries.mockRejectedValueOnce(
      new ConnectError("connect ECONNREFUSED", Code.Unavailable)
    );

    await expect(
      listRelatedSeries("TENANT_001", {
        locale: "en",
        seriesId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        seriesPublicId: "SERIES_1",
      })
    ).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });
});

/** A body `GetEpisodeDetail` answers with, its pages out of order. */
const renewedBodyResponse = (access: EpisodeAccess) => ({
  access,
  episode: { price: 500, publicId: "EP_010", title: "Episode 10" },
  images: [
    {
      displayOrder: 2,
      id: "img_2",
      imageUrl: "/images/episodes/img_2?t=fresh",
    },
    {
      displayOrder: 1,
      id: "img_1",
      imageUrl: "/images/episodes/img_1?t=fresh",
    },
  ],
  series: { publicId: "SERIES_001", title: "Series Title" },
});

describe("catalog.renewEpisodeImageUrls", () => {
  const input = {
    accessToken: "session-token",
    episodePublicId: "EP_010",
    locale: "en" as const,
    seriesPublicId: "SERIES_001",
    tenantId: "TENANT_001",
  };

  beforeEach(() => {
    mockGetEpisodeDetail.mockReset();
    mockCacheTag.mockReset();
  });

  it("reads an entitled body's URLs again with the reader's bearer, past the cache", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce(
      renewedBodyResponse(EpisodeAccess.ENTITLED)
    );

    await expect(renewEpisodeImageUrls(input)).resolves.toEqual({
      img_1: "/images/episodes/img_1?t=fresh",
      img_2: "/images/episodes/img_2?t=fresh",
    });
    expect(mockGetEpisodeDetail).toHaveBeenCalledWith(
      {
        locale: "en",
        publicId: "EP_010",
        surface: ClientSurface.WEB,
        tenant: { tenantId: "TENANT_001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).not.toHaveBeenCalled();
  });

  it("reads a free body's URLs again", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce(
      renewedBodyResponse(EpisodeAccess.FREE)
    );

    await expect(renewEpisodeImageUrls(input)).resolves.toEqual({
      img_1: "/images/episodes/img_1?t=fresh",
      img_2: "/images/episodes/img_2?t=fresh",
    });
  });

  // Listed from the enum, so a state added to it is covered without a case of
  // its own.
  it.each(
    EpisodeAccessSchema.values.filter(
      ({ number }) =>
        number !== EpisodeAccess.FREE && number !== EpisodeAccess.ENTITLED
    )
  )("answers no URL for a paid body read as $localName", async ({ number }) => {
    mockGetEpisodeDetail.mockResolvedValueOnce(renewedBodyResponse(number));

    await expect(renewEpisodeImageUrls(input)).resolves.toEqual({});
  });

  it("answers no URL for a reader with no session, without asking", async () => {
    await expect(
      renewEpisodeImageUrls({ ...input, accessToken: "" })
    ).resolves.toEqual({});
    expect(mockGetEpisodeDetail).not.toHaveBeenCalled();
  });

  it("answers no URL for an episode of another series", async () => {
    mockGetEpisodeDetail.mockResolvedValueOnce({
      ...renewedBodyResponse(EpisodeAccess.ENTITLED),
      series: { publicId: "SERIES_OTHER", title: "Another Series" },
    });

    await expect(renewEpisodeImageUrls(input)).resolves.toEqual({});
  });

  it.each([
    { code: Code.Unauthenticated, name: "Unauthenticated" },
    { code: Code.PermissionDenied, name: "PermissionDenied" },
    { code: Code.NotFound, name: "NotFound" },
  ])("answers no URL when the read is refused as $name", async ({ code }) => {
    mockGetEpisodeDetail.mockRejectedValueOnce(
      new ConnectError("refused", code)
    );

    await expect(renewEpisodeImageUrls(input)).resolves.toEqual({});
  });

  it("lets a failure nothing explains reach the caller", async () => {
    mockGetEpisodeDetail.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(renewEpisodeImageUrls(input)).rejects.toThrow("boom");
  });
});
