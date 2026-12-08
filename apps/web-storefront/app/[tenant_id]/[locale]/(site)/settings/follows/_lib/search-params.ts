import { searchParamCursorToken } from "@publira/utils/search-params";
import { z } from "zod";

import { cursorPageHref } from "#lib/cursor-page";

export const defaultFollowsPageSize = 20;

interface ParseFollowsSearchParamsInput {
  token?: string | string[];
}

export interface FollowsSearchParams {
  /** Empty on the first page. */
  token: string;
}

const followsSearchParamsSchema = z.object({
  token: searchParamCursorToken(),
});

export const parseFollowsSearchParams = (
  input: ParseFollowsSearchParamsInput
): FollowsSearchParams => followsSearchParamsSchema.parse(input);

export const followsListHref = (token: string): string =>
  cursorPageHref("/settings/follows", token);
