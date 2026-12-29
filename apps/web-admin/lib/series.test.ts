import {
  CommentMode,
  ReadingDirection,
  SeriesAgeRating,
  SeriesStatus,
  SurfaceAvailability,
} from "@publira/api-client/admin/types";
import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type * as SeriesModule from "./series";
import type { updateSeries as UpdateSeries } from "./series";

const { mockVerifyAdminPageSession, mockVerifyAdminSession } = vi.hoisted(
  () => ({
    mockVerifyAdminPageSession: vi.fn(() =>
      Promise.resolve({ locale: "en" as const, tenantId: "TENANT001" })
    ),
    mockVerifyAdminSession: vi.fn(),
  })
);

vi.mock("./admin-page-session", () => ({
  verifyAdminPageSession: mockVerifyAdminPageSession,
}));

vi.mock("./auth-session", () => ({
  verifyAdminSession: mockVerifyAdminSession,
}));

const {
  mockCacheLife,
  mockCacheTag,
  mockCreateSeries,
  mockDeleteSeries,
  mockDeleteSeriesEyeCatchImage,
  mockDeleteSeriesTranslation,
  mockGetAccessToken,
  mockGetSeries,
  mockListSeries,
  mockUpdateSeries,
  mockUploadSeriesEyeCatchAspectImage,
  mockUploadSeriesEyeCatchImage,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCreateSeries: vi.fn(),
  mockDeleteSeries: vi.fn(),
  mockDeleteSeriesEyeCatchImage: vi.fn(),
  mockDeleteSeriesTranslation: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetSeries: vi.fn(),
  mockListSeries: vi.fn(),
  mockUpdateSeries: vi.fn(),
  mockUploadSeriesEyeCatchAspectImage: vi.fn(),
  mockUploadSeriesEyeCatchImage: vi.fn(),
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
    series: {
      createSeries: mockCreateSeries,
      deleteSeries: mockDeleteSeries,
      deleteSeriesEyeCatchImage: mockDeleteSeriesEyeCatchImage,
      deleteSeriesTranslation: mockDeleteSeriesTranslation,
      getSeries: mockGetSeries,
      listSeries: mockListSeries,
      updateSeries: mockUpdateSeries,
      uploadSeriesEyeCatchAspectImage: mockUploadSeriesEyeCatchAspectImage,
      uploadSeriesEyeCatchImage: mockUploadSeriesEyeCatchImage,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

describe("listSeries", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("passes the cursor token and the limit through and returns the tokens of the response", async () => {
    mockListSeries.mockResolvedValue({
      nextToken: "next-page",
      previousToken: "previous-page",
      series: [],
    });

    const { listSeries } = await import("./series");
    const result = await listSeries({ limit: 20, token: "current-page" });

    expect(mockListSeries).toHaveBeenCalledWith(
      {
        limit: 20,
        tenant: { tenantId: "TENANT001" },
        token: "current-page",
      },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(result).toMatchObject({
      nextToken: "next-page",
      ok: true,
      previousToken: "previous-page",
    });
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("fetches the first page with an empty token", async () => {
    mockListSeries.mockResolvedValue({ series: [] });

    const { listSeries } = await import("./series");
    const result = await listSeries({});

    expect(mockListSeries).toHaveBeenCalledWith(
      {
        limit: 20,
        tenant: { tenantId: "TENANT001" },
        token: "",
      },
      { headers: { Authorization: "Bearer service-token" } }
    );
    // A response that names no token still answers with empty strings, so the
    // caller never has to branch on their absence.
    expect(result).toMatchObject({
      nextToken: "",
      ok: true,
      previousToken: "",
    });
  });

  it("sends selected classification filters as API enums", async () => {
    mockListSeries.mockResolvedValue({ series: [] });

    const { listSeries } = await import("./series");
    await listSeries({ ageRating: "r15", status: "completed" });

    expect(mockListSeries).toHaveBeenCalledWith(
      {
        ageRating: SeriesAgeRating.R15,
        limit: 20,
        status: SeriesStatus.COMPLETED,
        tenant: { tenantId: "TENANT001" },
        token: "",
      },
      { headers: { Authorization: "Bearer service-token" } }
    );
  });

  it("sends a search query as it was given", async () => {
    mockListSeries.mockResolvedValue({ series: [] });

    const { listSeries } = await import("./series");
    await listSeries({ query: "Moonlit Harbor" });

    expect(mockListSeries).toHaveBeenCalledWith(
      {
        limit: 20,
        query: "Moonlit Harbor",
        tenant: { tenantId: "TENANT001" },
        token: "",
      },
      { headers: { Authorization: "Bearer service-token" } }
    );
  });

  it("returns the keyset order of the server without re-sorting it", async () => {
    mockListSeries.mockResolvedValue({
      series: [
        { creators: [], publicId: "SERIES002", synopsis: "", title: "Zulu" },
        { creators: [], publicId: "SERIES001", synopsis: "", title: "Alpha" },
      ],
    });

    const { listSeries } = await import("./series");
    const result = await listSeries({});

    expect(result.series.map((item) => item.publicId)).toEqual([
      "SERIES002",
      "SERIES001",
    ]);
  });

  it("returns a result with no token when the fetch fails", async () => {
    mockListSeries.mockRejectedValue(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { listSeries } = await import("./series");
    const result = await listSeries({ token: "current-page" });

    expect(result).toMatchObject({
      nextToken: "",
      ok: false,
      previousToken: "",
      series: [],
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("files the page under the tenant series list tag and the one publira server drops", async () => {
    mockListSeries.mockResolvedValue({ series: [] });

    const { listSeries, seriesListCacheTag } = await import("./series");
    await listSeries({});

    expect(mockCacheTag).toHaveBeenCalledWith(seriesListCacheTag("TENANT001"));
    // An API key's series write reaches the list through this one.
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:series:list");
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListSeries.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { listSeries } = await import("./series");

    await expect(listSeries({ token: "current-page" })).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("listAllSeries", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("follows the cursor past the hundredth entry and returns them in title order", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      creators: [],
      publicId: `SERIES${String(index + 1).padStart(3, "0")}`,
      synopsis: "",
      title: `Series ${String(index + 1).padStart(3, "0")}`,
    }));

    mockListSeries
      .mockResolvedValueOnce({
        nextToken: "page-2",
        series: firstPage,
      })
      .mockResolvedValueOnce({
        nextToken: "",
        series: [
          { creators: [], publicId: "SERIES101", synopsis: "", title: "Zulu" },
          { creators: [], publicId: "SERIES102", synopsis: "", title: "Alpha" },
        ],
      });

    const { listAllSeries } = await import("./series");
    const result = await listAllSeries();

    expect(mockListSeries).toHaveBeenNthCalledWith(
      1,
      {
        limit: 100,
        tenant: { tenantId: "TENANT001" },
        token: "",
      },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.series).toHaveLength(102);
    expect(result.series.some((item) => item.publicId === "SERIES101")).toBe(
      true
    );

    const aIndex = result.series.findIndex(
      (item) => item.publicId === "SERIES102"
    );

    const nuIndex = result.series.findIndex(
      (item) => item.publicId === "SERIES101"
    );

    expect(aIndex).toBeGreaterThanOrEqual(0);
    expect(nuIndex).toBeGreaterThan(aIndex);
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("returns no partial result when nextToken repeats itself", async () => {
    mockListSeries
      .mockResolvedValueOnce({
        nextToken: "page-2",
        series: [
          { creators: [], publicId: "SERIES001", synopsis: "", title: "A" },
        ],
      })
      .mockResolvedValueOnce({
        nextToken: "page-2",
        series: [
          { creators: [], publicId: "SERIES002", synopsis: "", title: "B" },
        ],
      });

    const { listAllSeries } = await import("./series");
    const result = await listAllSeries();

    expect(result).toMatchObject({
      ok: false,
      series: [],
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("returns no list when a page fails to load", async () => {
    mockListSeries.mockRejectedValue(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { listAllSeries } = await import("./series");
    const result = await listAllSeries();

    expect(result).toMatchObject({
      ok: false,
      series: [],
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("files the picker options under the tenant series list tag and the one publira server drops", async () => {
    mockListSeries.mockResolvedValue({ nextToken: "", series: [] });

    const { listAllSeries, seriesListCacheTag } = await import("./series");
    await listAllSeries();

    expect(mockCacheTag).toHaveBeenCalledWith(seriesListCacheTag("TENANT001"));
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:series:list");
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListSeries.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { listAllSeries } = await import("./series");

    await expect(listAllSeries()).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("the classification a series carries", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads the stored enums back as the values the form posts", async () => {
    mockListSeries.mockResolvedValue({
      series: [
        {
          ageRating: SeriesAgeRating.R18,
          genres: [
            {
              id: "GENRE001",
              name: "Fantasy",
              publicId: "GENRE001_PUBLIC",
              slug: "fantasy",
            },
            { id: "", name: "", publicId: "", slug: "" },
          ],
          publicId: "SERIES001",
          scheduleWeekdays: [1, 4],
          status: SeriesStatus.HIATUS,
          synopsis: "A synopsis",
          tags: [
            { name: "seaside", slug: "seaside" },
            { name: " ", slug: "" },
          ],
          title: "Series title",
        },
      ],
    });

    const { listSeries } = await import("./series");
    const result = await listSeries({});

    expect(result.series[0]).toMatchObject({
      ageRating: "r18",
      genreIds: ["GENRE001"],
      scheduleWeekdays: [1, 4],
      status: "hiatus",
      tagNames: ["seaside"],
    });
  });

  // Unspecified is the column default rather than a missing value, so the form
  // opens on the same state a save that named no status would have written.
  it("reads an unspecified status and rating back as the column defaults", async () => {
    mockListSeries.mockResolvedValue({
      series: [
        {
          ageRating: SeriesAgeRating.UNSPECIFIED,
          publicId: "SERIES001",
          status: SeriesStatus.UNSPECIFIED,
          synopsis: "A synopsis",
          title: "Series title",
        },
      ],
    });

    const { listSeries } = await import("./series");
    const result = await listSeries({});

    expect(result.series[0]).toMatchObject({
      ageRating: "all",
      genreIds: [],
      scheduleWeekdays: [],
      status: "ongoing",
      tagNames: [],
    });
  });

  it("sends the classification the save states", async () => {
    mockUpdateSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "" },
    });

    const { updateSeries } = await import("./series");
    await updateSeries(
      {
        ageRating: "r15",
        commentMode: "",
        creatorCredits: [],
        genreIds: ["GENRE001"],
        id: "SERIES001-ID",
        isPublished: true,
        labelId: "LABEL001",
        readingDirection: "rtl",
        readingPeriodHours: 24,
        scheduleWeekdays: [2],
        spreadStartIndex: 1,
        status: "completed",
        synopsis: "A synopsis",
        tagNames: ["seaside"],
        tenantId: "TENANT001",
        title: "Series title",
      },
      "en"
    );

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        ageRating: SeriesAgeRating.R15,
        genreIds: ["GENRE001"],
        status: SeriesStatus.COMPLETED,
        tagNames: ["seaside"],
        weeklySchedule: { weekdays: [2] },
      }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  // A save that states none of the listing fields leaves each one absent, which
  // is what keeps the values stored.
  it("sends no listing field the save leaves out", async () => {
    mockUpdateSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "" },
    });

    const { updateSeries } = await import("./series");
    await updateSeries(
      {
        creatorCredits: [],
        genreIds: [],
        id: "SERIES001-ID",
        isPublished: true,
        labelId: "LABEL001",
        tagNames: [],
        tenantId: "TENANT001",
        title: "Series title",
      },
      "en"
    );

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        ageRating: undefined,
        bundleDiscountPercent: undefined,
        commentMode: undefined,
        readingDirection: undefined,
        readingPeriodHours: undefined,
        spreadStartIndex: undefined,
        status: undefined,
        synopsis: undefined,
        weeklySchedule: undefined,
      }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });
});

describe("the bundle discount a series takes off the rest of it", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads the discount back beside the series, and none when it states none", async () => {
    mockListSeries.mockResolvedValue({
      series: [
        {
          bundleDiscountPercent: 20,
          publicId: "SERIES001",
          synopsis: "A synopsis",
          title: "Series title",
        },
        { publicId: "SERIES002", synopsis: "A synopsis", title: "Series two" },
      ],
    });

    const { listSeries } = await import("./series");
    const result = await listSeries({});

    expect(result.series.map((series) => series.bundleDiscountPercent)).toEqual(
      [20, 0]
    );
  });

  // Zero is sent rather than left out: it is what takes a discount off again.
  it.each([15, 0])(
    "sends a discount of %i the save states",
    async (percent) => {
      mockUpdateSeries.mockResolvedValue({
        series: { publicId: "SERIES001", synopsis: "", title: "" },
      });

      const { updateSeries } = await import("./series");
      await updateSeries(
        {
          bundleDiscountPercent: percent,
          creatorCredits: [],
          genreIds: [],
          id: "SERIES001-ID",
          isPublished: true,
          labelId: "LABEL001",
          tagNames: [],
          tenantId: "TENANT001",
          title: "Series title",
        },
        "en"
      );

      expect(mockUpdateSeries).toHaveBeenCalledWith(
        expect.objectContaining({ bundleDiscountPercent: percent }),
        { headers: { Authorization: "Bearer session-token" } }
      );
    }
  );
});

/**
 * `series_listings.comment_mode` is the mode one series publishes comments
 * under instead of its tenant's, and NULL — `COMMENT_MODE_UNSPECIFIED` over
 * the wire — is the series stating none and following the tenant.
 */
describe("the comment mode a series states", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads the series' own mode back beside the series", async () => {
    mockGetSeries.mockResolvedValue({
      commentMode: CommentMode.APPROVAL_REQUIRED,
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toMatchObject({
      commentMode: "approval_required",
      ok: true,
    });
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  // The form offers "follow the tenant" as one of its options, so unspecified
  // has to arrive as that choice rather than as a mode of the series' own.
  it("reads an unspecified mode back as following the tenant", async () => {
    mockGetSeries.mockResolvedValue({
      commentMode: CommentMode.UNSPECIFIED,
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toMatchObject({ commentMode: "", ok: true });
  });

  // Reporting a mode this build cannot name as "follows the tenant" would open
  // the form on that option, and the next save would write it over the mode the
  // series actually holds.
  it("reports a mode it cannot name rather than answering with the tenant's", async () => {
    mockGetSeries.mockResolvedValue({
      commentMode: 99,
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result.ok).toBe(false);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("sends the mode the save states", async () => {
    mockUpdateSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "" },
    });

    const { updateSeries } = await import("./series");
    await updateSeries(
      {
        ageRating: "all",
        commentMode: "disabled",
        creatorCredits: [],
        genreIds: [],
        id: "SERIES001-ID",
        isPublished: true,
        labelId: "LABEL001",
        readingDirection: "rtl",
        readingPeriodHours: 24,
        scheduleWeekdays: [],
        spreadStartIndex: 1,
        status: "ongoing",
        synopsis: "A synopsis",
        tagNames: [],
        tenantId: "TENANT001",
        title: "Series title",
      },
      "en"
    );

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ commentMode: CommentMode.DISABLED }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("sends unspecified for a series that states no mode of its own", async () => {
    mockUpdateSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "" },
    });

    const { updateSeries } = await import("./series");
    await updateSeries(
      {
        ageRating: "all",
        commentMode: "",
        creatorCredits: [],
        genreIds: [],
        id: "SERIES001-ID",
        isPublished: true,
        labelId: "LABEL001",
        readingDirection: "rtl",
        readingPeriodHours: 24,
        scheduleWeekdays: [],
        spreadStartIndex: 1,
        status: "ongoing",
        synopsis: "A synopsis",
        tagNames: [],
        tenantId: "TENANT001",
        title: "Series title",
      },
      "en"
    );

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ commentMode: CommentMode.UNSPECIFIED }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });
});

/**
 * `series_listings.reading_direction` and `spread_start_index` are the layout
 * every episode of the series follows unless it states its own.
 */
describe("the layout a series states", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads the layout back beside the series", async () => {
    mockGetSeries.mockResolvedValue({
      readingDirection: ReadingDirection.LEFT_TO_RIGHT,
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
      spreadStartIndex: 0,
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toMatchObject({
      ok: true,
      readingLayout: { readingDirection: "ltr", spreadStartIndex: 0 },
    });
  });

  it("reads a response that carries no layout as the one a new series has", async () => {
    mockGetSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toMatchObject({
      ok: true,
      readingLayout: { readingDirection: "rtl", spreadStartIndex: 1 },
    });
  });

  // Opening the form on right to left for a direction this build cannot name
  // would write right to left over it on the next save.
  it("reports a direction it cannot name rather than answering with the default", async () => {
    mockGetSeries.mockResolvedValue({
      readingDirection: 99,
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
      spreadStartIndex: 1,
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result.ok).toBe(false);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("sends the layout the save states", async () => {
    mockUpdateSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "" },
    });

    const { updateSeries } = await import("./series");
    await updateSeries(
      {
        ageRating: "all",
        commentMode: "",
        creatorCredits: [],
        genreIds: [],
        id: "SERIES001-ID",
        isPublished: true,
        labelId: "LABEL001",
        readingDirection: "ltr",
        readingPeriodHours: 24,
        scheduleWeekdays: [],
        spreadStartIndex: 0,
        status: "ongoing",
        synopsis: "A synopsis",
        tagNames: [],
        tenantId: "TENANT001",
        title: "Series title",
      },
      "en"
    );

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        readingDirection: ReadingDirection.LEFT_TO_RIGHT,
        spreadStartIndex: 0,
      }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });
});

describe("the surfaces a series is shown on", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const updateInput: Parameters<typeof UpdateSeries>[0] = {
    ageRating: "all",
    commentMode: "",
    creatorCredits: [],
    genreIds: [],
    id: "SERIES001-ID",
    isPublished: true,
    labelId: "LABEL001",
    readingDirection: "rtl",
    readingPeriodHours: 24,
    scheduleWeekdays: [],
    spreadStartIndex: 1,
    status: "ongoing",
    synopsis: "A synopsis",
    tagNames: [],
    tenantId: "TENANT001",
    title: "Series title",
  };

  it("reads the surfaces back on the series", async () => {
    mockGetSeries.mockResolvedValue({
      series: {
        availability: SurfaceAvailability.APP,
        publicId: "SERIES001",
        synopsis: "",
        title: "Series title",
      },
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toMatchObject({
      ok: true,
      series: { availability: "app" },
    });
  });

  it("marks each listed series with the surfaces it is shown on", async () => {
    mockListSeries.mockResolvedValue({
      series: [
        {
          availability: SurfaceAvailability.WEB,
          publicId: "SERIES001",
          synopsis: "",
          title: "Web series",
        },
        {
          availability: SurfaceAvailability.ALL,
          publicId: "SERIES002",
          synopsis: "",
          title: "Everywhere series",
        },
      ],
    });

    const { listSeries } = await import("./series");
    const result = await listSeries({});

    expect(result.series.map((item) => item.availability)).toEqual([
      "web",
      "all",
    ]);
  });

  // Opening the form on both surfaces for a value this build cannot name
  // would put the series back on both on the next save.
  it("reports surfaces it cannot name rather than answering with both", async () => {
    mockGetSeries.mockResolvedValue({
      series: {
        availability: 99,
        publicId: "SERIES001",
        synopsis: "",
        title: "Series title",
      },
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result.ok).toBe(false);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("sends the surfaces the form chose", async () => {
    mockUpdateSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "" },
    });

    const { updateSeries } = await import("./series");
    await updateSeries({ ...updateInput, availability: "web" }, "en");

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ availability: SurfaceAvailability.WEB }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  // `UpdateSeries` keeps the stored value for an absent field, which is what
  // lets the cover image tab save without offering the surfaces.
  it("sends no surfaces when the save names none", async () => {
    mockUpdateSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "" },
    });

    const { updateSeries } = await import("./series");
    await updateSeries(updateInput, "en");

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ availability: undefined }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });
});

/**
 * `series.purchase_availability` replaces the tenant's default for where the
 * series' episodes may be bought, and NULL — unspecified over the wire — is
 * the series following the tenant.
 */
describe("where a series' episodes may be bought", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const updateInput: Parameters<typeof UpdateSeries>[0] = {
    ageRating: "all",
    commentMode: "",
    creatorCredits: [],
    genreIds: [],
    id: "SERIES001-ID",
    isPublished: true,
    labelId: "LABEL001",
    readingDirection: "rtl",
    readingPeriodHours: 24,
    scheduleWeekdays: [],
    spreadStartIndex: 1,
    status: "ongoing",
    synopsis: "A synopsis",
    tagNames: [],
    tenantId: "TENANT001",
    title: "Series title",
  };

  it("reads the series' own value beside it", async () => {
    mockGetSeries.mockResolvedValue({
      purchaseAvailability: SurfaceAvailability.APP,
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toMatchObject({ ok: true, purchaseAvailability: "app" });
  });

  it("reads a series that states nothing as following the tenant", async () => {
    mockGetSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toMatchObject({ ok: true, purchaseAvailability: "" });
  });

  // Opening the form on following the tenant for a value this build cannot
  // name would write that over the series' own value on the next save.
  it("reports a value it cannot name", async () => {
    mockGetSeries.mockResolvedValue({
      purchaseAvailability: 99,
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result.ok).toBe(false);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("sends the value the form chose", async () => {
    mockUpdateSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "" },
    });

    const { updateSeries } = await import("./series");
    await updateSeries({ ...updateInput, purchaseAvailability: "web" }, "en");

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        purchaseAvailability: SurfaceAvailability.WEB,
      }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  // The field is optional on the wire, so following the tenant has to be sent
  // as unspecified: an absent value would keep the override stored.
  it("sends unspecified to return the series to the tenant's default", async () => {
    mockUpdateSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "" },
    });

    const { updateSeries } = await import("./series");
    await updateSeries({ ...updateInput, purchaseAvailability: "" }, "en");

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        purchaseAvailability: SurfaceAvailability.UNSPECIFIED,
      }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("sends nothing when the save names nothing, keeping the stored value", async () => {
    mockUpdateSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "" },
    });

    const { updateSeries } = await import("./series");
    await updateSeries(updateInput, "en");

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ purchaseAvailability: undefined }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });
});

describe("the shares a series' credits carry", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  // The share rides on the credit records beside the series, because
  // `Creator` is what the storefront reads too.
  it("reads each credit's share from the records beside the series", async () => {
    mockGetSeries.mockResolvedValue({
      creatorCredits: [
        {
          creatorId: "CREATOR001",
          roleId: "ROLE001",
          shareBps: 3000,
        },
        {
          creatorId: "CREATOR002",
          roleId: "ROLE002",
          shareBps: 2000,
        },
      ],
      series: {
        creators: [
          { id: "CREATOR001", role: { id: "ROLE001" } },
          { id: "CREATOR002", role: { id: "ROLE002" } },
        ],
        publicId: "SERIES001",
        synopsis: "",
        title: "Series title",
      },
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toMatchObject({
      ok: true,
      series: {
        creatorCredits: [
          {
            creatorId: "CREATOR001",
            roleId: "ROLE001",
            shareBps: 3000,
          },
          {
            creatorId: "CREATOR002",
            roleId: "ROLE002",
            shareBps: 2000,
          },
        ],
      },
    });
  });
});

describe("getSeries", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reports a response that names no series as a failure", async () => {
    mockGetSeries.mockResolvedValue({});

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toEqual({
      message: "Could not load the series. Please try again later.",
      ok: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it.each([
    ["a missing series", Code.NotFound],
    ["a series outside the tenant", Code.PermissionDenied],
  ])("keeps %s as a cacheable not found", async (_label, code) => {
    mockGetSeries.mockRejectedValue(new ConnectError("series not found", code));

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES404" });

    expect(result).toEqual({ notFound: true, ok: false });
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("reads the series with the service credential under its tag, the list's, and the one publira server drops", async () => {
    mockGetSeries.mockRejectedValue(
      new ConnectError("series not found", Code.NotFound)
    );

    const { getSeries, seriesCacheTag, seriesListCacheTag } =
      await import("./series");

    await getSeries({ publicId: "SERIES001" });

    expect(mockGetSeries).toHaveBeenCalledWith(
      { publicId: "SERIES001", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      seriesCacheTag("TENANT001", "SERIES001")
    );
    expect(mockCacheTag).toHaveBeenCalledWith(seriesListCacheTag("TENANT001"));
    // The form saves genres, tags, and credits whole, so it has to open on
    // what an API key saved last rather than on the entry from before.
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:series:SERIES001"
    );
  });

  it("reports a failure other than a missing series as a message", async () => {
    mockGetSeries.mockRejectedValue(
      new ConnectError("upstream down", Code.Unavailable)
    );

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetSeries.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getSeries } = await import("./series");

    await expect(getSeries({ publicId: "SERIES001" })).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("createSeries", () => {
  const input: Parameters<typeof SeriesModule.createSeries>[0] = {
    ageRating: "r15",
    availability: "app",
    bundleDiscountPercent: 10,
    commentMode: "approval_required",
    creatorCredits: [
      { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 2500 },
    ],
    eyeCatchImageContentType: "image/png",
    eyeCatchImageData: new Uint8Array([1, 2, 3]),
    genreIds: ["GENRE001"],
    isPublished: true,
    labelId: "LABEL001",
    publishedAt: "2030-01-01T01:00:00Z",
    purchaseAvailability: "web",
    readingDirection: "ltr",
    readingPeriodHours: 72,
    rentalPeriodHours: 48,
    scheduleWeekdays: [1, 4],
    spreadStartIndex: 2,
    status: "completed",
    synopsis: "A print shop by the sea.",
    tagNames: ["sea"],
    tenantId: "TENANT001",
    title: "Sea Breeze",
    translationLocale: "ko",
  };

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockCreateSeries.mockResolvedValue({
      series: {
        id: "SERIES001-ID",
        publicId: "SERIES001",
        synopsis: "A print shop by the sea.",
        title: "Sea Breeze",
      },
    });
  });

  it("sends every field the form states", async () => {
    const { createSeries } = await import("./series");
    const result = await createSeries(input, "en");

    expect(mockCreateSeries).toHaveBeenCalledExactlyOnceWith(
      {
        ageRating: SeriesAgeRating.R15,
        availability: SurfaceAvailability.APP,
        bundleDiscountPercent: 10,
        commentMode: CommentMode.APPROVAL_REQUIRED,
        creatorCredits: [
          { creatorId: "CREATOR001", roleId: "ROLE001", shareBps: 2500 },
        ],
        eyeCatchImageContentType: "image/png",
        eyeCatchImageData: new Uint8Array([1, 2, 3]),
        genreIds: ["GENRE001"],
        isPublished: true,
        labelId: "LABEL001",
        locale: "ko",
        publishedAt: "2030-01-01T01:00:00Z",
        purchaseAvailability: SurfaceAvailability.WEB,
        readingDirection: ReadingDirection.LEFT_TO_RIGHT,
        readingPeriodHours: 72,
        rentalPeriodHours: 48,
        scheduleWeekdays: [1, 4],
        spreadStartIndex: 2,
        status: SeriesStatus.COMPLETED,
        synopsis: "A print shop by the sea.",
        tagNames: ["sea"],
        tenant: { tenantId: "TENANT001" },
        title: "Sea Breeze",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      ok: true,
      series: { isPublished: true, publicId: "SERIES001", title: "Sea Breeze" },
    });
  });

  it("sends unspecified for what follows the tenant", async () => {
    const { createSeries } = await import("./series");
    await createSeries(
      { ...input, commentMode: "", purchaseAvailability: "" },
      "en"
    );

    expect(mockCreateSeries).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        commentMode: CommentMode.UNSPECIFIED,
        purchaseAvailability: SurfaceAvailability.UNSPECIFIED,
      }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });
});

describe("a series' translations", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads every translation back beside the series, oldest first", async () => {
    mockGetSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
      translations: [
        {
          locale: "ja",
          synopsis: "The first synopsis.",
          title: "Series title",
        },
        { locale: "en", synopsis: "", title: "Sea Breeze" },
      ],
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toMatchObject({
      ok: true,
      translations: [
        {
          locale: "ja",
          synopsis: "The first synopsis.",
          title: "Series title",
        },
        { locale: "en", synopsis: "", title: "Sea Breeze" },
      ],
    });
  });

  // A tab names a language from the catalogs this build ships, so a
  // translation in any other has nowhere to be shown.
  it("leaves out a translation in a language this build serves no catalog for", async () => {
    mockGetSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
      translations: [
        { locale: "ja", synopsis: "", title: "Series title" },
        { locale: "xx", synopsis: "", title: "Unknown" },
      ],
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toMatchObject({
      ok: true,
      translations: [{ locale: "ja", synopsis: "", title: "Series title" }],
    });
  });

  it("writes the title and synopsis in the language the save names", async () => {
    mockUpdateSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "" },
    });

    const { updateSeries } = await import("./series");
    await updateSeries(
      {
        creatorCredits: [],
        genreIds: [],
        id: "SERIES001-ID",
        isPublished: true,
        labelId: "LABEL001",
        synopsis: "A print shop by the sea.",
        tagNames: [],
        tenantId: "TENANT001",
        title: "Sea Breeze",
        translationLocale: "en",
      },
      "en"
    );

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({
        locale: "en",
        synopsis: "A print shop by the sea.",
        title: "Sea Breeze",
      }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("words a language the site does not offer apart from other refused input", async () => {
    mockUpdateSeries.mockRejectedValue(
      new ConnectError(
        "locale must be a locale the tenant offers",
        Code.InvalidArgument,
        undefined,
        [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field: "locale" }] },
          },
        ]
      )
    );

    const { updateSeries } = await import("./series");

    const result = await updateSeries(
      {
        creatorCredits: [],
        genreIds: [],
        id: "SERIES001-ID",
        isPublished: true,
        labelId: "LABEL001",
        tagNames: [],
        tenantId: "TENANT001",
        title: "Sea Breeze",
        translationLocale: "ko",
      },
      "en"
    );

    expect(result).toEqual({
      message:
        "This site does not offer that language. Switch it on under Settings first.",
      ok: false,
    });
  });

  it("deletes the translation in the language it names", async () => {
    mockDeleteSeriesTranslation.mockResolvedValue({ translations: [] });

    const { deleteSeriesTranslation } = await import("./series");

    const result = await deleteSeriesTranslation(
      { id: "SERIES001-ID", tenantId: "TENANT001", translationLocale: "en" },
      "en"
    );

    expect(result).toEqual({ ok: true });
    expect(mockDeleteSeriesTranslation).toHaveBeenCalledWith(
      {
        locale: "en",
        seriesId: "SERIES001-ID",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("says why the last translation cannot be deleted", async () => {
    mockDeleteSeriesTranslation.mockRejectedValue(
      new ConnectError(
        "a series must keep at least one translation",
        Code.FailedPrecondition
      )
    );

    const { deleteSeriesTranslation } = await import("./series");

    const result = await deleteSeriesTranslation(
      { id: "SERIES001-ID", tenantId: "TENANT001", translationLocale: "ja" },
      "en"
    );

    expect(result).toEqual({
      message:
        "A series keeps at least one translation, so its last one cannot be deleted.",
      ok: false,
    });
  });
});

describe("the operator check before a shared read", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it.each([
    [
      "listSeries",
      async () => {
        const { listSeries } = await import("./series");

        return await listSeries();
      },
      mockListSeries,
    ],
    [
      "listAllSeries",
      async () => {
        const { listAllSeries } = await import("./series");

        return await listAllSeries();
      },
      mockListSeries,
    ],
    [
      "getSeries",
      async () => {
        const { getSeries } = await import("./series");

        return await getSeries({ publicId: "SERIES001" });
      },
      mockGetSeries,
    ],
  ] as const)(
    "%s confirms the operator of the screen's tenant before reading anything",
    async (_, read, rpc) => {
      const redirect = new Error("NEXT_REDIRECT");
      mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

      await expect(read()).rejects.toBe(redirect);
      expect(rpc).not.toHaveBeenCalled();
    }
  );
});

const seriesReferencedError = (reason: string) =>
  new ConnectError("series is referenced", Code.FailedPrecondition, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "publira", reason } },
  ]);

