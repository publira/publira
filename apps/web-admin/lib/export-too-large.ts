import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamNumber } from "@publira/utils/search-params";

/**
 * The query parameter a download the API refused as too large comes back to
 * its screen with. Its value is the most rows one file holds, so the screen
 * can say how far to narrow the download.
 */
export const EXPORT_TOO_LARGE_PARAM = "export_too_large";

/** `href`, a screen's path, marked as the screen a too-large download left. */
export const exportTooLargeHref = (href: string, maxRows: number): string =>
  `${href}${href.includes("?") ? "&" : "?"}${EXPORT_TOO_LARGE_PARAM}=${maxRows}`;

const maxRowsSchema = searchParamNumber({
  fallback: 0,
  max: Number.MAX_SAFE_INTEGER,
  min: 1,
});

/**
 * The bound a refused download came back with, or `0` when the screen was not
 * reached from one.
 */
export const parseExportTooLarge = (value: SearchParamValue): number =>
  maxRowsSchema.parse(value);
