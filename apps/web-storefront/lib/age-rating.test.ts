import { SeriesAgeRating } from "@publira/api-client/public/types";
import { describe, expect, it } from "vitest";

import {
  adultContentMetadata,
  ageRatingConfirmedBy,
  ageRatingSatisfiedBy,
  ageVerificationCovers,
  formatAgeRatingConfirmation,
  parseAgeRatingConfirmation,
  provenAgeRating,
  toRestrictedAgeRating,
  withConfirmedAgeRating,
  withRestrictedAgeRating,
} from "./age-rating";

describe("toRestrictedAgeRating", () => {
  it("Keeps only the ratings a reader has to confirm", () => {
    expect(toRestrictedAgeRating(SeriesAgeRating.R15)).toBe("r15");
    expect(toRestrictedAgeRating(SeriesAgeRating.R18)).toBe("r18");
  });

  it("Treats all-ages and a missing field as unrestricted", () => {
    expect(toRestrictedAgeRating(SeriesAgeRating.ALL)).toBeUndefined();
    expect(toRestrictedAgeRating(SeriesAgeRating.UNSPECIFIED)).toBeUndefined();
    expect(toRestrictedAgeRating()).toBeUndefined();
  });

  it("Closes a rating this build does not know", () => {
    expect(toRestrictedAgeRating(4)).toBe("unknown");
    expect(toRestrictedAgeRating(-1)).toBe("unknown");
  });
});

describe("ageRatingSatisfiedBy", () => {
  it("Lets an unrestricted series through without a confirmation", () => {
    expect(ageRatingSatisfiedBy()).toBe(true);
    expect(ageRatingSatisfiedBy(undefined, "r15")).toBe(true);
  });

  it("Holds a rated series until this browser has confirmed that rating", () => {
    expect(ageRatingSatisfiedBy("r15")).toBe(false);
    expect(ageRatingSatisfiedBy("r18")).toBe(false);
    expect(ageRatingSatisfiedBy("r15", "r15")).toBe(true);
    expect(ageRatingSatisfiedBy("r18", "r15")).toBe(false);
  });

  it("Lets an r18 confirmation cover r15 as well", () => {
    expect(ageRatingSatisfiedBy("r15", "r18")).toBe(true);
    expect(ageRatingSatisfiedBy("r18", "r18")).toBe(true);
  });

  it("Never lets a named rating cover an unknown one", () => {
    expect(ageRatingSatisfiedBy("unknown")).toBe(false);
    expect(ageRatingSatisfiedBy("unknown", "r18")).toBe(false);
  });
});

describe("ageRatingConfirmedBy", () => {
  it("Opens an unrestricted series without a confirmation", () => {
    expect(ageRatingConfirmedBy()).toBe(true);
    expect(ageRatingConfirmedBy(undefined, { unknown: false })).toBe(true);
  });

  it("Covers a named rating by the named confirmation alone", () => {
    expect(ageRatingConfirmedBy("r15", { named: "r18", unknown: false })).toBe(
      true
    );
    expect(ageRatingConfirmedBy("r18", { named: "r15", unknown: true })).toBe(
      false
    );
  });

  it("Covers an unknown rating by its own confirmation alone", () => {
    expect(
      ageRatingConfirmedBy("unknown", { named: "r18", unknown: false })
    ).toBe(false);
    expect(ageRatingConfirmedBy("unknown", { unknown: true })).toBe(true);
    expect(ageRatingConfirmedBy("unknown")).toBe(false);
  });
});

describe("ageVerificationCovers", () => {
  it("Leaves every rating to the browser when the tenant checks no ages", () => {
    expect(ageVerificationCovers("none", "r15")).toBe(false);
    expect(ageVerificationCovers("none", "r18")).toBe(false);
  });

  it("Covers only r18 under the r18 rule", () => {
    expect(ageVerificationCovers("r18", "r15")).toBe(false);
    expect(ageVerificationCovers("r18", "r18")).toBe(true);
  });

  it("Covers both ratings under the r15-and-r18 rule", () => {
    expect(ageVerificationCovers("r15_and_r18", "r15")).toBe(true);
    expect(ageVerificationCovers("r15_and_r18", "r18")).toBe(true);
  });

  it("Never covers an unrated series", () => {
    expect(ageVerificationCovers("r15_and_r18")).toBe(false);
  });

  it("Leaves a rating this build does not know to the browser", () => {
    expect(ageVerificationCovers("r15_and_r18", "unknown")).toBe(false);
  });
});