describe("deleteSeries", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("deletes the series with the operator's session", async () => {
    mockDeleteSeries.mockResolvedValue({});

    const { deleteSeries } = await import("./series");

    const result = await deleteSeries(
      { id: "SERIES001-ID", tenantId: "TENANT001" },
      "en"
    );

    expect(mockDeleteSeries).toHaveBeenCalledWith(
      { seriesId: "SERIES001-ID", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({ ok: true });
  });

  it.each([
    {
      message:
        "This series cannot be deleted while it has episodes. Delete each of them first, or take the series off the site instead.",
      reason: "SERIES_HAS_EPISODES",
      reference: "episodes",
    },
    {
      message:
        "This series cannot be deleted: it has a volume, and a volume cannot be deleted. Take the series off the site instead.",
      reason: "SERIES_HAS_VOLUMES",
      reference: "volumes",
    },
    {
      message:
        "This series cannot be deleted: a subscription plan opens it. Take it out of what the plan opens first, or take the series off the site instead.",
      reason: "SERIES_IN_SUBSCRIPTION_PLAN",
      reference: "subscription_plans",
    },
    {
      message:
        "This series cannot be deleted: a promotion code applies to it that has not been deleted, or that a reader redeemed. Delete the codes nobody redeemed first, or take the series off the site instead.",
      reason: "SERIES_IN_PROMOTION_CODE",
      reference: "promotion_codes",
    },
  ])(
    "words $reason as what refers to the series",
    async ({ message, reason, reference }) => {
      mockDeleteSeries.mockRejectedValue(seriesReferencedError(reason));

      const { deleteSeries } = await import("./series");

      const result = await deleteSeries(
        { id: "SERIES001-ID", tenantId: "TENANT001" },
        "en"
      );

      expect(result).toEqual({ message, reference, ok: false });
    }
  );

  // A server newer than this console may refuse for a reason it has no
  // sentence for yet, which is still a refusal rather than a failure.
  it("words a refusal for a reason it does not know as a refusal", async () => {
    mockDeleteSeries.mockRejectedValue(
      seriesReferencedError("SERIES_SOMETHING_NEW")
    );

    const { deleteSeries } = await import("./series");

    const result = await deleteSeries(
      { id: "SERIES001-ID", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({
      message:
        "This series cannot be deleted: a record that has to be kept refers to it. Take it off the site instead.",
      ok: false,
    });
  });

  it("says a series deleted already is gone", async () => {
    mockDeleteSeries.mockRejectedValue(
      new ConnectError("series not found", Code.NotFound)
    );

    const { deleteSeries } = await import("./series");

    const result = await deleteSeries(
      { id: "SERIES001-ID", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({
      message:
        "This series has already been deleted. Go back to the series list.",
      ok: false,
    });
  });
});

describe("a save from a screen another save has moved past", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("reads the revision a save states beside the series", async () => {
    mockGetSeries.mockResolvedValue({
      revision: 5n,
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
    });

    const { getSeries } = await import("./series");
    const result = await getSeries({ publicId: "SERIES001" });

    expect(result).toMatchObject({ ok: true, revision: 5n });
  });

  it("sends the revision the screen read the series at", async () => {
    mockUpdateSeries.mockResolvedValue({
      series: { publicId: "SERIES001", synopsis: "", title: "Series title" },
    });

    const { updateSeries } = await import("./series");
    await updateSeries(
      {
        creatorCredits: [],
        expectedRevision: 5n,
        genreIds: [],
        id: "SERIES001-ID",
        isPublished: false,
        labelId: "LABEL001",
        tagNames: [],
        tenantId: "TENANT001",
        title: "Series title",
      },
      "en"
    );

    expect(mockUpdateSeries).toHaveBeenCalledWith(
      expect.objectContaining({ expectedRevision: 5n }),
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("says there are too many authors when the API refuses the list for it", async () => {
    mockUpdateSeries.mockRejectedValue(
      new ConnectError("too many", Code.InvalidArgument, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "CREDIT_LIMIT" },
        },
      ])
    );

    const { updateSeries } = await import("./series");

    await expect(
      updateSeries(
        {
          creatorCredits: [],
          expectedRevision: 5n,
          genreIds: [],
          id: "SERIES001-ID",
          isPublished: false,
          labelId: "LABEL001",
          tagNames: [],
          tenantId: "TENANT001",
          title: "Series title",
        },
        "en"
      )
    ).resolves.toMatchObject({
      message:
        "There are more authors here than one series or episode may credit. Remove some, then save again.",
      ok: false,
    });
  });

  it("says the series changed when the API refuses the revision as stale", async () => {
    mockUpdateSeries.mockRejectedValue(
      new ConnectError("series changed", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "SERIES_CHANGED" },
        },
      ])
    );

    const { updateSeries } = await import("./series");

    const result = await updateSeries(
      {
        creatorCredits: [],
        expectedRevision: 5n,
        genreIds: [],
        id: "SERIES001-ID",
        isPublished: false,
        labelId: "LABEL001",
        tagNames: [],
        tenantId: "TENANT001",
        title: "Series title",
      },
      "en"
    );

    expect(result).toEqual({
      changed: true,
      message:
        "This series changed elsewhere while this page was open, so your changes were not saved. Reload the page and make them again.",
      ok: false,
    });
  });
});

describe("a series' cover image saved on its own", () => {
  const image = { contentType: "image/png", data: new Uint8Array([1, 2, 3]) };

  const saved = {
    series: {
      eyeCatchImageUpdatedAt: "2026-09-24T00:00:00Z",
      id: "SERIES001-ID",
      publicId: "SERIES001",
      synopsis: "",
      title: "Series title",
    },
  };

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("sends the image and the ids alone to UploadSeriesEyeCatchImage", async () => {
    mockUploadSeriesEyeCatchImage.mockResolvedValue(saved);

    const { saveSeriesEyeCatchImage } = await import("./series");

    const result = await saveSeriesEyeCatchImage(
      {
        image,
        id: "SERIES001-ID",
        publicId: "SERIES001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockUploadSeriesEyeCatchImage).toHaveBeenCalledWith(
      {
        imageContentType: "image/png",
        imageData: new Uint8Array([1, 2, 3]),
        seriesId: "SERIES001-ID",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockUpdateSeries).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: true,
      series: {
        eyeCatchImageUpdatedAt: "2026-09-24T00:00:00Z",
        publicId: "SERIES001",
      },
    });
  });

  it("takes the image away through DeleteSeriesEyeCatchImage", async () => {
    mockDeleteSeriesEyeCatchImage.mockResolvedValue(saved);

    const { saveSeriesEyeCatchImage } = await import("./series");

    const result = await saveSeriesEyeCatchImage(
      {
        id: "SERIES001-ID",
        image: null,
        publicId: "SERIES001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockDeleteSeriesEyeCatchImage).toHaveBeenCalledWith(
      { seriesId: "SERIES001-ID", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result.ok).toBe(true);
  });

  // The previous release's server has neither RPC. Its UpdateSeries writes
  // only what a mask names, so the save names the label, read a moment
  // before, and nothing the operator could have changed since the tab opened.
  it("saves through UpdateSeries with the label read just now on a server that has no such RPC", async () => {
    mockUploadSeriesEyeCatchImage.mockRejectedValue(
      new ConnectError("not implemented", Code.Unimplemented)
    );
    mockGetSeries.mockResolvedValue({
      series: {
        id: "SERIES001-ID",
        label: { id: "LABEL002" },
        publicId: "SERIES001",
        title: "Renamed elsewhere",
      },
    });
    mockUpdateSeries.mockResolvedValue(saved);

    const { saveSeriesEyeCatchImage } = await import("./series");

    const result = await saveSeriesEyeCatchImage(
      {
        image,
        id: "SERIES001-ID",
        publicId: "SERIES001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockGetSeries).toHaveBeenCalledWith(
      { publicId: "SERIES001", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockUpdateSeries).toHaveBeenCalledWith(
      {
        clearEyeCatchImage: false,
        eyeCatchImageContentType: "image/png",
        eyeCatchImageData: new Uint8Array([1, 2, 3]),
        labelId: "LABEL002",
        seriesId: "SERIES001-ID",
        tenant: { tenantId: "TENANT001" },
        updateMask: { paths: ["label_id"] },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result.ok).toBe(true);
  });

  it.each([
    ["the read of the label", {}, saved],
    ["the save", saved, {}],
  ])(
    "reports the failure when %s through UpdateSeries answers no series",
    async (_label, read, update) => {
      mockUploadSeriesEyeCatchImage.mockRejectedValue(
        new ConnectError("not implemented", Code.Unimplemented)
      );
      mockGetSeries.mockResolvedValue(read);
      mockUpdateSeries.mockResolvedValue(update);

      const { saveSeriesEyeCatchImage } = await import("./series");

      const result = await saveSeriesEyeCatchImage(
        {
          image,
          id: "SERIES001-ID",
          publicId: "SERIES001",
          tenantId: "TENANT001",
        },
        "en"
      );

      expect(result).toEqual({
        message: "Could not save the series. Please try again later.",
        ok: false,
      });
    }
  );

  it("words an image the API refuses as the image's requirements", async () => {
    mockUploadSeriesEyeCatchImage.mockRejectedValue(
      new ConnectError("image is too small", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "image_data" }] },
        },
      ])
    );

    const { saveSeriesEyeCatchImage } = await import("./series");

    const result = await saveSeriesEyeCatchImage(
      {
        image,
        id: "SERIES001-ID",
        publicId: "SERIES001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message:
        "Check the image settings. Choose an image no larger than 10MB and at least 2400x3200px, then try again.",
      ok: false,
    });
  });

  it("names the formats the install takes when it refuses the format", async () => {
    mockUploadSeriesEyeCatchImage.mockRejectedValue(
      new ConnectError("image is too small", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "image_content_type" }] },
        },
      ])
    );

    const { saveSeriesEyeCatchImage } = await import("./series");

    const result = await saveSeriesEyeCatchImage(
      {
        image,
        id: "SERIES001-ID",
        publicId: "SERIES001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message:
        "HEIC, AVIF, and JPEG XL images are not accepted here, because the platform has no image processing service set up. Choose a JPEG, PNG, or WebP image.",
      ok: false,
    });
  });

  it("says the series is gone when the API cannot find it", async () => {
    mockUploadSeriesEyeCatchImage.mockRejectedValue(
      new ConnectError("series not found", Code.NotFound)
    );

    const { saveSeriesEyeCatchImage } = await import("./series");

    const result = await saveSeriesEyeCatchImage(
      {
        image,
        id: "SERIES001-ID",
        publicId: "SERIES001",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message: "The series could not be found. Reload the page and try again.",
      ok: false,
    });
    expect(mockUpdateSeries).not.toHaveBeenCalled();
  });
});

