import { describe, expect, it } from "vitest";

import { campaignBannerNameIssue } from "./campaign-banner-name";

const now = Temporal.Instant.from("2099-06-15T00:00:00Z");

const summer = {
  altText: "Summer sale",
  endsAt: "2099-07-01T00:00:00Z",
  id: "summer",
  linkUrl: "/series/SERIES001",
  startsAt: "2099-06-01T00:00:00Z",
};

const namesake = { ...summer, id: "namesake", linkUrl: "/labels/LABEL001" };

describe("campaignBannerNameIssue", () => {
  it.each(["", " \u3000"])("reports %j as no name", (altText) => {
    const banner = { ...summer, altText };

    expect(campaignBannerNameIssue(banner, [banner], now)).toEqual({
      kind: "missing",
    });
  });

  it("finds nothing wrong with a name no other banner has", () => {
    const other = { ...namesake, altText: "Winter sale" };

    expect(campaignBannerNameIssue(summer, [summer, other], now)).toBeNull();
  });

  it("reports a name repeated by a banner that leads elsewhere", () => {
    expect(campaignBannerNameIssue(summer, [summer, namesake], now)).toEqual({
      kind: "repeated",
      linkUrl: "/labels/LABEL001",
    });
  });

  it.each(["SUMMER SALE", "Summer  sale", "Ｓｕｍｍｅｒ sale"])(
    "takes %j for the same name, as it is heard",
    (altText) => {
      expect(
        campaignBannerNameIssue(summer, [summer, { ...namesake, altText }], now)
      ).toMatchObject({ kind: "repeated" });
    }
  );

  it.each([
    ["/series/SERIES001", "/series/SERIES001"],
    ["https://example.com", "https://EXAMPLE.com/"],
  ])("lets banners that both lead to %s share a name", (linkUrl, sameLink) => {
    const banner = { ...summer, linkUrl };
    const other = { ...namesake, linkUrl: sameLink };

    expect(campaignBannerNameIssue(banner, [banner, other], now)).toBeNull();
  });

  // One banner may end at the instant the next begins, and the two are then
  // never on the site together.
  it("lets banners whose windows only touch share a name", () => {
    const next = {
      ...namesake,
      endsAt: "2099-08-01T00:00:00Z",
      startsAt: summer.endsAt,
    };

    expect(campaignBannerNameIssue(summer, [summer, next], now)).toBeNull();
    expect(campaignBannerNameIssue(next, [summer, next], now)).toBeNull();
  });

  it("neither reports an ended banner nor compares a name with one", () => {
    const ended = { ...namesake, endsAt: "2099-06-15T00:00:00Z" };
    const endedUnnamed = { ...ended, altText: "" };

    expect(campaignBannerNameIssue(summer, [summer, ended], now)).toBeNull();
    expect(campaignBannerNameIssue(ended, [summer, ended], now)).toBeNull();
    expect(
      campaignBannerNameIssue(endedUnnamed, [endedUnnamed], now)
    ).toBeNull();
  });
});
