import { describe, expect, it } from "vitest";

import { exportUnavailableHref } from "#lib/royalty-period";

import { parseOpenMonthSearchParams } from "./search-params";

describe("parseOpenMonthSearchParams", () => {
  it("reads a YYYY-MM month", () => {
    expect(parseOpenMonthSearchParams({ period: " 2026-08 " })).toEqual({
      export_unavailable: false,
      period: "2026-08",
    });
  });

  it("leaves the month unset when none was asked for", () => {
    expect(parseOpenMonthSearchParams({})).toEqual({
      export_unavailable: false,
      period: "",
    });
  });

  it.each(["2026-13", "2026-8", "2026-08-01", "august"])(
    "drops %s rather than failing the page",
    (period) => {
      expect(parseOpenMonthSearchParams({ period })).toEqual({
        export_unavailable: false,
        period: "",
      });
    }
  );

  it("drops a repeated parameter", () => {
    expect(
      parseOpenMonthSearchParams({ period: ["2026-08", "2026-09"] })
    ).toEqual({ export_unavailable: false, period: "" });
  });

  it("reads the mark of a download the API could not answer", () => {
    const search = new URL(
      exportUnavailableHref("2026-08"),
      "https://admin.example.test"
    ).searchParams;

    expect(parseOpenMonthSearchParams(Object.fromEntries(search))).toEqual({
      export_unavailable: true,
      period: "2026-08",
    });
  });
});
