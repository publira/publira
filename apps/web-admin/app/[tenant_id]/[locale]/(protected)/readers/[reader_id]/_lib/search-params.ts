import { searchParamCursorToken } from "@publira/utils/search-params";
import { z } from "zod";

import { buildQueryString } from "#lib/query-string";

/**
 * The page of each list the reader page holds. Every section pages on its
 * own, so each keeps its own cursor; the comments' is `token`, as it was
 * before the page held another list.
 */
const readerPageSearchParamsSchema = z.object({
  purchases_token: searchParamCursorToken(),
  subscriptions_token: searchParamCursorToken(),
  tickets_token: searchParamCursorToken(),
  token: searchParamCursorToken(),
  wait_free_token: searchParamCursorToken(),
});

export type ReaderPageCursors = z.output<typeof readerPageSearchParamsSchema>;

export const parseReaderPageCursors = (
  searchParams: Record<string, string | string[] | undefined>
): ReaderPageCursors => readerPageSearchParamsSchema.parse(searchParams);

/**
 * The query of the reader page with one section moved to another page and
 * every other section left on the page it shows.
 */
export const readerPageHref = (
  cursors: ReaderPageCursors,
  change: Partial<ReaderPageCursors>
): string => buildQueryString({ ...cursors, ...change }) || "?";
