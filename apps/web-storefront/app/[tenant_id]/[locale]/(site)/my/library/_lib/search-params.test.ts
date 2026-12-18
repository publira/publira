import { describe, expect, it } from "vitest";

import { parsePurchasesSearchParams, purchasesListHref } from "./search-params";

describe("parsePurchasesSearchParams", () => {
  it("Normalize valid tokens", () => {
    expect(parsePurchasesSearchParams({ token: " djF8Zg-_ " })).toEqual({
      downloadFailed: false,
      token: "djF8Zg-_",
    });
  });

  it("Invalid tokens are returned to the first page", () => {
    expect(parsePurchasesSearchParams({ token: "not/a/token" })).toEqual({
      downloadFailed: false,
      token: "",
    });
  });

  it("reads the mark a failed download comes back with", () => {
    expect(parsePurchasesSearchParams({ download_failed: "1" })).toEqual({
      downloadFailed: true,
      token: "",
    });
  });

  it("ignores any other value of that mark", () => {
    expect(parsePurchasesSearchParams({ download_failed: "maybe" })).toEqual({
      downloadFailed: false,
      token: "",
    });
  });
});

describe("purchasesListHref", () => {
  it("Assemble purchase list URL with token", () => {
    expect(purchasesListHref("next/page")).toBe(
      "/my/library?token=next%2Fpage"
    );
  });
});
