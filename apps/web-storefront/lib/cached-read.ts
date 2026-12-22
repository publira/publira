import { cacheLife } from "next/cache";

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
  // SAFETY: `result` is a `CachedRead<TResult>` with only `unexpected` taken
  // out, and `unexpected` is not a field of `TResult`.
  const settled = result as TResult;

  if (unexpected && !settled.ok) {
    throw new Error(settled.message);
  }

  return settled;
};

/**
 * The `cacheLife` of a private read whose answer changes without this
 * storefront: a notification the server adds, a purchase a payment provider's
 * notification records, what the reader does in the mobile app, what the
 * tenant console publishes or links, or a figure a `publiractl` job
 * aggregates. Only the browser's router keeps a private entry, for its `stale`
 * seconds, so `stale` alone bounds how old such an answer is across client
 * navigations. A profile name gives it the five minutes every built-in profile
 * shares. A minute stays above the thirty seconds a prefetch needs.
 */
const OUTSIDE_CHANGE_CACHE_LIFE = { stale: 60 } as const;

/** Declares {@link OUTSIDE_CHANGE_CACHE_LIFE} on the private read it runs in. */
export const applyOutsideChangeCacheLife = () => {
  try {
    cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);
  } catch {
    // Some unit tests run without Next cacheComponents runtime support.
  }
};
