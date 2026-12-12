import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

import { authTokenSearchParamSchema } from "#lib/auth-input";

/** What the confirmation did, as the Action that ran it reports it. */
export const CONFIRM_EMAIL_STATUSES = [
  "changed",
  "failed",
  "pending_current_email",
  "pending_new_email",
] as const;

export type ConfirmEmailStatus = (typeof CONFIRM_EMAIL_STATUSES)[number];

interface ParseConfirmEmailSearchParamsInput {
  status?: SearchParamValue;
  token?: SearchParamValue;
}

export interface ConfirmEmailSearchParams {
  status: ConfirmEmailStatus | "";
  token: string;
}

const confirmEmailSearchParamsSchema = z.object({
  status: searchParamEnum(CONFIRM_EMAIL_STATUSES, { fallback: "" }),
  token: authTokenSearchParamSchema,
});

export const parseConfirmEmailSearchParams = (
  input: ParseConfirmEmailSearchParamsInput
): ConfirmEmailSearchParams => confirmEmailSearchParamsSchema.parse(input);
