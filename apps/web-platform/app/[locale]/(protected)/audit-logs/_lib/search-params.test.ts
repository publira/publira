import { describe, expect, it } from "vitest";

import { parseAuditLogFilters } from "./search-params";

describe("parseAuditLogFilters", () => {
  it("returns normalized filters and page token", () => {
    expect(
      parseAuditLogFilters({
        action: " operator_created ",
        actor_user_id: " 018f0e6d-1000-7000-8000-000000000001 ",
        actor_user_public_id: " user_1 ",
        created_from: " 2026-01-01 ",
        created_to: "2026-01-31",
        tenant_id: " tenant_a ",
        token: "djF8Zg",
      })
    ).toEqual({
      action: "operator_created",
      actorUserId: "018f0e6d-1000-7000-8000-000000000001",
      actorUserPublicId: "user_1",
      createdFrom: "2026-01-01",
      createdTo: "2026-01-31",
      tenantPublicId: "tenant_a",
      token: "djF8Zg",
    });
  });

  it("falls back to defaults for invalid values", () => {
    expect(
      parseAuditLogFilters({
        action: "Operator-Created",
        actor_user_id: "user_1",
        actor_user_public_id: ["a", "b"],
        created_from: "2026-02-30",
        created_to: "yesterday",
        tenant_id: ["tenant_a", "tenant_b"],
        token: ["first", "second"],
      })
    ).toEqual({
      action: "",
      actorUserId: "",
      actorUserPublicId: "",
      createdFrom: "",
      createdTo: "",
      tenantPublicId: "",
      token: "",
    });
  });

  it("keeps a well-formed action the console has no option for", () => {
    expect(
      parseAuditLogFilters({ action: "platform_newer_setting_updated" }).action
    ).toBe("platform_newer_setting_updated");
  });

  it.each([
    "Operator_Created",
    "operator-created",
    "operator__created",
    "_operator_created",
    "operator_created_",
    "1operator_created",
  ])("empties the malformed action %s", (action) => {
    expect(parseAuditLogFilters({ action }).action).toBe("");
  });
});
