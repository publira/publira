import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

interface ParseForgotPasswordSearchParamsInput {
  requested?: SearchParamValue;
}

export interface ForgotPasswordSearchParams {
  requested: boolean;
}

const forgotPasswordSearchParamsSchema = z.object({
  requested: searchParamEnum(["done"], { fallback: "" }),
});

export const parseForgotPasswordSearchParams = (
  input: ParseForgotPasswordSearchParamsInput
): ForgotPasswordSearchParams => {
  const parsed = forgotPasswordSearchParamsSchema.parse(input);

  return { requested: parsed.requested === "done" };
};
