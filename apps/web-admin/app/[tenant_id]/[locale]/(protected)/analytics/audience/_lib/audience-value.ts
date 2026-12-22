import type { AudienceStatsItem } from "#lib/engagement";

import type { SortValue } from "../../_lib/sort";

export type AudienceColumn =
  | "completions"
  | "date"
  | "followed"
  | "followers"
  | "rating"
  | "rating_count"
  | "reactions"
  | "series"
  | "unfollowed"
  | "views";

/** The cell `column` sorts `row` by. */
export const audienceValue = (
  row: AudienceStatsItem,
  column: AudienceColumn
): SortValue => {
  switch (column) {
    case "completions": {
      return row.completeCount;
    }

    case "date": {
      return row.date;
    }

    case "followed": {
      return row.followedCount;
    }

    case "followers": {
      return row.followerCount;
    }

    case "rating": {
      return row.ratingAverage;
    }

    case "rating_count": {
      return row.ratingCount;
    }

    case "reactions": {
      return row.reactionCount;
    }

    case "series": {
      return row.seriesTitle;
    }

    case "unfollowed": {
      return row.unfollowedCount;
    }

    case "views": {
      return row.viewCount;
    }

    default: {
      return column satisfies never;
    }
  }
};
