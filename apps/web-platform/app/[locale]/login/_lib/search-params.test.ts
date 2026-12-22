import { describe, expect, it } from "vitest";

import { parseLoginSearchParams } from "./search-params";

describe("parseLoginSearchParams", () => {
  it("keeps a same-origin next path and a reset flag", () => {
    expect(
      parseLoginSearchParams({ next: "/operators", reset: "done" })
    ).toEqual({
      nextPath: "/operators",
      passwordResetDone: true,
      sessionRevoked: false,
      setupDone: false,
    });
  });

  it("neutralizes an open redirect and ignores an unknown reset value", () => {
    expect(
      parseLoginSearchParams({
        next: "https://evil.example",
        reset: "nope",
      })
    ).toEqual({
      nextPath: "/",
      passwordResetDone: false,
      sessionRevoked: false,
      setupDone: false,
    });
  });

  it("sets a reauthentication reason for expiry-related /login routes", () => {
    expect(
      parseLoginSearchParams({ next: "/tenants", reason: "session_revoked" })
    ).toEqual({
      nextPath: "/tenants",
      passwordResetDone: false,
      sessionRevoked: true,
      setupDone: false,
    });
  });

  it("reads the finished first-run setup and ignores any other setup value", () => {
    expect(parseLoginSearchParams({ setup: "done" }).setupDone).toBe(true);
    expect(parseLoginSearchParams({ setup: "nope" }).setupDone).toBe(false);
  });

  it("ignores an unknown reason", () => {
    expect(parseLoginSearchParams({ reason: "whatever" })).toEqual({
      nextPath: "/",
      passwordResetDone: false,
      sessionRevoked: false,
      setupDone: false,
    });
  });
});
