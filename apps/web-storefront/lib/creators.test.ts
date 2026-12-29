import { Code, ConnectError } from "@publira/api-client/errors";
import { ClientSurface } from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { creatorsCacheTag } from "./catalog";
import {
  getPublishedCreatorDetail,
  listPublishedCreators,
  searchPublishedCreators,
} from "./creators";

const {
  mockCacheTag,
  mockGetPublishedCreatorDetail,
  mockListPublishedCreators,
  mockSearchPublishedCreators,
} = vi.hoisted(() => ({
  mockCacheTag: vi.fn(),
  mockGetPublishedCreatorDetail: vi.fn(),
  mockListPublishedCreators: vi.fn(),
  mockSearchPublishedCreators: vi.fn(),
}));

vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: mockCacheTag }));

vi.mock("./api-client", () => ({
  apiClient: {
    catalog: {
      getPublishedCreatorDetail: mockGetPublishedCreatorDetail,
      listPublishedCreators: mockListPublishedCreators,
      searchPublishedCreators: mockSearchPublishedCreators,
    },
  },
}));

describe("listPublishedCreators", () => {
  beforeEach(() => {
    mockListPublishedCreators.mockReset();
  });

  it("maps the published authors and the cursor tokens", async () => {
    mockListPublishedCreators.mockResolvedValueOnce({
      creators: [
        {
          iconImageUrl: "/images/creators/creator-yamada",
          name: "Jane Doe",
          publicId: "CREATOR_YAMADA",
          publishedSeriesCount: 2,
        },
        {
          iconImageUrl: "",
          name: "John Smith",
          publicId: "CREATOR_SUZUKI",
          publishedSeriesCount: 1,
        },
      ],
      nextToken: "NEXT",
      previousToken: "PREV",
    });

    const result = await listPublishedCreators(" TENANT_1 ", {
      limit: 12,
      locale: "en",
      token: "abc",
    });

    expect(mockListPublishedCreators).toHaveBeenCalledWith({
      limit: 12,
      surface: ClientSurface.WEB,
      tenant: { tenantId: "TENANT_1" },
      token: "abc",
    });
    expect(result).toEqual({
      ok: true,
      value: {
        creators: [
          {
            iconImageUrl: "/images/creators/creator-yamada",
            id: "CREATOR_YAMADA",
            name: "Jane Doe",
            seriesCount: 2,
          },
          {
            iconImageUrl: "",
            id: "CREATOR_SUZUKI",
            name: "John Smith",
            seriesCount: 1,
          },
        ],
        nextToken: "NEXT",
        previousToken: "PREV",
      },
    });
  });

  it("asks for the first page of 20 when no token is given", async () => {
    mockListPublishedCreators.mockResolvedValueOnce({
      creators: [],
      nextToken: "",
      previousToken: "",
    });

    await listPublishedCreators("TENANT_1", { locale: "en" });

    expect(mockListPublishedCreators).toHaveBeenCalledWith({
      limit: 20,
      surface: ClientSurface.WEB,
      tenant: { tenantId: "TENANT_1" },
      token: "",
    });
    expect(mockCacheTag.mock.calls).toEqual([["tenant:TENANT_1:creators"]]);
  });

  it("answers a failed read as a value instead of throwing", async () => {
    mockListPublishedCreators.mockRejectedValueOnce(
      new ConnectError("connect ECONNREFUSED", Code.Unavailable)
    );

    await expect(
      listPublishedCreators("TENANT_1", { locale: "en" })
    ).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });
});

describe("searchPublishedCreators", () => {
  it("carries the Author tag and the tag a publish drops", async () => {
    mockSearchPublishedCreators.mockResolvedValueOnce({});

    await searchPublishedCreators(" TENANT_1 ", {
      locale: "en",
      query: "Creator",
    });

    expect(mockCacheTag.mock.calls).toEqual([
      ["tenant:TENANT_1:creators"],
      ["tenant:TENANT_1:series:list"],
    ]);
  });
});

