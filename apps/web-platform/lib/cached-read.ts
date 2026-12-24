/**
 * The `cacheLife` of a private read whose answer changes without this
 * console: a notification the server adds, or what `publiractl` writes — a
 * platform setting, an operator's second factor reset, the audit log entry of
 * either. Only the browser's router keeps a private entry, for its `stale`
 * seconds, so `stale` alone bounds how old such an answer is across client
 * navigations. A profile name gives it the five minutes every built-in profile
 * shares. A minute stays above the thirty seconds a prefetch needs.
 */
export const OUTSIDE_CHANGE_CACHE_LIFE = { stale: 60 } as const;
