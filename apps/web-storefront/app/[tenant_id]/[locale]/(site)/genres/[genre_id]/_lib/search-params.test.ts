import { describe, expect, it } from "vitest";

import {
  genreDetailHref,
  isNarrowedGenreSeries,
  parseGenreDetailSearchParams,
} from "./search-params";

describe("parseGenreDetailSearchParams", () => {
  it("reads an empty query as the first page of the newest series, unnarrowed", () => {
    expect(parseGenreDetailSearchParams({})).toEqual({
      free: false,
      order: "newest",
      status: "",
      token: "",
    });
  });

  it("reads the sort and the two filters this screen still offers", () => {
    expect(
      parseGenreDetailSearchParams({
        free: "1",
        order: "updated",
        status: "completed",
        token: " djF8Zg-_ ",
      })
    ).toEqual({
      free: true,
      order: "updated",
      status: "completed",
      token: "djF8Zg-_",
    });
  });

  it("ignores a genre in the query, which is not a field of this screen", () => {
    expect(
      parseGenreDetailSearchParams(
        Object.fromEntries(new URLSearchParams({ genre: "SeedGENRAAA2" }))
      )
    ).toEqual({
      free: false,
      order: "newest",
      status: "",
      token: "",
    });
  });
});

describe("isNarrowedGenreSeries", () => {
  it("does not count the sort alone as a filter", () => {
    expect(
      isNarrowedGenreSeries(parseGenreDetailSearchParams({ order: "title" }))
    ).toBe(false);
  });

  it("counts either filter as narrowing the genre", () => {
    expect(
      isNarrowedGenreSeries(parseGenreDetailSearchParams({ free: "1" }))
    ).toBe(true);
    expect(
      isNarrowedGenreSeries(parseGenreDetailSearchParams({ status: "hiatus" }))
    ).toBe(true);
  });
});

describe("genreDetailHref", () => {
  it("builds the query under the genre's own path", () => {
    expect(
      genreDetailHref(
        "SeedGENRAAA1",
        parseGenreDetailSearchParams({ order: "title", token: "djF8Zg" })
      )
    ).toBe("/genres/SeedGENRAAA1?order=title&token=djF8Zg");
  });

  it("links to the bare path for the first page of the newest series, unnarrowed", () => {
    expect(
      genreDetailHref("SeedGENRAAA1", parseGenreDetailSearchParams({}))
    ).toBe("/genres/SeedGENRAAA1");
  });
});
