import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

import {
  UNSUBSCRIBED_CATEGORIES,
  unsubscribeTokenSearchParamSchema,
} from "#lib/email-unsubscribe";
import type { UnsubscribedCategory } from "#lib/email-unsubscribe";

/** What the confirmation did, as the Action that ran it reports it. */
export const UNSUBSCRIBE_STATUSES = [
  "account_gone",
  "invalid_link",
  "unsubscribed",
] as const;

export type UnsubscribeStatus = (typeof UNSUBSCRIBE_STATUSES)[number];

interface ParseUnsubscribeSearchParamsInput {
  category?: SearchParamValue;
  status?: SearchParamValue;
  token?: SearchParamValue;
}

export interface UnsubscribeSearchParams {
  category: UnsubscribedCategory | "";
  status: UnsubscribeStatus | "";
  token: string;
}

const unsubscribeSearchParamsSchema = z.object({
  category: searchParamEnum(UNSUBSCRIBED_CATEGORIES, { fallback: "" }),
  status: searchParamEnum(UNSUBSCRIBE_STATUSES, { fallback: "" }),
  token: unsubscribeTokenSearchParamSchema,
});

export const parseUnsubscribeSearchParams = (
  input: ParseUnsubscribeSearchParamsInput
): UnsubscribeSearchParams => unsubscribeSearchParamsSchema.parse(input);
