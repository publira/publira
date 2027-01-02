import type { SearchParamValue } from "@publira/utils/search-params";
import { z } from "zod";

import { returnToSearchParamSchema } from "#lib/auth-input";

export type ReturnToSearchParams = Promise<
  Record<string, SearchParamValue | undefined>
>;

const returnToSearchParamsSchema = z.object({
  returnTo: returnToSearchParamSchema,
});

/** The page the reader goes back to once signed in, or `/`. */
export const readReturnTo = async (
  searchParams: ReturnToSearchParams
): Promise<string> =>
  returnToSearchParamsSchema.parse(await searchParams).returnTo;
