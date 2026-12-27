import { searchParamString } from "@publira/utils/search-params";
import type { SearchParamValue } from "@publira/utils/search-params";
import { z } from "zod";

/**
 * The shape of a contact reference, as `server/internal/contactreference`
 * writes it. Anyone can write the query of a link to this page, so what is
 * shown as the site's own reference is held to it.
 */
const CONTACT_REFERENCE_RE = /^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/u;

interface ParseContactSentSearchParamsInput {
  reference?: SearchParamValue;
}

export interface ContactSentSearchParams {
  /** Empty when the query carries no reference. */
  reference: string;
}

const contactSentSearchParamsSchema = z.object({
  reference: searchParamString({ fallback: "" }).transform((value) =>
    CONTACT_REFERENCE_RE.test(value) ? value : ""
  ),
});

export const parseContactSentSearchParams = (
  input: ParseContactSentSearchParamsInput
): ContactSentSearchParams => contactSentSearchParamsSchema.parse(input);
