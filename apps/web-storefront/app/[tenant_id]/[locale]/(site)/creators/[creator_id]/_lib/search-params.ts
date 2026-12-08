import { searchParamCursorToken } from "@publira/utils/search-params";
import { z } from "zod";

import { cursorPageHref } from "#lib/cursor-page";

const creatorDetailSearchParamsSchema = z.object({
  token: searchParamCursorToken(),
});

interface ParseCreatorDetailSearchParamsInput {
  token?: string | string[];
}

export interface CreatorDetailSearchParams {
  /** Empty on the first related-series page. */
  token: string;
}

export const parseCreatorDetailSearchParams = (
  input: ParseCreatorDetailSearchParamsInput
): CreatorDetailSearchParams => creatorDetailSearchParamsSchema.parse(input);

export const creatorDetailHref = (creatorId: string, token: string): string =>
  cursorPageHref(`/creators/${creatorId}`, token);
