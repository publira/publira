import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

import { ACCOUNT_NOTICES } from "#lib/sign-in-notice";
import type { AccountNotice } from "#lib/sign-in-notice";
import { CONSOLE_SIGN_IN_PROVIDERS } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";

const accountSearchParamsSchema = z.object({
  notice: searchParamEnum(ACCOUNT_NOTICES, { fallback: "" }),
  provider: searchParamEnum(CONSOLE_SIGN_IN_PROVIDERS, { fallback: "" }),
});

/** What a link came to, when the query names both halves of it. */
export const parseAccountNotice = (
  input: Record<string, SearchParamValue>
): { notice: AccountNotice; provider: ConsoleSignInProvider } | null => {
  const { notice, provider } = accountSearchParamsSchema.parse(input);

  return notice && provider ? { notice, provider } : null;
};
