import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { SESSION_REVOKED_REASON } from "@publira/web-session/session-rejection";
import { z } from "zod";

import { nextPathSearchParamSchema } from "#lib/auth-input";
import { LOGIN_NOTICES } from "#lib/sign-in-notice";
import type { LoginNotice } from "#lib/sign-in-notice";
import { CONSOLE_SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";

interface ParseLoginSearchParamsInput {
  invited?: SearchParamValue;
  next?: SearchParamValue;
  notice?: SearchParamValue;
  provider?: SearchParamValue;
  reason?: SearchParamValue;
  reset?: SearchParamValue;
}

export interface LoginSearchParams {
  invitedDone: boolean;
  nextPath: string;
  passwordResetDone: boolean;
  /** What a sign-in to a provider came to, when the query names both. */
  providerNotice: {
    notice: LoginNotice;
    provider: ConsoleSignInProvider;
  } | null;
  sessionRevoked: boolean;
}

const loginSearchParamsSchema = z.object({
  invited: searchParamEnum(["done"], { fallback: "" }),
  next: nextPathSearchParamSchema,
  notice: searchParamEnum(LOGIN_NOTICES, { fallback: "" }),
  provider: searchParamEnum(CONSOLE_SIGN_IN_PROVIDERS, { fallback: "" }),
  reason: searchParamEnum([SESSION_REVOKED_REASON], { fallback: "" }),
  reset: searchParamEnum(["done"], { fallback: "" }),
});

export const parseLoginSearchParams = (
  input: ParseLoginSearchParamsInput
): LoginSearchParams => {
  const parsed = loginSearchParamsSchema.parse(input);
  const { notice, provider } = parsed;

  return {
    invitedDone: parsed.invited === "done",
    nextPath: parsed.next,
    passwordResetDone: parsed.reset === "done",
    providerNotice: notice && provider ? { notice, provider } : null,
    sessionRevoked: parsed.reason === SESSION_REVOKED_REASON,
  };
};
