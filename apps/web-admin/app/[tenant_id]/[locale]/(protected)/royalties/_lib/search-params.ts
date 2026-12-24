import {
  searchParamBoolean,
  searchParamString,
} from "@publira/utils/search-params";
import { z } from "zod";

import {
  EXPORT_UNAVAILABLE_PARAM,
  royaltyPeriodSchema,
} from "#lib/royalty-period";

const openMonthSearchParamsSchema = z.object({
  [EXPORT_UNAVAILABLE_PARAM]: searchParamBoolean({ fallback: false }),
  period: searchParamString({ fallback: "" }).transform((value) =>
    royaltyPeriodSchema.safeParse(value).success ? value : ""
  ),
});

export type OpenMonthSearchParams = z.output<
  typeof openMonthSearchParamsSchema
>;

/**
 * The month the operator asked for, or `""` when none was, and whether a
 * provisional download came back unanswered. Anything that is not a `YYYY-MM`
 * month falls back to the month the console picks by itself.
 */
export const parseOpenMonthSearchParams = (input: {
  export_unavailable?: string | string[];
  period?: string | string[];
}): OpenMonthSearchParams => openMonthSearchParamsSchema.parse(input);
