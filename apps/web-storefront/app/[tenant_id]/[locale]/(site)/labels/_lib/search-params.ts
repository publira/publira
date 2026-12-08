import { searchParamCursorToken } from "@publira/utils/search-params";
import { z } from "zod";

import { cursorPageHref } from "#lib/cursor-page";

const labelsListSearchParamsSchema = z.object({
  token: searchParamCursorToken(),
});

interface ParseLabelsListSearchParamsInput {
  token?: string | string[];
}

export interface LabelsListSearchParams {
  /** Empty on the first page. */
  token: string;
}

export const parseLabelsListSearchParams = (
  input: ParseLabelsListSearchParamsInput
): LabelsListSearchParams => labelsListSearchParamsSchema.parse(input);

export const labelsListHref = (token: string): string =>
  cursorPageHref("/labels", token);
