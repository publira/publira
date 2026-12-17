import { describe, expect, it } from "vitest";

import { buildUsersPath, parseUsersFilters } from "./search-params";

describe("parseUsersFilters", () => {
  it("normalizes filters and the page token", () => {
    expect(
      parseUsersFilters({
        created_from: " 2026-03-01 ",
        created_to: "2026-03-02",
        email: " John+news@Example.com ",
        limit: "10",
        status: " active ",
        tenant_id: " 018f0f90-0001-7000-8000-00000000a001 ",
        tenant_public_id: " tenant_a ",
        tenant_q: " Press ",
        token: "djF8Zg",
      })
    ).toEqual({
      createdFrom: "2026-03-01",
      createdTo: "2026-03-02",
      email: "John+news@Example.com",
      limit: 10,
      status: "active",
      tenantId: "018f0f90-0001-7000-8000-00000000a001",
      tenantPublicId: "tenant_a",
      tenantQuery: "Press",
      token: "djF8Zg",
    });
  });

  it("uses defaults for multiple or invalid values", () => {
    expect(
      parseUsersFilters({
        created_from: "2026-02-30",
        created_to: ["2026-03-01", "2026-03-02"],
        email: ["a@example.com", "b@example.com"],
        limit: "7",
        status: "unknown",
        tenant_id: ["tenant_a", "tenant_b"],
        tenant_public_id: ["tenant_a", "tenant_b"],
        tenant_q: ["Press", "Other Press"],
        token: ["first", "second"],
      })
    ).toEqual({
      createdFrom: "",
      createdTo: "",
      email: "",
      limit: 20,
      status: "",
      tenantId: "",
      tenantPublicId: "",
      tenantQuery: "",
      token: "",
    });
  });
});

describe("buildUsersPath", () => {
  it("keeps filters and the page token in the URL", () => {
    expect(
      buildUsersPath({
        createdFrom: "2026-03-01",
        createdTo: "2026-03-02",
        email: "reader@example.com",
        limit: 10,
        status: "suspended",
        tenantId: "018f0f90-0001-7000-8000-00000000a001",
        tenantPublicId: "tenant_a",
        tenantQuery: "Press",
        token: "next-page",
      })
    ).toBe(
      "/users?email=reader%40example.com&status=suspended&tenant_id=018f0f90-0001-7000-8000-00000000a001&tenant_public_id=tenant_a&tenant_q=Press&created_from=2026-03-01&created_to=2026-03-02&limit=10&token=next-page"
    );
  });

  it("returns the list root when there are no conditions", () => {
    expect(
      buildUsersPath({
        createdFrom: "",
        createdTo: "",
        email: "",
        limit: 20,
        status: "",
        tenantId: "",
        tenantPublicId: "",
        tenantQuery: "",
        token: "",
      })
    ).toBe("/users");
  });
});
