import { cacheLife } from "next/cache";

/**
 * Result of a read that runs inside a `"use cache"` scope.
 *
 * `value` keeps the read's own shape, so a helper that answers `null` for
 * "missing" still answers `null` here — `ok: false` means "we could not find
 * out", which is a different thing from "there is nothing".
 */
export type CachedReadResult<TValue> =
  | { message: string; ok: false }
  | { ok: true; value: TValue };

/**
 * Keep the surrounding `"use cache"` entry out of the cache.
 *
 * Call it on the failure path of a cached read, before returning the failure
 * value. `expire: 0` makes the entry unstorable for
 * `@publira/next-cache-handlers` (its `set` skips `expire === 0` in
 * production), and `revalidate: 0` makes anything that did get stored read back
 * as a miss — two independent guards, so a recovered API shows normal content
 * on the next request instead of a cached failure. `stale: 0` keeps the client
 * router from reusing the failed payload.
 *
 * The "expire must exceed revalidate" and "stale is at least 30s" rules in the
 * `cacheLife` docs constrain **named profiles** declared in `next.config.ts`.
 * An inline call is not validated — `next/dist/server/use-cache/cache-life.js`
 * only records the explicit values — and this combination was measured against
 * the production build: no error, and the entry is not stored.
 */
export const dropFailedCacheEntry = (): void => {
  try {
    cacheLife({ expire: 0, revalidate: 0, stale: 0 });
  } catch {
    // Unit tests call these reads without the Next.js cache runtime.
  }
};

/**
 * The failure half of `CachedReadResult`, with the entry dropped.
 *
 * ```ts
 * export const getSeriesDetail = async (…) => {
 *   "use cache";
 *   try {
 *     …
 *   } catch (error) {
 *     if (isMissingResourceRpcError(error)) {
 *       return { ok: true, value: null }; // missing is an answer, and cacheable
 *     }
 *     return cachedReadFailure(rpcErrorMessage(error, "…"));
 *   }
 * };
 * ```
 *
 * A `"use cache"` function must not throw: a failed fill fails the whole
 * request unless a static shell is already committed, and `generateMetadata`
 * awaits the same reads before anything is flushed. Build the message here,
 * inside the cache scope: an error that crosses it comes back as a plain
 * `Error` without its `Code`, and a returned `Error` value loses even the
 * digest.
 */
export const cachedReadFailure = <TValue = never>(
  message: string
): CachedReadResult<TValue> => {
  dropFailedCacheEntry();

  return { message, ok: false };
};

/**
 * What a cached read hands its exported caller: the result, and whether its
 * failure is one no screen copy describes. A `"use cache"` scope must not
 * throw — the fill would fail the whole request — and an error that crosses
 * its boundary loses its `Code`, so the scope classifies the failure and the
 * caller, outside it, throws the unexpected ones.
 */
export type CachedRead<TResult> = TResult & { unexpected?: boolean };

/** The result of a cached read, thrown when its failure was unexpected. */
export const settleCachedRead = <
  TResult extends { ok: true } | { ok: false; message?: string },
>({
  unexpected,
  ...result
}: CachedRead<TResult>): TResult => {
  // SAFETY: `CachedRead` adds `unexpected` and nothing else to `TResult`, so
  // the rest left once it is taken out is the `TResult` it was built from.
  const settled = result as TResult;

  if (unexpected && !settled.ok) {
    throw new Error(settled.message);
  }

  return settled;
};
