import { describe, expect, it } from "vitest";

import {
  notificationsListHref,
  parseNotificationsSearchParams,
} from "./search-params";

describe("parseNotificationsSearchParams", () => {
  it("trims the spaces around a base64url token", () => {
    expect(parseNotificationsSearchParams({ token: " djF8Zg-_ " })).toEqual({
      token: "djF8Zg-_",
    });
  });

  it("reads a missing token as the first page", () => {
    expect(parseNotificationsSearchParams({})).toEqual({ token: "" });
  });

  it("drops a token that is repeated or not base64url", () => {
    expect(parseNotificationsSearchParams({ token: "djF8Zg==" })).toEqual({
      token: "",
    });
    expect(parseNotificationsSearchParams({ token: ["a", "b"] })).toEqual({
      token: "",
    });
  });
});

describe("notificationsListHref", () => {
  it("puts the token in the query, escaped", () => {
    expect(notificationsListHref("next/page")).toBe(
      "/notifications?token=next%2Fpage"
    );
  });

  it("links to the bare path without a token", () => {
    expect(notificationsListHref("")).toBe("/notifications");
  });
});
