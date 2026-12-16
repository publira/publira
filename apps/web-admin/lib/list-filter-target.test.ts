import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  isPrimaryKey,
  listFilterIdentifiers,
  resolveReaderFilter,
  resolveSeriesEpisodeFilter,
} from "./list-filter-target";

const {
  mockGetReader,
  mockListAllEpisodes,
  mockListAllSeries,
  mockListReaders,
} = vi.hoisted(() => ({
  mockGetReader: vi.fn(),
  mockListAllEpisodes: vi.fn(),
  mockListAllSeries: vi.fn(),
  mockListReaders: vi.fn(),
}));

vi.mock("./series", () => ({ listAllSeries: mockListAllSeries }));

vi.mock("./episode", () => ({ listAllEpisodes: mockListAllEpisodes }));

vi.mock("./reader", () => ({
  getReader: mockGetReader,
  listReaders: mockListReaders,
}));

const SERIES_ID = "018f0f90-0001-7000-8000-0000000500a1";
const EPISODE_ID = "018f0f90-0001-7000-8000-0000000e0001";
const READER_ID = "018f0f90-0001-7000-8000-00000000a0a1";

const series = {
  id: SERIES_ID,
  publicId: "SERIES001",
  title: "Night Train",
};

const episode = {
  id: EPISODE_ID,
  publicId: "EPISODE001",
  title: "Departure",
};

const reader = {
  email: "reader@example.com",
  id: READER_ID,
  name: "Reader One",
  publicId: "READER001",
};

describe("isPrimaryKey", () => {
  it("tells a primary key from a public_id", () => {
    expect(isPrimaryKey(SERIES_ID)).toBe(true);
    expect(isPrimaryKey("SERIES001")).toBe(false);
    expect(isPrimaryKey("")).toBe(false);
  });
});

describe("listFilterIdentifiers", () => {
  it("names a found entity by both of its ids", () => {
    expect(listFilterIdentifiers("SERIES001", series)).toEqual({
      id: SERIES_ID,
      publicId: "SERIES001",
    });
  });

  it("narrows by the value alone, under the id its shape says, when nothing was found", () => {
    expect(listFilterIdentifiers(SERIES_ID, undefined)).toEqual({
      id: SERIES_ID,
      publicId: "",
    });
    expect(listFilterIdentifiers("SERIES001", undefined)).toEqual({
      id: "",
      publicId: "SERIES001",
    });
    expect(listFilterIdentifiers("", undefined)).toEqual({
      id: "",
      publicId: "",
    });
  });
});

describe("resolveSeriesEpisodeFilter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListAllSeries.mockResolvedValue({ ok: true, series: [series] });
    mockListAllEpisodes.mockResolvedValue({ episodes: [episode], ok: true });
  });

  it("reads back the series and the episode the keys name", async () => {
    const result = await resolveSeriesEpisodeFilter({
      episode: EPISODE_ID,
      series: SERIES_ID,
    });

    expect(mockListAllEpisodes).toHaveBeenCalledWith({ seriesId: SERIES_ID });
    expect(result).toMatchObject({
      episodeFilter: { id: EPISODE_ID, publicId: "EPISODE001" },
      episodes: [episode],
      selectedEpisode: episode,
      selectedSeries: series,
      seriesFilter: { id: SERIES_ID, publicId: "SERIES001" },
    });
  });

  it("reads back the public_ids an older link carries to their keys", async () => {
    const result = await resolveSeriesEpisodeFilter({
      episode: "EPISODE001",
      series: "SERIES001",
    });

    expect(result.seriesFilter).toEqual({
      id: SERIES_ID,
      publicId: "SERIES001",
    });
    expect(result.episodeFilter).toEqual({
      id: EPISODE_ID,
      publicId: "EPISODE001",
    });
  });

  it("still narrows by an episode named without its series", async () => {
    const result = await resolveSeriesEpisodeFilter({
      episode: "EPISODE001",
      series: "",
    });

    expect(mockListAllEpisodes).not.toHaveBeenCalled();
    expect(result.episodeFilter).toEqual({ id: "", publicId: "EPISODE001" });
    expect(result.seriesFilter).toEqual({ id: "", publicId: "" });
    expect(result.selectedEpisode).toBeUndefined();
  });

  it("reports the series and the episodes it could not read", async () => {
    mockListAllSeries.mockResolvedValue({
      message: "The series could not be read.",
      ok: false,
      series: [],
    });

    const result = await resolveSeriesEpisodeFilter({
      episode: EPISODE_ID,
      series: SERIES_ID,
    });

    expect(result.seriesErrorMessage).toBe("The series could not be read.");
    expect(result.seriesFilter).toEqual({ id: SERIES_ID, publicId: "" });
    expect(result.episodeFilter).toEqual({ id: EPISODE_ID, publicId: "" });

    mockListAllSeries.mockResolvedValue({ ok: true, series: [series] });
    mockListAllEpisodes.mockResolvedValue({
      episodes: [],
      message: "The episodes could not be read.",
      ok: false,
    });

    expect(
      await resolveSeriesEpisodeFilter({
        episode: EPISODE_ID,
        series: SERIES_ID,
      })
    ).toMatchObject({
      episodeFilter: { id: EPISODE_ID, publicId: "" },
      episodesErrorMessage: "The episodes could not be read.",
    });
  });
});

describe("resolveReaderFilter", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads back the reader a key names through ListReaders", async () => {
    mockListReaders.mockResolvedValue({ ok: true, readers: [reader] });

    const result = await resolveReaderFilter("TENANT001", "en", READER_ID);

    expect(mockListReaders).toHaveBeenCalledWith("TENANT001", "en", {
      limit: 1,
      readerIds: [READER_ID],
    });
    expect(result).toEqual({
      filter: { id: READER_ID, publicId: "READER001" },
      selectedReader: {
        email: "reader@example.com",
        id: READER_ID,
        name: "Reader One",
      },
    });
  });

  it("takes only the reader the key names from a server that answers others", async () => {
    mockListReaders.mockResolvedValue({
      ok: true,
      readers: [{ ...reader, id: "018f0f90-0001-7000-8000-00000000a0a2" }],
    });

    expect(await resolveReaderFilter("TENANT001", "en", READER_ID)).toEqual({
      filter: { id: READER_ID, publicId: "" },
      selectedReader: undefined,
    });
  });

  it("reads back the public_id an older link carries through GetReader", async () => {
    mockGetReader.mockResolvedValue({ ok: true, reader });

    const result = await resolveReaderFilter("TENANT001", "en", "READER001");

    expect(mockGetReader).toHaveBeenCalledWith("TENANT001", "en", "READER001");
    expect(result.filter).toEqual({ id: READER_ID, publicId: "READER001" });
  });

  it("narrows by nothing when the address names no reader", async () => {
    expect(await resolveReaderFilter("TENANT001", "en", "")).toEqual({
      filter: { id: "", publicId: "" },
    });
    expect(mockListReaders).not.toHaveBeenCalled();
    expect(mockGetReader).not.toHaveBeenCalled();
  });
});
