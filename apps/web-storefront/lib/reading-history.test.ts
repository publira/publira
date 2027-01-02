import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import {
  ClientSurface,
  SeriesAgeRating,
} from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearMyReadingHistory,
  deleteMyReadingHistoryEntry,
  listMyEpisodeReads,
  listMyEpisodesInProgress,
} from "./reading-history";

const {
  mockClearMyReadingHistory,
  mockDeleteMyReadingHistoryEntry,
  mockListMyEpisodeReads,
  mockListMyRecentSeries,
  mockResolveAccessToken,
} = vi.hoisted(() => ({
  mockClearMyReadingHistory: vi.fn(),
  mockDeleteMyReadingHistoryEntry: vi.fn(),
  mockListMyEpisodeReads: vi.fn(),
  mockListMyRecentSeries: vi.fn(),
  mockResolveAccessToken: vi.fn(),
}));

vi.mock("./api-client", () => ({
  apiClient: {
    episodeRead: {
      clearMyReadingHistory: mockClearMyReadingHistory,
      deleteMyReadingHistoryEntry: mockDeleteMyReadingHistoryEntry,
      listMyEpisodeReads: mockListMyEpisodeReads,
      listMyRecentSeries: mockListMyRecentSeries,
    },
  },
  buildSessionHeaders: (accessToken: string) => ({
    Authorization: `Bearer ${accessToken}`,
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCESS_TOKEN = "session-token";

const read = {
  episode: {
    id: "e0000000-0000-4000-8000-000000000002",
    orderIndex: 2,
    publicId: "EPISODE_002",
    title: "The second night",
  },
  readAt: "2026-09-08T01:02:03Z",
  series: { publicId: "SERIES_001", title: "A long night" },
};

const eyeCatch = (url: string) => [
  {
    url,
    contentType: "image/webp",
    fileSizeBytes: 4096n,
    height: 160,
    label: "square 160",
    variantType: "square",
    width: 160,
  },
];

describe("listMyEpisodeReads", () => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue(ACCESS_TOKEN);
    mockListMyEpisodeReads.mockResolvedValue({
      nextToken: "next",
      previousToken: "",
      reads: [read],
    });
  });

  it("answers the episodes the reader has finished", async () => {
    await expect(
      listMyEpisodeReads(TENANT_ID, { locale: "en" })
    ).resolves.toEqual({
      nextToken: "next",
      ok: true,
      previousToken: "",
      reads: [{ ...read, eyeCatchImageVariants: undefined }],
    });
    expect(mockListMyEpisodeReads).toHaveBeenCalledWith(
      {
        limit: 20,
        locale: "en",
        surface: ClientSurface.WEB,
        tenant: { tenantId: TENANT_ID },
        token: "",
      },
      { Authorization: "Bearer session-token" }
    );
  });

  it("draws each episode's own eye-catch, and its series' where it has none", async () => {
    const seriesCover = eyeCatch("/images/series/SERIES_001/square/160");

    const episodeCover = eyeCatch(
      "/images/episode-eye-catches/EPISODE_002/square/160"
    );

    mockListMyEpisodeReads.mockResolvedValue({
      nextToken: "",
      previousToken: "",
      reads: [
        {
          ...read,
          episode: { ...read.episode, eyeCatchImageVariants: episodeCover },
          series: { ...read.series, eyeCatchImageVariants: seriesCover },
        },
        {
          ...read,
          episode: {
            ...read.episode,
            eyeCatchImageVariants: [],
            publicId: "EPISODE_001",
          },
          series: { ...read.series, eyeCatchImageVariants: seriesCover },
        },
      ],
    });

    const result = await listMyEpisodeReads(TENANT_ID, { locale: "en" });

    expect(
      result.reads.map(({ episode, eyeCatchImageVariants }) => ({
        episodeId: episode.publicId,
        eyeCatchImageVariants,
      }))
    ).toEqual([
      { episodeId: "EPISODE_002", eyeCatchImageVariants: episodeCover },
      { episodeId: "EPISODE_001", eyeCatchImageVariants: seriesCover },
    ]);
  });

  it("carries a rated series' age rating, and none for an all-ages one", async () => {
    mockListMyEpisodeReads.mockResolvedValue({
      nextToken: "",
      previousToken: "",
      reads: [
        {
          ...read,
          series: { ...read.series, ageRating: SeriesAgeRating.R18 },
        },
        {
          ...read,
          episode: { ...read.episode, publicId: "EPISODE_001" },
          series: { ...read.series, ageRating: SeriesAgeRating.ALL },
        },
      ],
    });

    const result = await listMyEpisodeReads(TENANT_ID, { locale: "en" });

    expect(result.reads.map(({ series }) => series)).toEqual([
      { ageRating: "r18", publicId: "SERIES_001", title: "A long night" },
      { publicId: "SERIES_001", title: "A long night" },
    ]);
  });

  it("passes the page token on", async () => {
    await listMyEpisodeReads(TENANT_ID, { limit: 5, locale: "en", token: "t" });

    expect(mockListMyEpisodeReads).toHaveBeenCalledWith(
      {
        limit: 5,
        locale: "en",
        surface: ClientSurface.WEB,
        tenant: { tenantId: TENANT_ID },
        token: "t",
      },
      { Authorization: "Bearer session-token" }
    );
  });

  it("asks a reader with no session to sign in rather than showing an empty history", async () => {
    mockResolveAccessToken.mockResolvedValue("");

    await expect(
      listMyEpisodeReads(TENANT_ID, { locale: "en" })
    ).resolves.toMatchObject({ ok: false, reads: [], requiresSignIn: true });
    expect(mockListMyEpisodeReads).not.toHaveBeenCalled();
  });

  it("asks a reader whose session the API rejected to sign in again", async () => {
    mockListMyEpisodeReads.mockRejectedValue(
      new ConnectError("invalid session", Code.Unauthenticated)
    );

    await expect(
      listMyEpisodeReads(TENANT_ID, { locale: "en" })
    ).resolves.toMatchObject({ ok: false, requiresSignIn: true });
  });

  it("reports a refused read as a message the section can show", async () => {
    mockListMyEpisodeReads.mockRejectedValue(
      new ConnectError("nope", Code.PermissionDenied)
    );

    await expect(
      listMyEpisodeReads(TENANT_ID, { locale: "en" })
    ).resolves.toMatchObject({ ok: false, requiresSignIn: false });
  });

  it("lets a failure it cannot explain reach the boundary", async () => {
    mockListMyEpisodeReads.mockRejectedValue(
      new ConnectError("boom", Code.Internal)
    );

    await expect(
      listMyEpisodeReads(TENANT_ID, { locale: "en" })
    ).rejects.toThrow("boom");
  });
});

describe("listMyEpisodesInProgress", () => {
  const { episode, series } = read;

  const position = {
    episodeId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    pageCount: 12,
    pageIndex: 3,
    updatedAt: "2026-09-08T01:02:03Z",
  };

  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue(ACCESS_TOKEN);
    mockListMyRecentSeries.mockReset();
    mockListMyRecentSeries.mockResolvedValue({
      series: [{ episode, position, series }],
    });
  });

  it("answers an opened episode with the page it reopens on, counted from 1", async () => {
    await expect(
      listMyEpisodesInProgress(TENANT_ID, { locale: "en" })
    ).resolves.toEqual({
      episodes: [
        {
          episode,
          series,
          eyeCatchImageVariants: undefined,
          pageCount: 12,
          pageNumber: 4,
        },
      ],
      ok: true,
    });
    expect(mockListMyRecentSeries).toHaveBeenCalledWith(
      {
        limit: 100,
        locale: "en",
        surface: ClientSurface.WEB,
        tenant: { tenantId: TENANT_ID },
        token: "",
      },
      { Authorization: "Bearer session-token" }
    );
  });

  it("counts an episode left on its first page as opened", async () => {
    mockListMyRecentSeries.mockResolvedValue({
      series: [{ episode, series, position: { ...position, pageIndex: 0 } }],
    });

    await expect(
      listMyEpisodesInProgress(TENANT_ID, { locale: "en" })
    ).resolves.toMatchObject({ episodes: [{ pageNumber: 1 }] });
  });

  it("leaves out a next episode the reader has never opened", async () => {
    mockListMyRecentSeries.mockResolvedValue({
      series: [{ episode, series }],
    });

    await expect(
      listMyEpisodesInProgress(TENANT_ID, { locale: "en" })
    ).resolves.toEqual({ episodes: [], ok: true });
  });

  it("carries a rated series' age rating", async () => {
    mockListMyRecentSeries.mockResolvedValue({
      series: [
        {
          episode,
          position,
          series: { ...series, ageRating: SeriesAgeRating.R18 },
        },
      ],
    });

    await expect(
      listMyEpisodesInProgress(TENANT_ID, { locale: "en" })
    ).resolves.toMatchObject({ episodes: [{ series: { ageRating: "r18" } }] });
  });

  it("asks the API nothing for a reader with no session", async () => {
    mockResolveAccessToken.mockResolvedValue("");

    await expect(
      listMyEpisodesInProgress(TENANT_ID, { locale: "en" })
    ).resolves.toEqual({ episodes: [], ok: true });
    expect(mockListMyRecentSeries).not.toHaveBeenCalled();
  });

  it("answers an empty list for a session the API rejected", async () => {
    mockListMyRecentSeries.mockRejectedValue(
      new ConnectError("invalid session", Code.Unauthenticated)
    );

    await expect(
      listMyEpisodesInProgress(TENANT_ID, { locale: "en" })
    ).resolves.toEqual({ episodes: [], ok: true });
  });

  it("reports a refused read as a message the section can show", async () => {
    mockListMyRecentSeries.mockRejectedValue(
      new ConnectError("nope", Code.PermissionDenied)
    );

    await expect(
      listMyEpisodesInProgress(TENANT_ID, { locale: "en" })
    ).resolves.toMatchObject({ ok: false });
  });

  it("lets a failure it cannot explain reach the boundary", async () => {
    mockListMyRecentSeries.mockRejectedValue(
      new ConnectError("boom", Code.Internal)
    );

    await expect(
      listMyEpisodesInProgress(TENANT_ID, { locale: "en" })
    ).rejects.toThrow("boom");
  });
});

