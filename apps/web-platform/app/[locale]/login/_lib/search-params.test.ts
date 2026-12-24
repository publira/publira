import { describe, expect, it } from "vitest";

import { parseLoginSearchParams } from "./search-params";

describe("parseLoginSearchParams", () => {
  it("keeps a same-origin next path and a reset flag", () => {
    expect(
      parseLoginSearchParams({ next: "/operators", reset: "done" })
    ).toEqual({
      nextPath: "/operators",
      passwordResetDone: true,
      providerNotice: null,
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
      providerNotice: null,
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
      providerNotice: null,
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
      providerNotice: null,
      sessionRevoked: false,
      setupDone: false,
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
