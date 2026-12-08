import { describe, expect, it } from "vitest";

import { cursorPageHref } from "./cursor-page";

describe("cursorPageHref", () => {
  it("safely escapes tokens for query strings", () => {
    expect(cursorPageHref("/operators", "next/page")).toBe(
      "/operators?token=next%2Fpage"
    );
  });

  it("returns to the first page when the token is empty", () => {
    expect(cursorPageHref("/operators", "")).toBe("/operators");
  });
});
