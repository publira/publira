import {
  searchParamBoolean,
  searchParamCursorToken,
} from "@publira/utils/search-params";
import type { SearchParamValue } from "@publira/utils/search-params";
import { z } from "zod";

import { cursorPageHref } from "#lib/cursor-page";
import { DOWNLOAD_FAILED_PARAM } from "#lib/download-failed";

export const defaultPurchasesPageSize = 20;

interface ParsePurchasesSearchParamsInput {
  [DOWNLOAD_FAILED_PARAM]?: SearchParamValue;
  token?: string | string[];
}

export interface PurchasesSearchParams {
  /** The library was reached from a download that could not be read whole. */
  downloadFailed: boolean;
  token: string;
}

const purchasesSearchParamsSchema = z.object({
  [DOWNLOAD_FAILED_PARAM]: searchParamBoolean({ fallback: false }),
  token: searchParamCursorToken(),
});

export const parsePurchasesSearchParams = (
  input: ParsePurchasesSearchParamsInput
): PurchasesSearchParams => {
  const { [DOWNLOAD_FAILED_PARAM]: downloadFailed, token } =
    purchasesSearchParamsSchema.parse(input);

  return { downloadFailed, token };
};

export const purchasesListHref = (token: string): string =>
  cursorPageHref("/my/library", token);
