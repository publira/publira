"use client";

import { useEffect } from "react";

/**
 * Take the query a return notice was worded from off the address bar once the
 * notice is on screen, so a reload or a shared link does not show it again to
 * someone it is not about. Every other parameter, such as an applied promotion
 * code or a list's page, stays.
 */
export const ReturnNoticeCleaner = ({
  params,
}: {
  /** The parameters the notice owns, the ones a provider adds included. */
  params: readonly string[];
}) => {
  // No dependency array: an Action that is refused twice sends the reader to
  // the same URL twice, which renders this again without remounting it.
  useEffect(() => {
    const url = new URL(window.location.href);

    if (!params.some((name) => url.searchParams.has(name))) {
      return;
    }

    for (const name of params) {
      url.searchParams.delete(name);
    }

    window.history.replaceState(null, "", url);
  });

  return null;
};
