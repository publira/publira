const defaultPageSize = 100;
const defaultMaxRows = 10_000;
const defaultMaxPages = 100;

export interface CursorPageOptions {
  maxPages?: number;
  maxRows?: number;
  pageSize?: number;
}

export type FetchCursorPage<T> = (
  token: string,
  limit: number
) => Promise<{ items: readonly T[]; nextToken: string }>;

/** `false` stops the walk; any other value continues while budget remains. */
export type CursorPageVisitResult = boolean | undefined;

/**
 * Why {@link forEachPageWithToken} stopped.
 *
 * - `completed`: the list ended (`nextToken` empty).
 * - `stopped-by-callback`: `onPage` returned `false`.
 * - `max-pages` / `max-rows`: budget exhausted; more data may exist.
 * - `repeated-token`: the same cursor reappeared (malformed pagination).
 */
export type CursorWalkStop =
  | "completed"
  | "max-pages"
  | "max-rows"
  | "stopped-by-callback"
  | "repeated-token";

/**
 * Visit each page of a cursor-paginated list RPC in order.
 *
 * Repeated tokens plus page and row bounds stop a malformed server response
 * from looping forever. The resolved {@link CursorWalkStop} tells the caller
 * whether the walk finished the list or hit a bound.
 */
export const forEachPageWithToken = async <T>(
  fetchPage: FetchCursorPage<T>,
  onPage: (
    items: readonly T[]
  ) => CursorPageVisitResult | Promise<CursorPageVisitResult>,
  {
    maxPages = defaultMaxPages,
    maxRows = defaultMaxRows,
    pageSize = defaultPageSize,
  }: CursorPageOptions = {}
): Promise<CursorWalkStop> => {
  const visitedTokens = new Set<string>();
  let token = "";
  let pagesRead = 0;
  let rowsRead = 0;

  while (
    pagesRead < maxPages &&
    rowsRead < maxRows &&
    !visitedTokens.has(token)
  ) {
    visitedTokens.add(token);

    // Cap the request and the search window by remaining budget so maxRows is a
    // hard ceiling even when the caller sets pageSize higher, or a bad response
    // returns more items than the requested limit.
    const remainingRows = maxRows - rowsRead;
    const limit = Math.min(pageSize, remainingRows);
    // Sequential: each page depends on the previous response's nextToken.
    const { items, nextToken } = await fetchPage(token, limit);
    const pageItems = items.slice(0, remainingRows);
    const shouldContinue = await onPage(pageItems);

    if (shouldContinue === false) {
      return "stopped-by-callback";
    }

    rowsRead += pageItems.length;
    pagesRead += 1;

    if (!nextToken) {
      return "completed";
    }

    if (rowsRead >= maxRows) {
      return "max-rows";
    }

    token = nextToken;
  }

  if (visitedTokens.has(token)) {
    return "repeated-token";
  }

  if (pagesRead >= maxPages) {
    return "max-pages";
  }

  return "max-rows";
};
