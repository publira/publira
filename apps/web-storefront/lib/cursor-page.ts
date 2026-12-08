/**
 * Builds a page link for a list route. An empty token drops the parameter
 * entirely, i.e. back to page 1. `pathname` stays absolute, because a relative
 * `.` resolves against `/series` as a file rather than a directory and would
 * land on the site root.
 */
export const cursorPageHref = (pathname: string, token: string): string =>
  token ? `${pathname}?token=${encodeURIComponent(token)}` : pathname;
