import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { SESSION_REVOKED_REASON } from "@publira/web-session/session-rejection";
import { z } from "zod";

import { returnToSearchParamSchema } from "#lib/auth-input";
import { LOGIN_NOTICES } from "#lib/login-notice";
import type { LoginNotice } from "#lib/login-notice";
import { SIGN_UP_CLOSED_REASON } from "#lib/social-sign-in-paths";

interface ParseLoginSearchParamsInput {
  notice?: SearchParamValue;
  reason?: SearchParamValue;
  reset?: SearchParamValue;
  returnTo?: SearchParamValue;
}

export interface LoginSearchParams {
  /** What the redirect here said happened, worded by the screen. */
  notice: LoginNotice | "";
  resetDone: boolean;
  returnToPath: string;
  sessionRevoked: boolean;
  /** A first sign-in with Apple or Google was refused: sign-up is closed. */
  signUpClosed: boolean;
}

const loginSearchParamsSchema = z.object({
  notice: searchParamEnum(LOGIN_NOTICES, { fallback: "" }),
  reason: searchParamEnum([SESSION_REVOKED_REASON, SIGN_UP_CLOSED_REASON], {
    fallback: "",
  }),
  reset: searchParamEnum(["done"], { fallback: "" }),
  returnTo: returnToSearchParamSchema,
});

export const parseLoginSearchParams = (
  input: ParseLoginSearchParamsInput
): LoginSearchParams => {
  const parsed = loginSearchParamsSchema.parse(input);

  return {
    notice: parsed.notice,
    resetDone: parsed.reset === "done",
    returnToPath: parsed.returnTo,
    sessionRevoked: parsed.reason === SESSION_REVOKED_REASON,
    signUpClosed: parsed.reason === SIGN_UP_CLOSED_REASON,
  };
};
