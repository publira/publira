"use client";

import { ViewportPage } from "@publira/comic-viewer";
import { Button } from "@publira/ui-components/button";
import { cn } from "@publira/utils";
import { useLayoutEffect, useRef } from "react";
import type { CSSProperties, JSX, ReactNode } from "react";

import type { PageImage } from "../page-image";
import type { ImageSize } from "../page-puzzle";
import { usePageState, usePageStore } from "./page-context";
import { PageDrawing } from "./page-drawing";

/** Calls `onChange` whenever the screen shows more or fewer pixels to a CSS one. */
const watchDensity = (onChange: () => void, signal: AbortSignal): void => {
  window
    .matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`)
    .addEventListener(
      "change",
      () => {
        onChange();
        watchDensity(onChange, signal);
      },
      { once: true, signal }
    );
};

const sizeOfImage = (image: PageImage | undefined): ImageSize | undefined =>
  image?.kind === "atlas" ? image.puzzle : image?.pixels;

const pageProportions = ({ height, width }: ImageSize): CSSProperties =>
  // SAFETY: React writes a `--` custom property onto the element's style as it
  // is; `CSSProperties` only has no key for one.
  ({
    "--page-aspect": width / height,
    "--page-width": width,
  }) as CSSProperties;

/**
 * The page template the rail renders for every page: the page, as one image
 * named by its title, and over it the `children` that say what the image cannot
 * show on its own, {@link ViewerPageLoading} and {@link ViewerPageError}.
 *
 * Its box is the page as it is on screen, and is laid out from the centre of the
 * viewport, where {@link ViewerRail} puts the slot: the viewer works out how far
 * a zoomed page can be moved from the boxes of everything in the rail, and a slot
 * with a size of its own would let it be moved past its edges.
 */
export const ViewerPage = ({
  children,
}: {
  children?: ReactNode;
}): JSX.Element => {
  const store = usePageStore();
  const { load, page } = usePageState();
  const boxRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const box = boxRef.current;

    if (box === null) {
      return;
    }

    const isAhead = box.closest('[data-rail-slot="current"]') === null;

    const request = (): void => {
      store.load(page, box.clientWidth * window.devicePixelRatio, isAhead);
    };

    request();
    const controller = new AbortController();
    const observer = new ResizeObserver(request);
    observer.observe(box);
    watchDensity(request, controller.signal);

    return () => {
      controller.abort();
      observer.disconnect();
    };
  }, [page, store]);

  const size =
    page.width && page.height
      ? { height: page.height, width: page.width }
      : sizeOfImage(load.image);

  return (
    <ViewportPage
      className={cn(
        "absolute top-[calc(var(--page-box-height)/-2)] left-[calc(var(--page-box-width)/-2)] h-(--page-box-height) w-(--page-box-width) overflow-hidden bg-viewer-mat [--page-slot-width:100cqw] not-data-[page-layout=spread]:data-[page-side]:[--page-slot-width:50cqw] not-data-[page-layout=spread]:data-[page-side=left]:left-[calc(var(--page-box-width)*-1)] not-data-[page-layout=spread]:data-[page-side=right]:left-0",
        size === undefined
          ? "[--page-box-height:100cqh] [--page-box-width:var(--page-slot-width)]"
          : "[--page-box-height:calc(var(--page-box-width)/var(--page-aspect))] [--page-box-width:min(var(--page-slot-width),calc(100cqh*var(--page-aspect)))] group-data-[page-fit-mode=actual]:[--page-box-width:calc(var(--page-width)*1px)] group-data-[page-fit-mode=width]:[--page-box-width:var(--page-slot-width)]"
      )}
      style={size === undefined ? undefined : pageProportions(size)}
    >
      <div
        aria-busy={
          (load.image === undefined && load.status !== "error") || undefined
        }
        aria-label={page.title}
        className="absolute inset-0"
        data-page-status={load.status}
        ref={boxRef}
        role="img"
      >
        {load.image === undefined ? null : <PageDrawing image={load.image} />}
      </div>
      {children}
    </ViewportPage>
  );
};

/** Shown over a page that has nothing on screen yet. */
export const ViewerPageLoading = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element | null => {
  const { load } = usePageState();

  return load.status === "loading" ? (
    <p className="absolute inset-0 flex items-center justify-center text-sm text-viewer-ink">
      {children}
    </p>
  ) : null;
};

/**
 * Shown over a page whose fetch or decode failed, holding what went wrong
 * ({@link ViewerPageErrorMessage}) and the control that asks for another
 * attempt ({@link ViewerPageRetryButton}).
 */
export const ViewerPageError = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element | null => {
  const { load } = usePageState();

  return load.status === "error" ? (
    <div
      className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-viewer-mat/90 px-6 text-center"
      role="alert"
    >
      {children}
    </div>
  ) : null;
};

export const ViewerPageErrorMessage = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => <p className="text-sm text-viewer-ink">{children}</p>;

export const ViewerPageRetryButton = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => {
  const store = usePageStore();
  const { page } = usePageState();

  return (
    // The click stops here. A click near the edge of the viewport turns the
    // page, and an unpaired page keeps the half of the spread its own parity
    // gives it — so this control is drawn inside that zone whenever the page
    // it covers stands alone. Without this the reader would be carried to the
    // next spread by the button they pressed to stay put. The viewport
    // already makes the same exception for keyboard input.
    <Button
      onClick={(event) => {
        event.stopPropagation();
        store.retry(page);
      }}
      size="sm"
      variant="outline"
    >
      {children}
    </Button>
  );
};
