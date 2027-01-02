import { describe, expect, it } from "vitest";

import { parseVerifySearchParams } from "./search-params";

const VALID_TOKEN = "d".repeat(64);

describe("parseVerifySearchParams", () => {
  it("reads a valid token and drops a malformed one", () => {
    expect(parseVerifySearchParams({ token: VALID_TOKEN })).toEqual({
      returnTo: "/",
      status: "",
      token: VALID_TOKEN,
    });
    expect(parseVerifySearchParams({ token: ["a", "b"] })).toEqual({
      returnTo: "/",
      status: "",
      token: "",
    });
  });

  it("keeps a page of the site to return to and drops another site's", () => {
    expect(
      parseVerifySearchParams({ returnTo: "/series/abc", status: "verified" })
    ).toEqual({ returnTo: "/series/abc", status: "verified", token: "" });
    expect(
      parseVerifySearchParams({
        returnTo: "https://evil.example",
        status: "verified",
      })
    ).toEqual({ returnTo: "/", status: "verified", token: "" });
  });

  it("keeps an outcome the Action reports and ignores an unknown one", () => {
    expect(parseVerifySearchParams({ status: "verified" })).toEqual({
      returnTo: "/",
      status: "verified",
      token: "",
    });
    expect(parseVerifySearchParams({ status: "nope" })).toEqual({
      returnTo: "/",
      status: "",
      token: "",
    });
  });
});
