import { describe, expect, it } from "vitest";

import {
  buildMembersPath,
  parseMemberInvitationFilters,
} from "./search-params";

describe("parseMemberInvitationFilters", () => {
  it("accepts both page tokens without their surrounding whitespace", () => {
    expect(
      parseMemberInvitationFilters({
        members_token: " djF8Yg ",
        token: " page-token ",
      })
    ).toEqual({
      membersToken: "djF8Yg",
      token: "page-token",
    });
  });

  it("keeps a cursor token longer than a typed filter value", () => {
    const token = "x".repeat(256);

    expect(parseMemberInvitationFilters({ token }).token).toBe(token);
  });

  it("uses an empty string for multiple or missing values", () => {
    expect(
      parseMemberInvitationFilters({
        members_token: ["first", "second"],
        token: ["first", "second"],
      })
    ).toEqual({
      membersToken: "",
      token: "",
    });
    expect(parseMemberInvitationFilters({})).toEqual({
      membersToken: "",
      token: "",
    });
  });
});

describe("buildMembersPath", () => {
  it("keeps invitation and member tokens in the URL", () => {
    expect(
      buildMembersPath("tenant_seifuu", {
        membersToken: "members/page",
        token: "next/page",
      })
    ).toBe(
      "/tenants/tenant_seifuu/members?token=next%2Fpage&members_token=members%2Fpage"
    );
  });

  it("returns the members root when there is no token", () => {
    expect(
      buildMembersPath("tenant_seifuu", {
        membersToken: "",
        token: "",
      })
    ).toBe("/tenants/tenant_seifuu/members");
  });

  it("URL-encodes the tenant ID", () => {
    expect(
      buildMembersPath("tenant/with space", {
        membersToken: "",
        token: "",
      })
    ).toBe("/tenants/tenant%2Fwith%20space/members");
  });
});
