import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

import {
  authTokenSearchParamSchema,
  returnToSearchParamSchema,
} from "#lib/auth-input";

/** What the confirmation did, as the Action that ran it reports it. */
export const VERIFY_STATUSES = ["failed", "verified"] as const;

export type VerifyStatus = (typeof VERIFY_STATUSES)[number];

interface ParseVerifySearchParamsInput {
  returnTo?: SearchParamValue;
  status?: SearchParamValue;
  token?: SearchParamValue;
}

export interface VerifySearchParams {
  /** Where the sign-in after the confirmation goes, or `/`. */
  returnTo: string;
  status: VerifyStatus | "";
  token: string;
}

const verifySearchParamsSchema = z.object({
  returnTo: returnToSearchParamSchema,
  status: searchParamEnum(VERIFY_STATUSES, { fallback: "" }),
  token: authTokenSearchParamSchema,
});

export const parseVerifySearchParams = (
  input: ParseVerifySearchParamsInput
): VerifySearchParams => verifySearchParamsSchema.parse(input);
