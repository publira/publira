import { describe, expect, it } from "vitest";

import {
  announcementsListHref,
  parseAnnouncementsListSearchParams,
} from "./search-params";

// Token normalization itself is covered by `searchParamCursorToken` in `@publira/utils`; these
// only pin down that this list is wired to it and points at `/announcements`.
describe("parseAnnouncementsListSearchParams", () => {
  it("trims the spaces around a base64url token", () => {
    expect(parseAnnouncementsListSearchParams({ token: " djF8Zg-_ " })).toEqual(
      {
        token: "djF8Zg-_",
      }
    );
  });

  it("reads a missing token as the first page", () => {
    expect(parseAnnouncementsListSearchParams({})).toEqual({ token: "" });
  });

  it("drops a token that is repeated or not base64url", () => {
    expect(parseAnnouncementsListSearchParams({ token: "djF8Zg==" })).toEqual({
      token: "",
    });
    expect(parseAnnouncementsListSearchParams({ token: ["a", "b"] })).toEqual({
      token: "",
    });
  });
});

describe("announcementsListHref", () => {
  it("puts the token in the query", () => {
    expect(announcementsListHref("djF8Zg")).toBe("/announcements?token=djF8Zg");
  });

  it("links to the bare path without a token", () => {
    expect(announcementsListHref("")).toBe("/announcements");
  });
});
