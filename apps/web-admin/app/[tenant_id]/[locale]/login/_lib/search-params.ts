import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { SESSION_REVOKED_REASON } from "@publira/web-session/session-rejection";
import { z } from "zod";

import { nextPathSearchParamSchema } from "#lib/auth-input";

interface ParseLoginSearchParamsInput {
  invited?: SearchParamValue;
  next?: SearchParamValue;
  reason?: SearchParamValue;
  reset?: SearchParamValue;
}

export interface LoginSearchParams {
  invitedDone: boolean;
  nextPath: string;
  passwordResetDone: boolean;
  sessionRevoked: boolean;
}

const loginSearchParamsSchema = z.object({
  invited: searchParamEnum(["done"], { fallback: "" }),
  next: nextPathSearchParamSchema,
  reason: searchParamEnum([SESSION_REVOKED_REASON], { fallback: "" }),
  reset: searchParamEnum(["done"], { fallback: "" }),
});

export const parseLoginSearchParams = (
  input: ParseLoginSearchParamsInput
): LoginSearchParams => {
  const parsed = loginSearchParamsSchema.parse(input);

  return {
    invitedDone: parsed.invited === "done",
    nextPath: parsed.next,
    passwordResetDone: parsed.reset === "done",
    sessionRevoked: parsed.reason === SESSION_REVOKED_REASON,
  };
};
