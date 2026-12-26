import { describe, expect, it } from "vitest";

import { formatRatingAverage } from "./format-rating-average";

describe("formatRatingAverage", () => {
  it.each(["en", "ja"] as const)("keeps one decimal place in %s", (locale) => {
    expect(formatRatingAverage(4, { locale })).toBe("4.0");
    expect(formatRatingAverage(4.25, { locale })).toBe("4.3");
    expect(formatRatingAverage(3.94, { locale })).toBe("3.9");
  });
});
