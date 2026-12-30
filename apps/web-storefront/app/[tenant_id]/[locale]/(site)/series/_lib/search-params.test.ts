import { describe, expect, it } from "vitest";

import {
  isNarrowedSeriesList,
  parseSeriesListSearchParams,
  seriesListHref,
} from "./search-params";

// Token normalization itself is covered by `searchParamCursorToken` in `@publira/utils`, and the
// sort and filter schemas in `lib/series-filters.test.ts`; these only pin down
// that this list is wired to them and points at `/series`.
describe("parseSeriesListSearchParams", () => {
  it("trims the spaces around a base64url token", () => {
    expect(parseSeriesListSearchParams({ token: " djF8Zg-_ " })).toEqual({
      free: false,
      genre: "",
      order: "newest",
      status: "",
      token: "djF8Zg-_",
    });
  });

  it("reads an empty query as the first page of the newest series, unnarrowed", () => {
    expect(parseSeriesListSearchParams({})).toEqual({
      free: false,
      genre: "",
      order: "newest",
      status: "",
      token: "",
    });
  });

  it("reads the sort and the three filters", () => {
    expect(
      parseSeriesListSearchParams({
        free: "1",
        genre: "SeedGENRAAA1",
        order: "title",
        status: "completed",
      })
    ).toEqual({
      free: true,
      genre: "SeedGENRAAA1",
      order: "title",
      status: "completed",
      token: "",
    });
  });

  it("drops a token that is repeated or not base64url", () => {
    expect(parseSeriesListSearchParams({ token: "djF8Zg==" }).token).toBe("");
    expect(parseSeriesListSearchParams({ token: ["a", "b"] }).token).toBe("");
  });

  it("narrows nothing for an unknown sort, status, or genre shape", () => {
    expect(
      parseSeriesListSearchParams({
        genre: "not-a-public-id",
        order: "cheapest",
        status: "cancelled",
      })
    ).toEqual({
      free: false,
      genre: "",
      order: "newest",
      status: "",
      token: "",
    });
  });
});

describe("isNarrowedSeriesList", () => {
  it("does not count the sort alone as a filter", () => {
    expect(
      isNarrowedSeriesList(parseSeriesListSearchParams({ order: "title" }))
    ).toBe(false);
  });

  it("counts any of the three filters as narrowing the list", () => {
    expect(
      isNarrowedSeriesList(parseSeriesListSearchParams({ free: "1" }))
    ).toBe(true);
    expect(
      isNarrowedSeriesList(parseSeriesListSearchParams({ status: "hiatus" }))
    ).toBe(true);
    expect(
      isNarrowedSeriesList(
        parseSeriesListSearchParams({ genre: "SeedGENRAAA1" })
      )
    ).toBe(true);
  });
});

describe("seriesListHref", () => {
  it("puts the token in the query", () => {
    expect(
      seriesListHref(parseSeriesListSearchParams({ token: "djF8Zg" }))
    ).toBe("/series?token=djF8Zg");
  });

  it("carries the sort and the filters alongside the token", () => {
    expect(
      seriesListHref(
        parseSeriesListSearchParams({
          free: "1",
          genre: "SeedGENRAAA1",
          order: "updated",
          status: "ongoing",
          token: "djF8Zg",
        })
      )
    ).toBe(
      "/series?genre=SeedGENRAAA1&order=updated&status=ongoing&free=1&token=djF8Zg"
    );
  });

  it("links to the bare path for the first page of the newest series, unnarrowed", () => {
    expect(seriesListHref(parseSeriesListSearchParams({}))).toBe("/series");
  });
});
