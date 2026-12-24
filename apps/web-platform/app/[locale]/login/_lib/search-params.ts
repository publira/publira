import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { SESSION_REVOKED_REASON } from "@publira/web-session/session-rejection";
import { z } from "zod";

import { nextPathSearchParamSchema } from "#lib/auth-input";
import { LOGIN_NOTICES } from "#lib/sign-in-notice";
import type { LoginNotice } from "#lib/sign-in-notice";
import { SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";

interface ParseLoginSearchParamsInput {
  next?: SearchParamValue;
  notice?: SearchParamValue;
  provider?: SearchParamValue;
  reason?: SearchParamValue;
  reset?: SearchParamValue;
  setup?: SearchParamValue;
}

export interface LoginSearchParams {
  nextPath: string;
  passwordResetDone: boolean;
  /** What a sign-in to a provider came to, when the query names both. */
  providerNotice: { notice: LoginNotice; provider: SignInProvider } | null;
  sessionRevoked: boolean;
  setupDone: boolean;
}

const loginSearchParamsSchema = z.object({
  next: nextPathSearchParamSchema,
  notice: searchParamEnum(LOGIN_NOTICES, { fallback: "" }),
  provider: searchParamEnum(SIGN_IN_PROVIDERS, { fallback: "" }),
  reason: searchParamEnum([SESSION_REVOKED_REASON], { fallback: "" }),
  reset: searchParamEnum(["done"], { fallback: "" }),
  setup: searchParamEnum(["done"], { fallback: "" }),
});

export const parseLoginSearchParams = (
  input: ParseLoginSearchParamsInput
): LoginSearchParams => {
  const parsed = loginSearchParamsSchema.parse(input);
  const { notice, provider } = parsed;

  return {
    nextPath: parsed.next,
    passwordResetDone: parsed.reset === "done",
    providerNotice: notice && provider ? { notice, provider } : null,
    sessionRevoked: parsed.reason === SESSION_REVOKED_REASON,
    setupDone: parsed.setup === "done",
  };
};
