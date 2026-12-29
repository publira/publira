import { parseRouteParams } from "@publira/utils/route-params";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { tagSlugSchema } from "./tag-slug";

const paramsSchema = z.object({ tag_slug: tagSlugSchema });

describe("tagSlugSchema", () => {
  it("passes a slug of hyphen-joined runs, trimmed", () => {
    expect(
      parseRouteParams(paramsSchema, { tag_slug: " time-travel " })
    ).toEqual({ tag_slug: "time-travel" });
  });

  it("keeps the letters of every script, because a slug is not a path slug", () => {
    expect(parseRouteParams(paramsSchema, { tag_slug: "恋愛" })).toEqual({
      tag_slug: "恋愛",
    });
  });

  it("reads a percent-encoded slug as the slug it encodes", () => {
    expect(
      parseRouteParams(paramsSchema, {
        tag_slug: "%E6%81%8B%E6%84%9B",
      })
    ).toEqual({ tag_slug: "恋愛" });
  });

  it("counts the length bound on the decoded slug", () => {
    const longest = "恋".repeat(255);

    expect(
      parseRouteParams(paramsSchema, {
        tag_slug: encodeURIComponent(longest),
      })
    ).toEqual({ tag_slug: longest });
    expect(
      parseRouteParams(paramsSchema, {
        tag_slug: encodeURIComponent(`${longest}愛`),
      })
    ).toBeNull();
  });

  it("reads a malformed escape sequence, or one that decodes to no slug, as null", () => {
    expect(parseRouteParams(paramsSchema, { tag_slug: "%E6%81" })).toBeNull();
    expect(parseRouteParams(paramsSchema, { tag_slug: "%" })).toBeNull();
    expect(parseRouteParams(paramsSchema, { tag_slug: "%25" })).toBeNull();
    expect(
      parseRouteParams(paramsSchema, { tag_slug: "time%2Ftravel" })
    ).toBeNull();
  });

  it("reads a slug of a shape catalogslug never produces as null", () => {
    expect(
      parseRouteParams(paramsSchema, { tag_slug: "-time-travel" })
    ).toBeNull();
    expect(
      parseRouteParams(paramsSchema, { tag_slug: "time--travel" })
    ).toBeNull();
    expect(
      parseRouteParams(paramsSchema, { tag_slug: "time travel" })
    ).toBeNull();
    expect(
      parseRouteParams(paramsSchema, { tag_slug: "../series" })
    ).toBeNull();
    expect(parseRouteParams(paramsSchema, { tag_slug: "" })).toBeNull();
  });
});
