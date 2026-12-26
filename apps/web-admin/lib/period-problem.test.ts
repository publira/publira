import { describe, expect, it } from "vitest";

import { findPeriodProblem, MAX_PERIOD_DAYS } from "./period-problem";

const period = (start: string, end: string) => ({
  end: Temporal.PlainDate.from(end),
  start: Temporal.PlainDate.from(start),
});

describe("findPeriodProblem", () => {
  it.each([
    ["one day", "2026-10-01", "2026-10-01"],
    ["366 days across a leap day", "2024-01-01", "2024-12-31"],
    ["366 days across a year end", "2025-01-01", "2026-01-01"],
  ])("takes %s", (_label, start, end) => {
    expect(findPeriodProblem(period(start, end), MAX_PERIOD_DAYS)).toBeNull();
  });

  it("refuses a period that ends before it starts", () => {
    expect(
      findPeriodProblem(period("2026-10-01", "2026-09-30"), MAX_PERIOD_DAYS)
    ).toBe("reversed");
  });

  it("refuses 367 days", () => {
    expect(
      findPeriodProblem(period("2025-01-01", "2026-01-02"), MAX_PERIOD_DAYS)
    ).toBe("too_long");
  });

  it("holds the period to the limit it is given", () => {
    expect(findPeriodProblem(period("2026-10-01", "2026-10-07"), 7)).toBeNull();
    expect(findPeriodProblem(period("2026-10-01", "2026-10-08"), 7)).toBe(
      "too_long"
    );
  });
});
