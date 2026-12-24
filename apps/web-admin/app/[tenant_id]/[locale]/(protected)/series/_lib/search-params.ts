import type { SearchParamValue } from "@publira/utils/search-params";
import {
  searchParamCursorToken,
  searchParamEnum,
  searchParamString,
} from "@publira/utils/search-params";
import { z } from "zod";

import {
  SERIES_AGE_RATING_VALUES,
  SERIES_STATUS_VALUES,
} from "#lib/series-classification";
import type {
  SeriesAgeRatingValue,
  SeriesStatusValue,
} from "#lib/series-classification";

interface ParseSeriesFiltersInput {
  age_rating?: SearchParamValue;
  label_id?: SearchParamValue;
  q?: SearchParamValue;
  status?: SearchParamValue;
  token?: SearchParamValue;
}

export interface SeriesFilters {
  ageRating: SeriesAgeRatingValue | "";
  /** The primary key of the label the list is narrowed to, empty for all. */
  labelId: string;
  /** Part of a title, or a whole series ID, empty for all. */
  query: string;
  status: SeriesStatusValue | "";
  token: string;
}

/**
 * Every filter falls back to the unfiltered list. A malformed URL must not
 * strand an editor on a 404 when the default series list remains useful.
 */
const seriesFiltersSchema = z.object({
  age_rating: searchParamEnum(SERIES_AGE_RATING_VALUES, { fallback: "" }),
  label_id: searchParamString({ fallback: "" }).pipe(
    z.union([z.literal(""), z.guid()]).catch("")
  ),
  q: searchParamString({ fallback: "" }),
  status: searchParamEnum(SERIES_STATUS_VALUES, { fallback: "" }),
  token: searchParamCursorToken(),
});

export const parseSeriesFilters = (
  input: ParseSeriesFiltersInput
): SeriesFilters => {
  const parsed = seriesFiltersSchema.parse(input);

  return {
    ageRating: parsed.age_rating,
    labelId: parsed.label_id,
    query: parsed.q,
    status: parsed.status,
    token: parsed.token,
  };
};