describe("getPublishedCreatorDetail", () => {
  beforeEach(() => {
    mockGetPublishedCreatorDetail.mockReset();
  });

  it("maps the author and one page of their series", async () => {
    mockGetPublishedCreatorDetail.mockResolvedValueOnce({
      creator: {
        iconImageUrl: "/images/creators/creator-a",
        id: "CREATOR_A_ID",
        name: "Creator A",
        profileText: "Creator A profile",
        publicId: "CREATOR_A",
        publishedSeriesCount: 3,
      },
      nextToken: "NEXT_SERIES",
      previousToken: "",
      series: [
        {
          creators: [{ name: "Creator A", publicId: "CREATOR_A" }],
          eyeCatchImageVariants: [
            {
              contentType: "image/webp",
              fileSizeBytes: 1024n,
              height: 1600,
              label: "portrait_1200w",
              url: "/images/series/series-1/portrait/1200",
              variantType: "portrait",
              width: 1200,
            },
          ],
          publicId: "SERIES_1",
          title: "Series 1",
        },
        { publicId: "SERIES_2", title: "Series 2" },
      ],
    });

    const result = await getPublishedCreatorDetail(
      " TENANT_1 ",
      " CREATOR_A ",
      {
        limit: 12,
        locale: "en",
        token: "",
      }
    );

    expect(mockGetPublishedCreatorDetail).toHaveBeenCalledWith({
      limit: 12,
      locale: "en",
      publicId: "CREATOR_A",
      surface: ClientSurface.WEB,
      tenant: { tenantId: "TENANT_1" },
      token: "",
    });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      creatorsCacheTag("TENANT_1")
    );
    expect(result).toEqual({
      ok: true,
      value: {
        iconImageUrl: "/images/creators/creator-a",
        id: "CREATOR_A",
        internalId: "CREATOR_A_ID",
        name: "Creator A",
        nextToken: "NEXT_SERIES",
        previousToken: "",
        profileText: "Creator A profile",
        // The shelf on the creator page draws covers and creators, so the
        // mapper hands back the whole series item rather than a name and an id.
        series: [
          {
            credits: [
              { name: "Creator A", publicId: "CREATOR_A", roleName: "" },
            ],
            eyeCatchImageVariants: [
              {
                contentType: "image/webp",
                fileSizeBytes: 1024n,
                height: 1600,
                label: "portrait_1200w",
                url: "/images/series/series-1/portrait/1200",
                variantType: "portrait",
                width: 1200,
              },
            ],
            freeEpisodeCount: 0,
            labelName: "",
            labelPublicId: "",
            publicId: "SERIES_1",
            title: "Series 1",
          },
          {
            credits: [],
            freeEpisodeCount: 0,
            labelName: "",
            labelPublicId: "",
            publicId: "SERIES_2",
            title: "Series 2",
          },
        ],
        seriesCount: 3,
      },
    });
  });

  it("drops a series that has no public ID", async () => {
    mockGetPublishedCreatorDetail.mockResolvedValueOnce({
      creator: {
        iconImageUrl: "",
        name: "Creator A",
        profileText: "",
        publicId: "CREATOR_A",
        publishedSeriesCount: 1,
      },
      nextToken: "",
      previousToken: "",
      series: [
        { publicId: "  ", title: "Missing entry" },
        { publicId: "SERIES_1", title: " Series 1 " },
      ],
    });

    const result = await getPublishedCreatorDetail("TENANT_1", "CREATOR_A", {
      locale: "en",
    });

    expect(
      result.ok && result.value?.series.map((series) => series.publicId)
    ).toEqual(["SERIES_1"]);
  });

  it("answers null when the response carries no author", async () => {
    mockGetPublishedCreatorDetail.mockResolvedValueOnce({
      creator: undefined,
      nextToken: "",
      previousToken: "",
      series: [],
    });

    await expect(
      getPublishedCreatorDetail("TENANT_1", "CREATOR_A", { locale: "en" })
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("answers null for an author the API does not find", async () => {
    mockGetPublishedCreatorDetail.mockRejectedValueOnce(
      new ConnectError("creator not found", Code.NotFound)
    );

    await expect(
      getPublishedCreatorDetail("TENANT_1", "UNKNOWN_CREATOR", { locale: "en" })
    ).resolves.toEqual({ ok: true, value: null });
  });

  // Another tenant's creator comes back as permission_denied, not not_found.
  it("answers null for an author the API refuses to serve", async () => {
    mockGetPublishedCreatorDetail.mockRejectedValueOnce(
      new ConnectError("creator is not published", Code.PermissionDenied)
    );

    await expect(
      getPublishedCreatorDetail("TENANT_1", "CREATOR_A", { locale: "en" })
    ).resolves.toEqual({ ok: true, value: null });
  });

  it("answers a failed read as a value instead of throwing", async () => {
    mockGetPublishedCreatorDetail.mockRejectedValueOnce(
      new ConnectError("connect ECONNREFUSED", Code.Unavailable)
    );

    await expect(
      getPublishedCreatorDetail("TENANT_1", "CREATOR_A", { locale: "en" })
    ).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });
});
