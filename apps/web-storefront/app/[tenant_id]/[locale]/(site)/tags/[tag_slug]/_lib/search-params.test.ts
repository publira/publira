import { describe, expect, it } from "vitest";

import {
  isNarrowedTagSeries,
  parseTagDetailSearchParams,
  tagDetailHref,
  tagDetailPath,
} from "./search-params";

describe("parseTagDetailSearchParams", () => {
  it("reads an empty query as the first page of the newest series, unnarrowed", () => {
    expect(parseTagDetailSearchParams({})).toEqual({
      free: false,
      order: "newest",
      status: "",
      token: "",
    });
  });

  it("reads the sort and the two filters this screen still offers", () => {
    expect(
      parseTagDetailSearchParams({
        free: "1",
        order: "title",
        status: "ongoing",
        token: " djF8Zg-_ ",
      })
    ).toEqual({
      free: true,
      order: "title",
      status: "ongoing",
      token: "djF8Zg-_",
    });
  });
});

describe("isNarrowedTagSeries", () => {
  it("does not count the sort alone as a filter", () => {
    expect(
      isNarrowedTagSeries(parseTagDetailSearchParams({ order: "title" }))
    ).toBe(false);
  });

  it("counts either filter as narrowing the tag", () => {
    expect(isNarrowedTagSeries(parseTagDetailSearchParams({ free: "1" }))).toBe(
      true
    );
    expect(
      isNarrowedTagSeries(parseTagDetailSearchParams({ status: "completed" }))
    ).toBe(true);
  });
});

describe("tagDetailPath", () => {
  it("encodes the segment, which may hold letters of any script", () => {
    expect(tagDetailPath("time-travel")).toBe("/tags/time-travel");
    expect(tagDetailPath("恋愛")).toBe("/tags/%E6%81%8B%E6%84%9B");
  });
});

describe("tagDetailHref", () => {
  it("builds the query under the tag's own path", () => {
    expect(
      tagDetailHref(
        "time-travel",
        parseTagDetailSearchParams({ free: "1", token: "djF8Zg" })
      )
    ).toBe("/tags/time-travel?free=1&token=djF8Zg");
  });

  it("links to the bare path for the first page of the newest series, unnarrowed", () => {
    expect(tagDetailHref("time-travel", parseTagDetailSearchParams({}))).toBe(
      "/tags/time-travel"
    );
  });
});
