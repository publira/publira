import { describe, expect, it } from "vitest";

import { parseAcceptInviteSearchParams } from "./search-params";

const VALID_TOKEN = "c".repeat(64);

describe("parseAcceptInviteSearchParams", () => {
  it("keeps a 64-char hex token", () => {
    expect(parseAcceptInviteSearchParams({ token: VALID_TOKEN })).toEqual({
      providerNotice: null,
      token: VALID_TOKEN,
    });
  });

  it("drops a missing or malformed token", () => {
    expect(parseAcceptInviteSearchParams({})).toMatchObject({
      token: "",
    });
    expect(
      parseAcceptInviteSearchParams({ token: ["a".repeat(64), "b".repeat(64)] })
    ).toMatchObject({
      token: "",
    });
  });

  it("reads why a sign-in to a provider did not accept the invitation", () => {
    expect(
      parseAcceptInviteSearchParams({
        notice: "link_after_sign_in",
        provider: "google",
        token: VALID_TOKEN,
      })
    ).toEqual({
      providerNotice: { notice: "link_after_sign_in", provider: "google" },
      token: VALID_TOKEN,
    });
  });
});
