import { describe, expect, it } from "vitest";

import { parseConfirmPasswordSearchParams } from "./search-params";

const VALID_TOKEN = "a".repeat(64);

describe("parseConfirmPasswordSearchParams", () => {
  it("reads a valid token", () => {
    expect(parseConfirmPasswordSearchParams({ token: VALID_TOKEN })).toEqual({
      providerNotice: null,
      status: "",
      token: VALID_TOKEN,
    });
  });

  it("keeps an explicit failure status and drops a malformed token", () => {
    expect(
      parseConfirmPasswordSearchParams({
        status: "expired",
        token: "not-a-token",
      })
    ).toEqual({
      providerNotice: null,
      status: "expired",
      token: "",
    });
  });

  it("ignores an unknown status", () => {
    expect(parseConfirmPasswordSearchParams({ status: "nope" })).toEqual({
      providerNotice: null,
      status: "",
      token: "",
    });
  });

  it("reads why a sign-in to a provider did not set the account up", () => {
    expect(
      parseConfirmPasswordSearchParams({
        notice: "linked_elsewhere",
        provider: "microsoft",
        token: VALID_TOKEN,
      })
    ).toMatchObject({
      providerNotice: { notice: "linked_elsewhere", provider: "microsoft" },
    });
  });
});
