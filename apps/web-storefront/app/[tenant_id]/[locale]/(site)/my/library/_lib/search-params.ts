import { searchParamCursorToken } from "@publira/utils/search-params";
import { z } from "zod";

import { cursorPageHref } from "#lib/cursor-page";

export const defaultPurchasesPageSize = 20;

interface ParsePurchasesSearchParamsInput {
  token?: string | string[];
}

export interface PurchasesSearchParams {
  token: string;
}

const purchasesSearchParamsSchema = z.object({
  token: searchParamCursorToken(),
});

export const parsePurchasesSearchParams = (
  input: ParsePurchasesSearchParamsInput
): PurchasesSearchParams => purchasesSearchParamsSchema.parse(input);

export const purchasesListHref = (token: string): string =>
  cursorPageHref("/my/library", token);
