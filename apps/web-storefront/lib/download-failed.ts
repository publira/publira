/**
 * The query parameter a download that could not be read whole comes back to
 * the screen that linked it with, rather than handing over a file that looks
 * complete and is not. It carries no detail: the reader cannot narrow either
 * download, so the screen only says that it failed.
 */
export const DOWNLOAD_FAILED_PARAM = "download_failed";

/** `href`, a screen's path, marked as the screen a failed download left. */
export const downloadFailedHref = (href: string): string =>
  `${href}${href.includes("?") ? "&" : "?"}${DOWNLOAD_FAILED_PARAM}=1`;
