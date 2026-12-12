import { describe, expect, it } from "vitest";

import { parseSettingsNoticeSearchParams } from "./search-params";

describe("parseSettingsNoticeSearchParams", () => {
  it("reads a notice code and the provider it names", () => {
    expect(
      parseSettingsNoticeSearchParams({
        notice: "linked_account_linked",
        provider: "google",
      })
    ).toEqual({ notice: "linked_account_linked", provider: "google" });
  });

  it("ignores a notice that is not one of its codes", () => {
    expect(
      parseSettingsNoticeSearchParams({
        notice: "Your account has been suspended.",
        provider: "nope",
      })
    ).toEqual({ notice: "", provider: "" });
    // The sign-in screen's notice is not one a settings screen shows.
    expect(
      parseSettingsNoticeSearchParams({ notice: "account_deleted" }).notice
    ).toBe("");
  });

  it("defaults to no notice when the query is missing", () => {
    expect(parseSettingsNoticeSearchParams({})).toEqual({
      notice: "",
      provider: "",
    });
  });
});
