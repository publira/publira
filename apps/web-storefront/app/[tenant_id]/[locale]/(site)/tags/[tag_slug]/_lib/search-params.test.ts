import { parseRouteParams } from "@publira/utils/route-params";
import { describe, expect, it } from "vitest";

import {
  isNarrowedTagSeries,
  parseTagDetailSearchParams,
  tagDetailHref,
  tagDetailParamsSchema,
  tagDetailPath,
} from "./search-params";

describe("tagDetailParamsSchema", () => {
  it("Pass a slug of hyphen-joined runs, trimmed", () => {
    expect(
      parseRouteParams(tagDetailParamsSchema, { tag_slug: " time-travel " })
    ).toEqual({ tag_slug: "time-travel" });
  });

  it("Letters of every script survive, because a slug is not a path slug", () => {
    expect(
      parseRouteParams(tagDetailParamsSchema, { tag_slug: "恋愛" })
    ).toEqual({ tag_slug: "恋愛" });
  });

  it("A percent-encoded slug reads as the slug it encodes", () => {
    expect(
      parseRouteParams(tagDetailParamsSchema, {
        tag_slug: "%E6%81%8B%E6%84%9B",
      })
    ).toEqual({ tag_slug: "恋愛" });
  });

  it("The length bound counts the decoded slug", () => {
    const longest = "恋".repeat(255);

    expect(
      parseRouteParams(tagDetailParamsSchema, {
        tag_slug: encodeURIComponent(longest),
      })
    ).toEqual({ tag_slug: longest });
    expect(
      parseRouteParams(tagDetailParamsSchema, {
        tag_slug: encodeURIComponent(`${longest}愛`),
      })
    ).toBeNull();
  });

  it("Set a malformed escape sequence, or one that decodes to no slug, to null", () => {
    expect(
      parseRouteParams(tagDetailParamsSchema, { tag_slug: "%E6%81" })
    ).toBeNull();
    expect(
      parseRouteParams(tagDetailParamsSchema, { tag_slug: "%" })
    ).toBeNull();
    expect(
      parseRouteParams(tagDetailParamsSchema, { tag_slug: "%25" })
    ).toBeNull();
    expect(
      parseRouteParams(tagDetailParamsSchema, { tag_slug: "time%2Ftravel" })
    ).toBeNull();
  });

  it("Set a slug of a shape catalogslug never produces to null", () => {
    expect(
      parseRouteParams(tagDetailParamsSchema, { tag_slug: "-time-travel" })
    ).toBeNull();
    expect(
      parseRouteParams(tagDetailParamsSchema, { tag_slug: "time--travel" })
    ).toBeNull();
    expect(
      parseRouteParams(tagDetailParamsSchema, { tag_slug: "time travel" })
    ).toBeNull();
    expect(
      parseRouteParams(tagDetailParamsSchema, { tag_slug: "../series" })
    ).toBeNull();
    expect(
      parseRouteParams(tagDetailParamsSchema, { tag_slug: "" })
    ).toBeNull();
  });
});

describe("parseTagDetailSearchParams", () => {
  it("With nothing in the query, the tag is the newest page one, unnarrowed", () => {
    expect(parseTagDetailSearchParams({})).toEqual({
      free: false,
      order: "newest",
      status: "",
      token: "",
    });
  });

  it("Reads the sort and the two filters this screen still offers", () => {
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
  it("The sort alone is not a filter", () => {
    expect(
      isNarrowedTagSeries(parseTagDetailSearchParams({ order: "title" }))
    ).toBe(false);
  });

  it("Either filter narrows the tag", () => {
    expect(isNarrowedTagSeries(parseTagDetailSearchParams({ free: "1" }))).toBe(
      true
    );
    expect(
      isNarrowedTagSeries(parseTagDetailSearchParams({ status: "completed" }))
    ).toBe(true);
  });
});

describe("tagDetailPath", () => {
  it("Encodes the segment, which may hold letters of any script", () => {
    expect(tagDetailPath("time-travel")).toBe("/tags/time-travel");
    expect(tagDetailPath("恋愛")).toBe("/tags/%E6%81%8B%E6%84%9B");
  });
});

describe("tagDetailHref", () => {
  it("Construct a query under the tag's own path", () => {
    expect(
      tagDetailHref(
        "time-travel",
        parseTagDetailSearchParams({ free: "1", token: "djF8Zg" })
      )
    ).toBe("/tags/time-travel?free=1&token=djF8Zg");
  });

  it("The unnarrowed newest page one is the bare path", () => {
    expect(tagDetailHref("time-travel", parseTagDetailSearchParams({}))).toBe(
      "/tags/time-travel"
    );
  });
});
