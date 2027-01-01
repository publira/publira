"use client";

import { cn } from "@publira/utils";
import { useEffect, useMemo, useRef } from "react";
import type { JSX } from "react";

import { watchDrawnWidth } from "./drawn-width";
import { pageProportions, sizeOfPage } from "./page-size";
import { createPageStore } from "./page-store";
import { createPageFetcher } from "./viewer-fetch";
import { toViewerPage } from "./viewer-pages";
import type { ViewerPageImage } from "./viewer-pages";
import { usePageLoad } from "./viewer/page-context";
import { PageDrawing } from "./viewer/page-drawing";

/** How far off screen a page is loaded, so that it is there once scrolled to. */
const LOADING_MARGIN = "1000px 0px";

/**
 * One page outside of the viewer, for a list of an episode's pages. It covers the
 * box it is in, as an `img` with `object-fit: cover` does, and is loaded once it
 * is near the screen. A page that cannot be loaded shows its `aria-label`, as an
 * `img` does its `alt`.
 *
 * It is fetched and drawn as the viewer does it, so a page delivered as an atlas
 * of shuffled tiles is composed.
 */
export const PageThumbnail = ({
  "aria-label": ariaLabel,
  image,
}: {
  "aria-label": string;
  image: ViewerPageImage;
}): JSX.Element => {
  const store = useMemo(() => createPageStore(createPageFetcher()), []);

  const page = useMemo(
    () => toViewerPage(image, ariaLabel),
    [ariaLabel, image]
  );

  const load = usePageLoad(store, page);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = boxRef.current;

    if (box === null) {
      return;
    }

    let stopWatching: (() => void) | undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          stopWatching = watchDrawnWidth(box, (width) => {
            store.load(page, width, false);
          });
        }
      },
      { rootMargin: LOADING_MARGIN }
    );

    observer.observe(box);

    return () => {
      observer.disconnect();
      stopWatching?.();
    };
  }, [page, store]);

  const size = sizeOfPage(page, load.image);

  return (
    <div
      aria-busy={
        (load.image === undefined && load.status !== "error") || undefined
      }
      aria-label={ariaLabel}
      className="[container-type:size] relative size-full overflow-hidden"
      role="img"
    >
      <div
        className={cn(
          "absolute overflow-hidden",
          size === undefined
            ? "inset-0"
            : "top-1/2 left-1/2 aspect-(--page-aspect) w-[max(100cqw,calc(100cqh*var(--page-aspect)))] -translate-1/2"
        )}
        ref={boxRef}
        style={size === undefined ? undefined : pageProportions(size)}
      >
        {load.image === undefined ? null : <PageDrawing image={load.image} />}
      </div>
      {load.status === "error" ? ariaLabel : null}
    </div>
  );
};
