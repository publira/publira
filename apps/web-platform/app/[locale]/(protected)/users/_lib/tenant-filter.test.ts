import { describe, expect, it } from "vitest";

import { resolveTenantFilter, tenantRequestFilter } from "./tenant-filter";

const matches = [{ id: "tenant_a" }, { id: "tenant_b" }] as const;

describe("resolveTenantFilter", () => {
  it("uses the tenant_id from the URL when there is no query", () => {
    expect(
      resolveTenantFilter({
        matches: [],
        searchOk: true,
        tenantId: "tenant_a",
        tenantQuery: "",
      })
    ).toEqual({ kind: "resolved", tenantId: "tenant_a" });
  });

  it("leaves the tenant unselected when there is no query or tenant_id", () => {
    expect(
      resolveTenantFilter({
        matches: [],
        searchOk: true,
        tenantId: "",
        tenantQuery: "",
      })
    ).toEqual({ kind: "unselected" });
  });

  it("keeps the existing tenant_id when searching fails", () => {
    expect(
      resolveTenantFilter({
        matches: [],
        searchOk: false,
        tenantId: "tenant_a",
        tenantQuery: "Press",
      })
    ).toEqual({ kind: "resolved", tenantId: "tenant_a" });
  });

  it("prefers a tenant_id included in the search results", () => {
    expect(
      resolveTenantFilter({
        matches,
        searchOk: true,
        tenantId: "tenant_b",
        tenantQuery: "Tenant",
      })
    ).toEqual({ kind: "resolved", tenantId: "tenant_b" });
  });

  it("selects the only candidate", () => {
    expect(
      resolveTenantFilter({
        matches: [{ id: "tenant_a" }],
        searchOk: true,
        tenantId: "",
        tenantQuery: "Press",
      })
    ).toEqual({ kind: "resolved", tenantId: "tenant_a" });
  });

  it("leaves the tenant unresolved without listing candidates when there are none", () => {
    expect(
      resolveTenantFilter({
        matches: [],
        searchOk: true,
        tenantId: "tenant_z",
        tenantQuery: "no-such-tenant",
      })
    ).toEqual({ kind: "none" });
  });

  it("leaves the tenant ambiguously unresolved when it is absent from multiple candidates", () => {
    expect(
      resolveTenantFilter({
        matches,
        searchOk: true,
        tenantId: "tenant_z",
        tenantQuery: "Tenant",
      })
    ).toEqual({ kind: "ambiguous" });
  });
});

describe("tenantRequestFilter", () => {
  const TENANT_KEY = "018f0f90-0001-7000-8000-00000000a001";
  const tenantItems = [{ id: TENANT_KEY, publicId: "tenant_a" }];

  it("names a tenant chosen by key, with its public ID in the links", () => {
    expect(
      tenantRequestFilter({
        filterTenantId: TENANT_KEY,
        tenantId: TENANT_KEY,
        tenantItems,
      })
    ).toEqual({
      addressTenantId: TENANT_KEY,
      addressTenantPublicId: "tenant_a",
      request: { tenantId: TENANT_KEY },
    });
  });

  it("names the tenant an older link's public ID reads back to by its key", () => {
    expect(
      tenantRequestFilter({
        filterTenantId: "tenant_a",
        tenantId: TENANT_KEY,
        tenantItems,
      })
    ).toEqual({
      addressTenantId: TENANT_KEY,
      addressTenantPublicId: "tenant_a",
      request: { tenantId: TENANT_KEY },
    });
  });

  it("keeps the public ID the address carries beside the key in the links", () => {
    expect(
      tenantRequestFilter({
        filterTenantId: TENANT_KEY,
        filterTenantPublicId: "tenant_a",
        tenantId: TENANT_KEY,
        tenantItems: [{ id: TENANT_KEY, publicId: "" }],
      })
    ).toEqual({
      addressTenantId: TENANT_KEY,
      addressTenantPublicId: "tenant_a",
      request: { tenantId: TENANT_KEY },
    });
  });

  // The API refuses a value that is not a key, where an empty one would
  // answer every tenant's users.
  it("names a tenant read back to no key by what the address carries", () => {
    expect(
      tenantRequestFilter({
        filterTenantId: "tenant_a",
        tenantId: "tenant_a",
        tenantItems: [],
      })
    ).toEqual({
      addressTenantId: "tenant_a",
      addressTenantPublicId: "",
      request: { tenantId: "tenant_a" },
    });
  });

  it("names no tenant when none is chosen", () => {
    expect(
      tenantRequestFilter({
        filterTenantId: "",
        tenantId: "",
        tenantItems: [],
      })
    ).toEqual({
      addressTenantId: "",
      addressTenantPublicId: "",
      request: { tenantId: "" },
    });
  });
});
