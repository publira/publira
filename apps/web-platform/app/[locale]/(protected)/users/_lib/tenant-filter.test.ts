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

  it("names a tenant chosen by key with its public ID beside it", () => {
    expect(
      tenantRequestFilter({
        addressTenantId: TENANT_KEY,
        filterTenantId: TENANT_KEY,
        tenantId: TENANT_KEY,
        tenantItems,
      })
    ).toEqual({
      addressTenantId: TENANT_KEY,
      addressTenantPublicId: "tenant_a",
      request: { tenantId: TENANT_KEY, tenantPublicId: "tenant_a" },
    });
  });

  // The server keys a page token by the field the request named the filter
  // with, so the token an older link carries keeps paging its list.
  it("keeps naming the tenant by the public ID an older link carries", () => {
    expect(
      tenantRequestFilter({
        addressTenantId: TENANT_KEY,
        filterTenantId: "tenant_a",
        tenantId: TENANT_KEY,
        tenantItems,
      })
    ).toEqual({
      addressTenantId: "tenant_a",
      addressTenantPublicId: "",
      request: { tenantPublicId: "tenant_a" },
    });
  });

  it("names the tenant a search picks by key, whatever the address held", () => {
    expect(
      tenantRequestFilter({
        addressTenantId: "",
        filterTenantId: "",
        tenantId: TENANT_KEY,
        tenantItems,
      })
    ).toEqual({
      addressTenantId: TENANT_KEY,
      addressTenantPublicId: "tenant_a",
      request: { tenantId: TENANT_KEY, tenantPublicId: "tenant_a" },
    });
  });

  // The previous release's server has no read that finds a tenant from its
  // key, so the public ID the select wrote beside it is what it filters by.
  it("names a tenant chosen by key with the public ID the address carries beside it", () => {
    expect(
      tenantRequestFilter({
        addressTenantId: TENANT_KEY,
        filterTenantId: TENANT_KEY,
        filterTenantPublicId: "tenant_a",
        tenantId: TENANT_KEY,
        tenantItems: [{ id: TENANT_KEY, publicId: "" }],
      })
    ).toEqual({
      addressTenantId: TENANT_KEY,
      addressTenantPublicId: "tenant_a",
      request: { tenantId: TENANT_KEY, tenantPublicId: "tenant_a" },
    });
  });

  it("names no tenant when none is chosen", () => {
    expect(
      tenantRequestFilter({
        addressTenantId: "",
        filterTenantId: "",
        tenantId: "",
        tenantItems: [],
      })
    ).toEqual({
      addressTenantId: "",
      addressTenantPublicId: "",
      request: { tenantPublicId: "" },
    });
  });
});
