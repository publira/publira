/**
 * The `cacheLife` of a private read whose answer changes without a write
 * through this browser: a checkout on the storefront, an invitee accepting, a
 * payment provider's notification, the worker, the Platform Console. Only the
 * browser's router keeps a private entry, for its `stale` seconds, so `stale`
 * alone bounds how old such an answer is across client navigations. A profile
 * name gives it the five minutes every built-in profile shares. A minute stays
 * above the thirty seconds a prefetch needs.
 */
export const OUTSIDE_CHANGE_CACHE_LIFE = { stale: 60 } as const;
