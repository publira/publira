import { describe, expect, it } from "vitest";

import { parseReorderForm } from "./reorder-form";

const FIRST_ID = "018f0e6a-1000-7000-8000-000000000001";
const SECOND_ID = "018f0e6a-1000-7000-8000-000000000002";

const parse = (fields: Record<string, string>) => {
  const formData = new FormData();

  for (const [name, value] of Object.entries({
    expected_row_ids: JSON.stringify([FIRST_ID, SECOND_ID]),
    row_ids: JSON.stringify([SECOND_ID, FIRST_ID]),
    tenant_id: "TENANT001",
    ...fields,
  })) {
    formData.set(name, value);
  }

  return parseReorderForm(formData, {
    expectedIdsField: "expected_row_ids",
    failedMessage: "Could not change the order.",
    idsField: "row_ids",
    tenantMissingMessage: "Tenant ID is missing.",
  });
};

describe("parseReorderForm", () => {
  it("reads the new order beside the one it replaces", () => {
    expect(parse({})).toEqual({
      ok: true,
      value: {
        expectedIds: [FIRST_ID, SECOND_ID],
        ids: [SECOND_ID, FIRST_ID],
        tenantId: "TENANT001",
      },
    });
  });

  it.each([
    ["no row at all", { expected_row_ids: "[]", row_ids: "[]" }],
    ["fewer rows than the list had", { row_ids: JSON.stringify([FIRST_ID]) }],
    [
      "more rows than the list had",
      { expected_row_ids: JSON.stringify([FIRST_ID]) },
    ],
    ["an order that is not JSON", { row_ids: "[" }],
    [
      "an entry that is not a record ID",
      { row_ids: JSON.stringify([FIRST_ID, "SeedGNRAAAA1"]) },
    ],
  ])("refuses %s in the screen's own words", (_label, fields) => {
    expect(parse(fields)).toEqual({
      message: "Could not change the order.",
      ok: false,
    });
  });

  it("names a missing tenant ID, even beside an unreadable order", () => {
    expect(
      parse({ row_ids: JSON.stringify(["SeedGNRAAAA1"]), tenant_id: " " })
    ).toEqual({ message: "Tenant ID is missing.", ok: false });
  });
});
