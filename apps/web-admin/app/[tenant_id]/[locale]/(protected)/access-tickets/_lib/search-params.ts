import type { SearchParamValue } from "@publira/utils/search-params";
import {
  searchParamBoolean,
  searchParamCursorToken,
  searchParamString,
} from "@publira/utils/search-params";
import { z } from "zod";

interface ParseAccessTicketFiltersInput {
  active?: SearchParamValue;
  episode?: SearchParamValue;
  series?: SearchParamValue;
  token?: SearchParamValue;
  user?: SearchParamValue;
  user_public_id?: SearchParamValue;
}

/**
 * The filters as the address carries them. The console writes each entity's
 * primary key; a link made before it did carries a `public_id`, which the page
 * reads back as well. `series` names whose episodes the episode picker offers,
 * since the list itself has no series filter.
 */
export interface AccessTicketFilters {
  active: boolean;
  episode: string;
  series: string;
  token: string;
  user: string;
  /**
   * The reader's `public_id`, which the reader picker writes beside the key:
   * the previous release's server has no read of a reader by key, and reads
   * the list's reader filter by the `public_id` alone.
   */
  userPublicId: string;
}

/**
 * Every filter falls back to the "no filter" value this screen already uses:
 * an unusable query string still renders the default view instead of 404ing
 * an operator out of the ticket list.
 */
const accessTicketFiltersSchema = z.object({
  active: searchParamBoolean({ fallback: false }),
  episode: searchParamString({ fallback: "" }),
  series: searchParamString({ fallback: "" }),
  token: searchParamCursorToken(),
  user: searchParamString({ fallback: "" }),
  user_public_id: searchParamString({ fallback: "" }),
});

export const parseAccessTicketFilters = (
  input: ParseAccessTicketFiltersInput
): AccessTicketFilters => {
  const { user_public_id: userPublicId, ...filters } =
    accessTicketFiltersSchema.parse(input);

  return { ...filters, userPublicId };
};