describe("provenAgeRating", () => {
  const today = Temporal.PlainDate.from("2026-09-15");

  it("Reads the highest rating the reader is old enough for", () => {
    expect(provenAgeRating("2008-09-15", today)).toBe("r18");
    expect(provenAgeRating("2011-09-15", today)).toBe("r15");
    expect(provenAgeRating("2011-09-16", today)).toBeUndefined();
  });

  it("Counts a birthday as reached only on the day itself", () => {
    expect(provenAgeRating("2008-09-16", today)).toBe("r15");
  });

  it("Proves nothing for a date this build will not read", () => {
    expect(provenAgeRating("", today)).toBeUndefined();
    expect(provenAgeRating("2008-9-15", today)).toBeUndefined();
    expect(provenAgeRating("not a date", today)).toBeUndefined();
  });
});

describe("withRestrictedAgeRating", () => {
  it("Adds the field only when the series is rated", () => {
    expect(
      withRestrictedAgeRating({ publicId: "SERIES_1" }, SeriesAgeRating.R18)
    ).toEqual({ ageRating: "r18", publicId: "SERIES_1" });
    expect(
      withRestrictedAgeRating({ publicId: "SERIES_1" }, SeriesAgeRating.ALL)
    ).toEqual({ publicId: "SERIES_1" });
  });
});

describe("adultContentMetadata", () => {
  it("Labels an R15 work as adult content", () => {
    expect(adultContentMetadata("r15")).toStrictEqual({
      other: { rating: "adult" },
    });
  });

  it("Labels an R18 work as adult content", () => {
    expect(adultContentMetadata("r18")).toStrictEqual({
      other: { rating: "adult" },
    });
  });

  it("Leaves an all-ages or unrated work without a rating", () => {
    expect(
      adultContentMetadata(toRestrictedAgeRating(SeriesAgeRating.ALL))
    ).toStrictEqual({});
    expect(adultContentMetadata()).toStrictEqual({});
  });
});

describe("withConfirmedAgeRating", () => {
  it("Records the rating a reader confirms", () => {
    expect(withConfirmedAgeRating({ unknown: false }, "r15")).toStrictEqual({
      named: "r15",
      unknown: false,
    });
  });

  it("Does not lower an r18 confirmation to r15", () => {
    expect(
      withConfirmedAgeRating({ named: "r18", unknown: false }, "r15")
    ).toStrictEqual({ named: "r18", unknown: false });
  });

  it("Records an unknown rating beside the named one", () => {
    expect(
      withConfirmedAgeRating({ named: "r18", unknown: false }, "unknown")
    ).toStrictEqual({ named: "r18", unknown: true });
    expect(withConfirmedAgeRating({ unknown: true }, "r15")).toStrictEqual({
      named: "r15",
      unknown: true,
    });
  });
});

describe("formatAgeRatingConfirmation and parseAgeRatingConfirmation", () => {
  it.each([
    [{ unknown: false }, ""],
    [{ named: "r15", unknown: false }, "r15"],
    [{ named: "r18", unknown: true }, "r18.unknown"],
    [{ unknown: true }, "unknown"],
  ] as const)("Stores %o as %j and reads it back", (confirmation, value) => {
    expect(formatAgeRatingConfirmation(confirmation)).toBe(value);
    expect(parseAgeRatingConfirmation(value)).toStrictEqual(confirmation);
  });

  it("Reads no cookie as nothing confirmed", () => {
    expect(parseAgeRatingConfirmation()).toStrictEqual({ unknown: false });
  });

  it("Skips a part this build does not name", () => {
    expect(parseAgeRatingConfirmation("all")).toStrictEqual({
      unknown: false,
    });
    expect(parseAgeRatingConfirmation("r21.r15")).toStrictEqual({
      named: "r15",
      unknown: false,
    });
  });

  it("Takes the higher rating when a value names both", () => {
    expect(parseAgeRatingConfirmation("r15.r18")).toStrictEqual({
      named: "r18",
      unknown: false,
    });
  });
});
