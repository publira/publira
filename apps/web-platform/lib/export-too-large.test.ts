import { describe, expect, it } from "vitest";

import { exportTooLargeHref, parseExportTooLarge } from "./export-too-large";

describe("exportTooLargeHref", () => {
  it("starts the query of a path that has none", () => {
    expect(exportTooLargeHref("/audit-logs", 100_000)).toBe(
      "/audit-logs?export_too_large=100000"
    );
  });

  it("adds to the query a path already has", () => {
    expect(exportTooLargeHref("/audit-logs?from=2026-04-01", 100_000)).toBe(
      "/audit-logs?from=2026-04-01&export_too_large=100000"
    );
  });
});

describe("parseExportTooLarge", () => {
  it("reads the bound a refused download came back with", () => {
    expect(parseExportTooLarge("100000")).toBe(100_000);
  });

  it.each([undefined, "", "0", "-1", "1.5", "many"])("is 0 for %o", (value) => {
    expect(parseExportTooLarge(value)).toBe(0);
  });
});
