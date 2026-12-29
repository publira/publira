import { describe, expect, it } from "vitest";

import { cursorPageHref } from "./cursor-page";

describe("cursorPageHref", () => {
  it("puts the token in the query", () => {
    expect(cursorPageHref("/series", "djF8Zg")).toBe("/series?token=djF8Zg");
  });

  it("links to the bare path without a token", () => {
    expect(cursorPageHref("/series", "")).toBe("/series");
  });

  it("escapes the token in the query", () => {
    expect(cursorPageHref("/announcements", "a+b/c")).toBe(
      "/announcements?token=a%2Bb%2Fc"
    );
  });
});
