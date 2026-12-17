import { describe, expect, it } from "vitest";

import { parseAuditLogFilters } from "./search-params";

const allowedActions = new Set(["series_created"]);

describe("parseAuditLogFilters", () => {
  it("normalizes the page token and the filters", () => {
    expect(
      parseAuditLogFilters(
        {
          action: " series_created ",
          actor: " 018f0e6d-1000-7000-8000-000000000001 ",
          actor_public_id: " USER001 ",
          from: "2026-08-01",
          to: "2026-08-10",
          token: " page-token ",
        },
        allowedActions
      )
    ).toEqual({
      action: "series_created",
      actor: "018f0e6d-1000-7000-8000-000000000001",
      actorPublicId: "USER001",
      from: "2026-08-01",
      to: "2026-08-10",
      token: "page-token",
    });
  });

  it("keeps the next-page token of a list filtered by an action and a period", () => {
    // What the server issues once an action and both ends of the period are
    // set: the filters ride in the token, so it outgrows a typed filter value.
    const token = Buffer.from(
      [
        "v1",
        "f",
        encodeURIComponent(
          "created_at_desc+action:series_created+from:2026-08-01T00%3A00%3A00Z+to:2026-08-10T14%3A59%3A59.999999999Z"
        ),
        encodeURIComponent("2026-08-05T01:02:03.123456789Z"),
        "00000000-0000-0000-0000-000000000000",
        "inclusive",
      ].join("|"),
      "utf-8"
    ).toString("base64url");

    expect(token.length).toBeGreaterThan(255);
    expect(
      parseAuditLogFilters(
        {
          action: "series_created",
          from: "2026-08-01",
          to: "2026-08-10",
          token,
        },
        allowedActions
      ).token
    ).toBe(token);
  });

  it("empties repeated and invalid filter values", () => {
    expect(
      parseAuditLogFilters(
        {
          action: "unknown",
          actor: ["USER001", "USER002"],
          actor_public_id: ["USER001", "USER002"],
          from: "2026/08/01",
          to: "",
          token: ["first", "second"],
        },
        allowedActions
      )
    ).toEqual({
      action: "",
      actor: "",
      actorPublicId: "",
      from: "",
      to: "",
      token: "",
    });
  });
});
