import { describe, expect, it } from "vitest";

import { parseLoginSearchParams } from "./search-params";

describe("parseLoginSearchParams", () => {
  it("reads a same-origin returnTo, a notice code, and a reset flag", () => {
    expect(
      parseLoginSearchParams({
        notice: "login_failed",
        reset: "done",
        returnTo: "/my",
      })
    ).toEqual({
      notice: "login_failed",
      resetDone: true,
      returnToPath: "/my",
      sessionRevoked: false,
      signUpClosed: false,
    });
  });

  it("neutralizes an open-redirect returnTo and drops a bad notice", () => {
    expect(
      parseLoginSearchParams({
        notice: ["login_failed", "rate_limited"],
        reason: "nope",
        reset: "nope",
        returnTo: "https://evil.example",
      })
    ).toEqual({
      notice: "",
      resetDone: false,
      returnToPath: "/",
      sessionRevoked: false,
      signUpClosed: false,
    });
  });

  it("ignores a notice that is not one of its codes", () => {
    expect(
      parseLoginSearchParams({
        notice: "Your account has been suspended.",
        returnTo: "/my",
      }).notice
    ).toBe("");
    // A settings screen's notice is not one the sign-in screen shows.
    expect(parseLoginSearchParams({ notice: "profile_updated" }).notice).toBe(
      ""
    );
  });

  it("defaults to the home path when the query is empty", () => {
    expect(parseLoginSearchParams({})).toEqual({
      notice: "",
      resetDone: false,
      returnToPath: "/",
      sessionRevoked: false,
      signUpClosed: false,
    });
  });

  it("Set up a re-login guide only for /login due to invalidation", () => {
    expect(
      parseLoginSearchParams({ reason: "session_revoked", returnTo: "/my" })
    ).toEqual({
      notice: "",
      resetDone: false,
      returnToPath: "/my",
      sessionRevoked: true,
      signUpClosed: false,
    });
  });

  it("Show the closed sign-up notice for a refused first sign-in", () => {
    expect(
      parseLoginSearchParams({ reason: "sign_up_closed", returnTo: "/my" })
    ).toEqual({
      notice: "",
      resetDone: false,
      returnToPath: "/my",
      sessionRevoked: false,
      signUpClosed: true,
    });
  });
});
