import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

import { authTokenSearchParamSchema } from "#lib/auth-input";

/** What the confirmation did, as the Action that ran it reports it. */
export const VERIFY_STATUSES = ["failed", "verified"] as const;

export type VerifyStatus = (typeof VERIFY_STATUSES)[number];

interface ParseVerifySearchParamsInput {
  status?: SearchParamValue;
  token?: SearchParamValue;
}

export interface VerifySearchParams {
  status: VerifyStatus | "";
  token: string;
}

const verifySearchParamsSchema = z.object({
  status: searchParamEnum(VERIFY_STATUSES, { fallback: "" }),
  token: authTokenSearchParamSchema,
});

export const parseVerifySearchParams = (
  input: ParseVerifySearchParamsInput
): VerifySearchParams => verifySearchParamsSchema.parse(input);
