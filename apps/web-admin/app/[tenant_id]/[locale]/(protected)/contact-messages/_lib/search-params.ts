import type { SearchParamValue } from "@publira/utils/search-params";
import {
  searchParamCursorToken,
  searchParamEnum,
  searchParamString,
} from "@publira/utils/search-params";
import { z } from "zod";

import { CONTACT_MESSAGE_STATUSES } from "#lib/contact-message-shared";

interface ParseContactMessageFiltersInput {
  reference?: SearchParamValue;
  status?: SearchParamValue;
  token?: SearchParamValue;
}

export interface ContactMessageFilters {
  /**
   * The reference to find one message by, as staff typed it, or `""` to list
   * the inbox. It names one message whatever its state, so the page reads
   * neither the status nor the token beside it.
   */
  reference: string;
  status: string;
  token: string;
}

const allowedStatusValues: ReadonlySet<string> = new Set(
  CONTACT_MESSAGE_STATUSES
);

/**
 * Every filter falls back to `""`, which is also the API's "no filter" value, so
 * a hand-edited query string still renders the whole inbox. The status set is
 * the API's own, so a value outside it never reaches an RPC that would answer
 * `invalid_argument` for it.
 */
const contactMessageFiltersSchema = z.object({
  reference: searchParamString({ fallback: "" }),
  status: searchParamEnum(allowedStatusValues, { fallback: "" }),
  token: searchParamCursorToken(),
});

export const parseContactMessageFilters = (
  input: ParseContactMessageFiltersInput
): ContactMessageFilters => contactMessageFiltersSchema.parse(input);
