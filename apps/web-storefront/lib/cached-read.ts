import { cacheLife } from "next/cache";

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
