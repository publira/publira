import { searchParamCursorToken } from "@publira/utils/search-params";
import { z } from "zod";

import { cursorPageHref } from "#lib/cursor-page";

const labelDetailSearchParamsSchema = z.object({
  token: searchParamCursorToken(),
});

interface ParseLabelDetailSearchParamsInput {
  token?: string | string[];
}

export interface LabelDetailSearchParams {
  /** Empty on the first related-series page. */
  token: string;
}

export const parseLabelDetailSearchParams = (
  input: ParseLabelDetailSearchParamsInput
): LabelDetailSearchParams => labelDetailSearchParamsSchema.parse(input);

export const labelDetailHref = (labelId: string, token: string): string =>
  cursorPageHref(`/labels/${labelId}`, token);