describe("every write", () => {
  const writes: [
    name: string,
    rpc: Mock,
    write: (lib: typeof SeriesModule) => Promise<{ ok: boolean }>,
    /** The answer to a response without the record; absent where none is read. */
    failure?: string,
  ][] = [
    [
      "createSeries",
      mockCreateSeries,
      (lib) =>
        lib.createSeries(
          {
            creatorCredits: [],
            genreIds: [],
            isPublished: false,
            labelId: "LABEL001",
            tagNames: [],
            title: "Series title",
            ageRating: "all",
            availability: "all",
            bundleDiscountPercent: 0,
            commentMode: "",
            purchaseAvailability: "",
            readingDirection: "rtl",
            readingPeriodHours: 0,
            rentalPeriodHours: 0,
            scheduleWeekdays: [],
            spreadStartIndex: 0,
            status: "ongoing",
            synopsis: "",
            tenantId: "TENANT001",
          },
          "en"
        ),
      "Could not save the series. Please try again later.",
    ],
    [
      "deleteSeries",
      mockDeleteSeries,
      (lib) =>
        lib.deleteSeries({ id: "SERIES001-ID", tenantId: "TENANT001" }, "en"),
    ],
    [
      "deleteSeriesTranslation",
      mockDeleteSeriesTranslation,
      (lib) =>
        lib.deleteSeriesTranslation(
          {
            id: "SERIES001-ID",
            tenantId: "TENANT001",
            translationLocale: "ja",
          },
          "en"
        ),
    ],
    [
      "saveSeriesEyeCatchImage",
      mockUploadSeriesEyeCatchImage,
      (lib) =>
        lib.saveSeriesEyeCatchImage(
          {
            id: "SERIES001-ID",
            tenantId: "TENANT001",
            image: { data: new Uint8Array([1]) },
            publicId: "SERIES001",
          },
          "en"
        ),
      "Could not save the series. Please try again later.",
    ],
    [
      "updateSeries",
      mockUpdateSeries,
      (lib) =>
        lib.updateSeries(
          {
            id: "SERIES001-ID",
            tenantId: "TENANT001",
            creatorCredits: [],
            genreIds: [],
            isPublished: false,
            labelId: "LABEL001",
            tagNames: [],
            title: "Series title",
          },
          "en"
        ),
      "Could not save the series. Please try again later.",
    ],
    [
      "uploadSeriesEyeCatchAspectImage",
      mockUploadSeriesEyeCatchAspectImage,
      (lib) =>
        lib.uploadSeriesEyeCatchAspectImage(
          {
            id: "SERIES001-ID",
            tenantId: "TENANT001",
            imageData: new Uint8Array([1]),
            variantType: "square",
          },
          "en"
        ),
      "Could not save the series. Please try again later.",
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

      const result = await write(await import("./series"));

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

      await expect(write(await import("./series"))).rejects.toBe(error);
    }
  );

  it.each(writes)(
    "%s rethrows an error it cannot classify",
    async (_, rpc, write) => {
      const error = new ConnectError("boom", Code.Internal);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./series"))).rejects.toBe(error);
    }
  );

  it.each(writes.filter((row) => row[3] !== undefined))(
    "%s reports the failure when the API answers no series",
    async (_, rpc, write, failure) => {
      rpc.mockResolvedValueOnce({});

      await expect(write(await import("./series"))).resolves.toEqual({
        message: failure,
        ok: false,
      });
    }
  );

  it("rethrows a session rejected while saving a cover through UpdateSeries", async () => {
    const error = new ConnectError("session expired", Code.Unauthenticated);
    mockUploadSeriesEyeCatchImage.mockRejectedValueOnce(
      new ConnectError("not implemented", Code.Unimplemented)
    );
    mockGetSeries.mockRejectedValueOnce(error);

    const { saveSeriesEyeCatchImage } = await import("./series");

    await expect(
      saveSeriesEyeCatchImage(
        {
          id: "SERIES001-ID",
          image: { data: new Uint8Array([1]) },
          publicId: "SERIES001",
          tenantId: "TENANT001",
        },
        "en"
      )
    ).rejects.toBe(error);
  });

  it("rethrows an error it cannot classify while saving a cover through UpdateSeries", async () => {
    const error = new ConnectError("boom", Code.Internal);
    mockUploadSeriesEyeCatchImage.mockRejectedValueOnce(
      new ConnectError("not implemented", Code.Unimplemented)
    );
    mockGetSeries.mockRejectedValueOnce(error);

    const { saveSeriesEyeCatchImage } = await import("./series");

    await expect(
      saveSeriesEyeCatchImage(
        {
          id: "SERIES001-ID",
          image: { data: new Uint8Array([1]) },
          publicId: "SERIES001",
          tenantId: "TENANT001",
        },
        "en"
      )
    ).rejects.toBe(error);
  });
});
