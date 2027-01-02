import {
  searchParamEnum,
  searchParamString,
} from "@publira/utils/search-params";
import type { SearchParamValue } from "@publira/utils/search-params";
import { z } from "zod";

import { promotionCodeSearchParamSchema } from "#lib/promotion-code-search-param";

/**
 * Where the reader comes back from a checkout started on the series page: the
 * provider's return names the outcome, and the Actions name `error` when the
 * checkout could not be started. The provider's return also names what was
 * bought: a volume by its public id, or the rest of the series, which is every
 * return that names no volume.
 */
const seriesCheckoutSearchParamsSchema = z.object({
  checkout: searchParamEnum(["cancelled", "error", "success"] as const, {
    fallback: "",
  }),
  promotion_code: promotionCodeSearchParamSchema,
  volume: searchParamString({ fallback: "", maxLength: 64 }),
});

interface ParseSeriesCheckoutSearchParamsInput {
  checkout?: SearchParamValue;
  promotion_code?: SearchParamValue;
  volume?: SearchParamValue;
}

export type SeriesCheckoutSearchParams = z.output<
  typeof seriesCheckoutSearchParamsSchema
>;

export const parseSeriesCheckoutSearchParams = (
  input: ParseSeriesCheckoutSearchParamsInput
): SeriesCheckoutSearchParams => seriesCheckoutSearchParamsSchema.parse(input);
