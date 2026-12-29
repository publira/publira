import { describe, expect, it } from "vitest";

import { followsListHref, parseFollowsSearchParams } from "./search-params";

describe("parseFollowsSearchParams", () => {
  it("trims the spaces around a base64url token", () => {
    expect(parseFollowsSearchParams({ token: " djF8Zg-_ " })).toEqual({
      token: "djF8Zg-_",
    });
  });

  it("reads a missing token as the first page", () => {
    expect(parseFollowsSearchParams({})).toEqual({ token: "" });
  });

  it("drops a token that is repeated or not base64url", () => {
    expect(parseFollowsSearchParams({ token: "djF8Zg==" })).toEqual({
      token: "",
    });
    expect(parseFollowsSearchParams({ token: ["a", "b"] })).toEqual({
      token: "",
    });
  });
});

describe("followsListHref", () => {
  it("puts the token in the query, escaped", () => {
    expect(followsListHref("next/page")).toBe(
      "/settings/follows?token=next%2Fpage"
    );
  });

  it("links to the bare path without a token", () => {
    expect(followsListHref("")).toBe("/settings/follows");
  });
});
