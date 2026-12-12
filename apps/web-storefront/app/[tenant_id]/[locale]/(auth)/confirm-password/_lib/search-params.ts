import type { SearchParamValue } from "@publira/utils/search-params";
import { z } from "zod";

import { authTokenSearchParamSchema } from "#lib/auth-input";

interface ParseConfirmPasswordSearchParamsInput {
  token?: SearchParamValue;
}

export interface ConfirmPasswordSearchParams {
  token: string;
}

const confirmPasswordSearchParamsSchema = z.object({
  token: authTokenSearchParamSchema,
});

export const parseConfirmPasswordSearchParams = (
  input: ParseConfirmPasswordSearchParamsInput
): ConfirmPasswordSearchParams => {
  const parsed = confirmPasswordSearchParamsSchema.parse(input);

  return { token: parsed.token };
};
