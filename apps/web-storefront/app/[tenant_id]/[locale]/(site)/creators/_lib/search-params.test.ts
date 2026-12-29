import { describe, expect, it } from "vitest";

import {
  creatorsListHref,
  parseCreatorsListSearchParams,
} from "./search-params";

// Token normalization itself is covered by `searchParamCursorToken` in `@publira/utils`; these
// only pin down that this list is wired to it and points at `/creators`.
describe("parseCreatorsListSearchParams", () => {
  it("trims the spaces around a base64url token", () => {
    expect(parseCreatorsListSearchParams({ token: " djF8Zg-_ " })).toEqual({
      token: "djF8Zg-_",
    });
  });

  it("reads a missing token as the first page", () => {
    expect(parseCreatorsListSearchParams({})).toEqual({ token: "" });
  });

  it("drops a token that is repeated or not base64url", () => {
    expect(parseCreatorsListSearchParams({ token: "djF8Zg==" })).toEqual({
      token: "",
    });
    expect(parseCreatorsListSearchParams({ token: ["a", "b"] })).toEqual({
      token: "",
    });
  });
});

describe("creatorsListHref", () => {
  it("puts the token in the query", () => {
    expect(creatorsListHref("djF8Zg")).toBe("/creators?token=djF8Zg");
  });

  it("links to the bare path without a token", () => {
    expect(creatorsListHref("")).toBe("/creators");
  });
});
