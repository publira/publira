import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

import { ACCOUNT_NOTICES } from "#lib/sign-in-notice";
import type { AccountNotice } from "#lib/sign-in-notice";
import { SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";

const accountSearchParamsSchema = z.object({
  notice: searchParamEnum(ACCOUNT_NOTICES, { fallback: "" }),
  provider: searchParamEnum(SIGN_IN_PROVIDERS, { fallback: "" }),
});

/** What a link or an unlink came to, when the query names both halves of it. */
export const parseAccountNotice = (
  input: Record<string, SearchParamValue>
): { notice: AccountNotice; provider: SignInProvider } | null => {
  const { notice, provider } = accountSearchParamsSchema.parse(input);

  return notice && provider ? { notice, provider } : null;
};
