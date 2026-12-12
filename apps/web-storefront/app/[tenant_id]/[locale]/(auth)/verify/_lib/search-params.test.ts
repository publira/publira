import { describe, expect, it } from "vitest";

import { parseVerifySearchParams } from "./search-params";

const VALID_TOKEN = "d".repeat(64);

describe("parseVerifySearchParams", () => {
  it("reads a valid token and drops a malformed one", () => {
    expect(parseVerifySearchParams({ token: VALID_TOKEN })).toEqual({
      status: "",
      token: VALID_TOKEN,
    });
    expect(parseVerifySearchParams({ token: ["a", "b"] })).toEqual({
      status: "",
      token: "",
    });
  });

  it("keeps an outcome the Action reports and ignores an unknown one", () => {
    expect(parseVerifySearchParams({ status: "verified" })).toEqual({
      status: "verified",
      token: "",
    });
    expect(parseVerifySearchParams({ status: "nope" })).toEqual({
      status: "",
      token: "",
    });
  });
});
