import { describe, expect, it } from "vitest";

import {
  creatorDetailHref,
  parseCreatorDetailSearchParams,
} from "./search-params";

// Token normalization itself is covered by `searchParamCursorToken` in `@publira/utils`; these
// only pin down that this detail route is wired to it and points at the
// creator.
describe("parseCreatorDetailSearchParams", () => {
  it("trims the spaces around a base64url token", () => {
    expect(parseCreatorDetailSearchParams({ token: " djF8Zg-_ " })).toEqual({
      token: "djF8Zg-_",
    });
  });

  it("reads a missing token as the first page", () => {
    expect(parseCreatorDetailSearchParams({})).toEqual({ token: "" });
  });

  it("drops a token that is repeated or not base64url", () => {
    expect(parseCreatorDetailSearchParams({ token: "djF8Zg==" })).toEqual({
      token: "",
    });
    expect(parseCreatorDetailSearchParams({ token: ["a", "b"] })).toEqual({
      token: "",
    });
  });
});

describe("creatorDetailHref", () => {
  it("puts the token in the query", () => {
    expect(creatorDetailHref("CREATOR_A", "djF8Zg")).toBe(
      "/creators/CREATOR_A?token=djF8Zg"
    );
  });

  it("links to the bare path without a token", () => {
    expect(creatorDetailHref("CREATOR_A", "")).toBe("/creators/CREATOR_A");
  });
});
