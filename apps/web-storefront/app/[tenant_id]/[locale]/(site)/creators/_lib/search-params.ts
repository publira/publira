import { searchParamCursorToken } from "@publira/utils/search-params";
import { z } from "zod";

import { cursorPageHref } from "#lib/cursor-page";

const creatorsListSearchParamsSchema = z.object({
  token: searchParamCursorToken(),
});

interface ParseCreatorsListSearchParamsInput {
  token?: string | string[];
}

export interface CreatorsListSearchParams {
  /** Empty on the first page. */
  token: string;
}

export const parseCreatorsListSearchParams = (
  input: ParseCreatorsListSearchParamsInput
): CreatorsListSearchParams => creatorsListSearchParamsSchema.parse(input);

export const creatorsListHref = (token: string): string =>
  cursorPageHref("/creators", token);
