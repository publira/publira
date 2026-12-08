import { describe, expect, it } from "vitest";

import { cursorPageHref } from "./cursor-page";

describe("cursorPageHref", () => {
  it("Construct a query with token", () => {
    expect(cursorPageHref("/series", "djF8Zg")).toBe("/series?token=djF8Zg");
  });

  it("If token is empty, return to first page", () => {
    expect(cursorPageHref("/series", "")).toBe("/series");
  });

  it("Safely escape token as a query string", () => {
    expect(cursorPageHref("/announcements", "a+b/c")).toBe(
      "/announcements?token=a%2Bb%2Fc"
    );
  });
});
