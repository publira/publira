import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

import { authTokenSearchParamSchema } from "#lib/auth-input";

interface ParseConfirmPasswordSearchParamsInput {
  status?: SearchParamValue;
  token?: SearchParamValue;
}

export interface ConfirmPasswordSearchParams {
  status: "expired" | "invalid" | "";
  token: string;
}

const confirmPasswordSearchParamsSchema = z.object({
  status: searchParamEnum(["expired", "invalid"], { fallback: "" }),
  token: authTokenSearchParamSchema,
});

export const parseConfirmPasswordSearchParams = (
  input: ParseConfirmPasswordSearchParamsInput
): ConfirmPasswordSearchParams => {
  const parsed = confirmPasswordSearchParamsSchema.parse(input);

  return {
    status: parsed.status,
    token: parsed.token,
  };
};
