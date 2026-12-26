import { describe, expect, it } from "vitest";

import { tenantCacheTag } from "./cache-tag";

describe("tenantCacheTag", () => {
  it("names a tenant's collection", () => {
    expect(tenantCacheTag("TENANT001", "episodes")).toBe(
      "tenant:TENANT001:episodes"
    );
  });

  it("names one record under its collection", () => {
    expect(tenantCacheTag("TENANT001", "episodes", "EPISODE001")).toBe(
      "tenant:TENANT001:episodes:EPISODE001"
    );
  });

  it("trims the tenant ID", () => {
    expect(tenantCacheTag(" TENANT001 ", "episodes")).toBe(
      "tenant:TENANT001:episodes"
    );
  });
});
