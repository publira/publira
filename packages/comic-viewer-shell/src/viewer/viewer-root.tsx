"use client";

import { Root } from "@publira/comic-viewer";
import type { ReadingDirection, ViewerPage } from "@publira/comic-viewer";
import { useMemo } from "react";
import type { JSX, ReactNode } from "react";

import { createPageStore } from "../page-store";
import { createPageFetcher } from "../viewer-fetch";
import type { RenewPageUrl } from "../viewer-fetch";
import { PageStoreContext } from "./page-context";

/**
 * The viewer root, painted in the colours the app names (see `styles.css`)
 * and holding the pages the rail draws, which {@link createPageFetcher} fetches
 * resized and, where they were delivered encrypted, decrypts.
 *
 * `readingDirection` and `spreadStartIndex` are the episode's own layout,
 * already resolved by the caller, so the shell does not pick a default.
 *
 * `renewPageUrl` answers a fresh URL for a page image-server refused, for a
 * viewer that stays open longer than the media tokens in its URLs last (see
 * {@link createPageFetcher}). Pass a stable function: with a new one every page
 * is loaded again.
 */
export const ViewerRoot = ({
  children,
  initialPageIndex = 0,
  pages,
  readingDirection,
  renewPageUrl,
  spreadStartIndex,
}: {
  children: ReactNode;
  /** Zero-based page the viewer mounts on. */
  initialPageIndex?: number;
  pages: readonly ViewerPage[];
  readingDirection: ReadingDirection;
  renewPageUrl?: RenewPageUrl;
  spreadStartIndex: number;
}): JSX.Element => {
  const store = useMemo(
    () => createPageStore(createPageFetcher(renewPageUrl)),
    [renewPageUrl]
  );

  return (
    <PageStoreContext value={store}>
      <Root
        className="relative flex size-full min-h-0 min-w-0 touch-pan-y overflow-hidden bg-viewer-mat text-viewer-ink"
        initialIndex={initialPageIndex}
        initialReadingDirection={readingDirection}
        pages={pages}
        spreadStartIndex={spreadStartIndex}
      >
        {children}
      </Root>
    </PageStoreContext>
  );
};
