import { describe, expect, it } from "vitest";

import { labelDetailHref, parseLabelDetailSearchParams } from "./search-params";

// Token normalization itself is covered by `searchParamCursorToken` in `@publira/utils`; these
// only pin down that this detail route is wired to it and points at the
// label.
describe("parseLabelDetailSearchParams", () => {
  it("trims the spaces around a base64url token", () => {
    expect(parseLabelDetailSearchParams({ token: " djF8Zg-_ " })).toEqual({
      token: "djF8Zg-_",
    });
  });

  it("reads a missing token as the first page", () => {
    expect(parseLabelDetailSearchParams({})).toEqual({ token: "" });
  });

  it("drops a token that is repeated or not base64url", () => {
    expect(parseLabelDetailSearchParams({ token: "djF8Zg==" })).toEqual({
      token: "",
    });
    expect(parseLabelDetailSearchParams({ token: ["a", "b"] })).toEqual({
      token: "",
    });
  });
});

describe("labelDetailHref", () => {
  it("puts the token in the query", () => {
    expect(labelDetailHref("LABEL_A", "djF8Zg")).toBe(
      "/labels/LABEL_A?token=djF8Zg"
    );
  });

  it("links to the bare path without a token", () => {
    expect(labelDetailHref("LABEL_A", "")).toBe("/labels/LABEL_A");
  });
});
