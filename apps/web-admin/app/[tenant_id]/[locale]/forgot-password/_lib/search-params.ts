import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

import { emailSearchParamSchema } from "#lib/auth-input";

interface ParseForgotPasswordSearchParamsInput {
  email?: SearchParamValue;
  requested?: SearchParamValue;
}

export interface ForgotPasswordSearchParams {
  defaultEmail: string;
  requested: boolean;
}

const forgotPasswordSearchParamsSchema = z.object({
  email: emailSearchParamSchema,
  requested: searchParamEnum(["done"], { fallback: "" }),
});

export const parseForgotPasswordSearchParams = (
  input: ParseForgotPasswordSearchParamsInput
): ForgotPasswordSearchParams => {
  const parsed = forgotPasswordSearchParamsSchema.parse(input);

  return {
    defaultEmail: parsed.email,
    requested: parsed.requested === "done",
  };
};
