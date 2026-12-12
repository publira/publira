import { describe, expect, it } from "vitest";

import { parseConfirmEmailSearchParams } from "./search-params";

const VALID_TOKEN = "b".repeat(64);

describe("parseConfirmEmailSearchParams", () => {
  it("keeps a 64-char hex token", () => {
    expect(parseConfirmEmailSearchParams({ token: VALID_TOKEN })).toEqual({
      status: "",
      token: VALID_TOKEN,
    });
  });

  it("drops a missing or malformed token", () => {
    expect(parseConfirmEmailSearchParams({})).toEqual({
      status: "",
      token: "",
    });
    expect(parseConfirmEmailSearchParams({ token: "short" })).toEqual({
      status: "",
      token: "",
    });
  });

  it("keeps an outcome the Action reports and ignores an unknown one", () => {
    expect(
      parseConfirmEmailSearchParams({ status: "pending_new_email" })
    ).toEqual({ status: "pending_new_email", token: "" });
    expect(parseConfirmEmailSearchParams({ status: "nope" })).toEqual({
      status: "",
      token: "",
    });
  });
});
