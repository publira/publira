import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

import { authTokenSearchParamSchema } from "#lib/auth-input";
import { SET_UP_NOTICES } from "#lib/sign-in-notice";
import type { SetUpNotice } from "#lib/sign-in-notice";
import { SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";

interface ParseConfirmPasswordSearchParamsInput {
  notice?: SearchParamValue;
  provider?: SearchParamValue;
  status?: SearchParamValue;
  token?: SearchParamValue;
}

export interface ConfirmPasswordSearchParams {
  /** Why a sign-in to a provider did not set the account up. */
  providerNotice: { notice: SetUpNotice; provider: SignInProvider } | null;
  status: "expired" | "invalid" | "";
  token: string;
}

const confirmPasswordSearchParamsSchema = z.object({
  notice: searchParamEnum(SET_UP_NOTICES, { fallback: "" }),
  provider: searchParamEnum(SIGN_IN_PROVIDERS, { fallback: "" }),
  status: searchParamEnum(["expired", "invalid"], { fallback: "" }),
  token: authTokenSearchParamSchema,
});

export const parseConfirmPasswordSearchParams = (
  input: ParseConfirmPasswordSearchParamsInput
): ConfirmPasswordSearchParams => {
  const parsed = confirmPasswordSearchParamsSchema.parse(input);
  const { notice, provider } = parsed;

  return {
    providerNotice: notice && provider ? { notice, provider } : null,
    status: parsed.status,
    token: parsed.token,
  };
};