const EPISODE_ID = "e0000000-0000-4000-8000-000000000002";

describe.each([
  {
    call: () =>
      deleteMyReadingHistoryEntry({
        episodeId: EPISODE_ID,
        locale: "en",
        tenantId: TENANT_ID,
      }),
    failed:
      "Could not remove the episode from your reading history. Please try again later.",
    name: "deleteMyReadingHistoryEntry",
    request: { episodeId: EPISODE_ID, tenant: { tenantId: TENANT_ID } },
    rpc: mockDeleteMyReadingHistoryEntry,
  },
  {
    call: () => clearMyReadingHistory({ locale: "en", tenantId: TENANT_ID }),
    failed: "Could not clear your reading history. Please try again later.",
    name: "clearMyReadingHistory",
    request: { tenant: { tenantId: TENANT_ID } },
    rpc: mockClearMyReadingHistory,
  },
])("$name", ({ call, failed, request, rpc }) => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue(ACCESS_TOKEN);
    rpc.mockResolvedValue({});
  });

  it("removes it as the signed-in reader", async () => {
    await expect(call()).resolves.toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith(request, {
      Authorization: "Bearer session-token",
    });
  });

  it("asks a signed-out reader to sign in without calling the API", async () => {
    mockResolveAccessToken.mockResolvedValue(null);

    await expect(call()).resolves.toMatchObject({ ok: false });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("throws a rejected session for the Action to handle", async () => {
    rpc.mockRejectedValue(new ConnectError("ended", Code.Unauthenticated));

    await expect(call()).rejects.toThrow("ended");
  });

  it("throws an agreement the reader owes for the Action to handle", async () => {
    rpc.mockRejectedValue(
      new ConnectError("agree first", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "LEGAL_PAGE_AGREEMENT_REQUIRED" },
        },
      ])
    );

    await expect(call()).rejects.toThrow("agree first");
  });

  it("says what could not be done when the API refuses", async () => {
    rpc.mockRejectedValue(new ConnectError("refused", Code.FailedPrecondition));

    await expect(call()).resolves.toEqual({ message: failed, ok: false });
  });

  it("does not swallow a failure it cannot classify", async () => {
    rpc.mockRejectedValue(new ConnectError("broken", Code.Internal));

    await expect(call()).rejects.toThrow("broken");
  });
});
