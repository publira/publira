import { describe, expect, it } from "vitest";

import { parseUnsubscribeSearchParams } from "./search-params";

const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJyZWFkZXIifQ.c2lnbmF0dXJl";

describe("parseUnsubscribeSearchParams", () => {
  it("reads the token a mail's link carries and drops a malformed one", () => {
    expect(parseUnsubscribeSearchParams({ token: TOKEN })).toEqual({
      category: "",
      status: "",
      token: TOKEN,
    });
    expect(parseUnsubscribeSearchParams({ token: "a b" })).toEqual({
      category: "",
      status: "",
      token: "",
    });
  });

  it("keeps the outcome the Action reports and ignores an unknown one", () => {
    expect(
      parseUnsubscribeSearchParams({
        category: "announcements",
        status: "unsubscribed",
      })
    ).toEqual({ category: "announcements", status: "unsubscribed", token: "" });
    expect(
      parseUnsubscribeSearchParams({ category: "nope", status: "nope" })
    ).toEqual({ category: "", status: "", token: "" });
  });
});
