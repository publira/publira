/**
 * The path made of `segments`, each percent-encoded, so a `/`, `?`, or `#` in
 * an identifier stays inside its own segment instead of naming another screen:
 *
 * ```ts
 * encodePath("series", seriesPublicId, "episodes", episodePublicId);
 * ```
 *
 * `.` and `..` have no encoded form, so an identifier that did not come from
 * the API is checked against its shape before it gets here.
 */
export const encodePath = (...segments: readonly string[]): string =>
  `/${segments.map(encodeURIComponent).join("/")}`;
