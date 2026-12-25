import { describe, expect, it } from "vitest";

import { parseLoginSearchParams } from "./search-params";

describe("parseLoginSearchParams", () => {
  it("reads a same-origin next path and flash flags", () => {
    expect(
      parseLoginSearchParams({
        invited: "done",
        next: "/series",
        reset: "done",
      })
    ).toEqual({
      invitedDone: true,
      nextPath: "/series",
      passwordResetDone: true,
      providerNotice: null,
      sessionRevoked: false,
    });
  });

  it("neutralizes an open-redirect next and drops unknown flags", () => {
    expect(
      parseLoginSearchParams({
        invited: "nope",
        next: "https://evil.example",
        reset: "nope",
      })
    ).toEqual({
      invitedDone: false,
      nextPath: "/",
      passwordResetDone: false,
      providerNotice: null,
      sessionRevoked: false,
    });
  });

  it("defaults to the home path when the query is empty", () => {
    expect(parseLoginSearchParams({})).toEqual({
      invitedDone: false,
      nextPath: "/",
      passwordResetDone: false,
      providerNotice: null,
      sessionRevoked: false,
    });
  });

  it("reads the revoked-session marker and keeps the return path", () => {
    expect(
      parseLoginSearchParams({ next: "/series", reason: "session_revoked" })
    ).toMatchObject({
      nextPath: "/series",
      sessionRevoked: true,
    });
  });

  it("ignores an unknown reason", () => {
    expect(parseLoginSearchParams({ reason: "whatever" })).toMatchObject({
      sessionRevoked: false,
    });
  });

  it("reads what a sign-in to a provider came to", () => {
    expect(
      parseLoginSearchParams({ notice: "not_linked", provider: "google" })
        .providerNotice
    ).toEqual({ notice: "not_linked", provider: "google" });
  });

  it.each([
    [{ notice: "not_linked" }],
    [{ notice: "nope", provider: "google" }],
    [{ notice: "failed", provider: "apple" }],
  ])("ignores half a notice (%#)", (input) => {
    expect(parseLoginSearchParams(input).providerNotice).toBeNull();
  });
});
