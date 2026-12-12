import { describe, expect, it } from "vitest";

import { parseConfirmEmailSearchParams } from "./search-params";

const VALID_TOKEN = "c".repeat(64);

describe("parseConfirmEmailSearchParams", () => {
  it("reads a valid token and drops a malformed one", () => {
    expect(parseConfirmEmailSearchParams({ token: VALID_TOKEN })).toEqual({
      status: "",
      token: VALID_TOKEN,
    });
    expect(parseConfirmEmailSearchParams({ token: "nope" })).toEqual({
      status: "",
      token: "",
    });
    expect(parseConfirmEmailSearchParams({})).toEqual({
      status: "",
      token: "",
    });
  });

  it("keeps an outcome the Action reports and ignores an unknown one", () => {
    expect(parseConfirmEmailSearchParams({ status: "changed" })).toEqual({
      status: "changed",
      token: "",
    });
    expect(parseConfirmEmailSearchParams({ status: "nope" })).toEqual({
      status: "",
      token: "",
    });
  });
});
