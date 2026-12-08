import { describe, expect, it } from "vitest";

import { buildTenantsPath, parseTenantFilters } from "./search-params";

const allowedStatuses = new Set(["active", "suspended"]);

describe("parseTenantFilters", () => {
  it("normalizes the page token and filters", () => {
    expect(
      parseTenantFilters(
        {
          name: " Test Publishing ",
          status: " active ",
          token: " page-token ",
        },
        allowedStatuses
      )
    ).toEqual({
      name: "Test Publishing",
      status: "active",
      token: "page-token",
    });
  });

  it("keeps a cursor token longer than a typed filter value", () => {
    const token = "x".repeat(256);

    expect(parseTenantFilters({ token }, allowedStatuses).token).toBe(token);
  });

  it("uses the first page for a value that is not a cursor token", () => {
    expect(
      parseTenantFilters({ token: "next/page" }, allowedStatuses).token
    ).toBe("");
  });

  it("uses an empty value for multiple values or an invalid status", () => {
    expect(
      parseTenantFilters(
        {
          name: ["Test Publishing", "Sample Publishing"],
          status: "unknown",
          token: ["first", "second"],
        },
        allowedStatuses
      )
    ).toEqual({
      name: "",
      status: "",
      token: "",
    });
  });
});

describe("buildTenantsPath", () => {
  it("keeps filters and the page token in the URL", () => {
    expect(
      buildTenantsPath({
        name: "Test Publishing",
        status: "active",
        token: "next/page",
      })
    ).toBe("/tenants?name=Test+Publishing&status=active&token=next%2Fpage");
  });

  it("returns the list root when there are no conditions", () => {
    expect(buildTenantsPath({ name: "", status: "", token: "" })).toBe(
      "/tenants"
    );
  });
});
