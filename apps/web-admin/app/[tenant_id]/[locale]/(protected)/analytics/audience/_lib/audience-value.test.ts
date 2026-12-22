import { describe, expect, it } from "vitest";

import type { AudienceStatsItem } from "#lib/engagement";

import type { SortOrder } from "../../_lib/sort";
import { sortRows } from "../../_lib/sort";
import { audienceValue } from "./audience-value";

const seriesRow = (
  title: string,
  rating: number | null
): AudienceStatsItem => ({
  completeCount: 0n,
  date: "",
  followedCount: 0n,
  followerCount: 0n,
  ratingAverage: rating,
  ratingCount: rating === null ? 0n : 1n,
  reactionCount: 0n,
  seriesPublicId: title,
  seriesTitle: title,
  unfollowedCount: 0n,
  viewCount: 0n,
});

const rows = [
  seriesRow("Unrated A", null),
  seriesRow("Low", 1.5),
  seriesRow("Unrated B", null),
  seriesRow("High", 4.5),
];

const titlesByRating = (order: SortOrder) =>
  sortRows(rows, { column: "rating", order }, audienceValue, "en").map(
    (row) => row.seriesTitle
  );

describe("audienceValue", () => {
  it("sorts unrated series last by rating ascending", () => {
    expect(titlesByRating("asc")).toEqual([
      "Low",
      "High",
      "Unrated A",
      "Unrated B",
    ]);
  });

  it("sorts unrated series last by rating descending", () => {
    expect(titlesByRating("desc")).toEqual([
      "High",
      "Low",
      "Unrated A",
      "Unrated B",
    ]);
  });
});
