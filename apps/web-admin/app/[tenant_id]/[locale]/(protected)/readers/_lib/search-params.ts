import type { SearchParamValue } from "@publira/utils/search-params";
import {
  searchParamCursorToken,
  searchParamEnum,
  searchParamString,
} from "@publira/utils/search-params";
import { z } from "zod";

import { READER_STATUSES } from "#lib/reader-shared";

interface ParseReaderFiltersInput {
  q?: SearchParamValue;
  status?: SearchParamValue;
  token?: SearchParamValue;
}

export interface ReaderFilters {
  query: string;
  status: string;
  token: string;
}

const allowedStatusValues: ReadonlySet<string> = new Set(READER_STATUSES);

/**
 * Every filter falls back to `""`, which is also the API's "no filter" value,
 * so a hand-edited query string still renders the whole list. The status set
 * is the API's own, so a value outside it never reaches an RPC that would
 * answer `invalid_argument` for it.
 */
const readerFiltersSchema = z.object({
  q: searchParamString({ fallback: "" }),
  status: searchParamEnum(allowedStatusValues, { fallback: "" }),
  token: searchParamCursorToken(),
});

export const parseReaderFilters = (
  input: ParseReaderFiltersInput
): ReaderFilters => {
  const parsed = readerFiltersSchema.parse(input);

  return { query: parsed.q, status: parsed.status, token: parsed.token };
};
