import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

import { authTokenSearchParamSchema } from "#lib/auth-input";
import { INVITATION_NOTICES } from "#lib/sign-in-notice";
import type { InvitationNotice } from "#lib/sign-in-notice";
import { CONSOLE_SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";

interface ParseAcceptInviteSearchParamsInput {
  notice?: SearchParamValue;
  provider?: SearchParamValue;
  token?: SearchParamValue;
}

export interface AcceptInviteSearchParams {
  /** Why a sign-in to a provider did not accept the invitation. */
  providerNotice: {
    notice: InvitationNotice;
    provider: ConsoleSignInProvider;
  } | null;
  token: string;
}

const acceptInviteSearchParamsSchema = z.object({
  notice: searchParamEnum(INVITATION_NOTICES, { fallback: "" }),
  provider: searchParamEnum(CONSOLE_SIGN_IN_PROVIDERS, { fallback: "" }),
  token: authTokenSearchParamSchema,
});

export const parseAcceptInviteSearchParams = (
  input: ParseAcceptInviteSearchParamsInput
): AcceptInviteSearchParams => {
  const { notice, provider, token } =
    acceptInviteSearchParamsSchema.parse(input);

  return {
    providerNotice: notice && provider ? { notice, provider } : null,
    token,
  };
};
