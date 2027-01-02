"use client";

import { useViewerContext } from "@publira/comic-viewer";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FocusEvent, JSX, KeyboardEvent, ReactNode, Ref } from "react";

/**
 * Shows the controls as keyboard focus arrives in the rail, and keeps them
 * there until it leaves, so that Tab can go on to them: while hidden they are
 * `inert`, and Tab would pass them by.
 *
 * Focus a pointer brought leaves the countdown running, and a press of the
 * pointer starts it again. Enter and Space still hide the controls and bring
 * them back, and Tab brings them back on its way to them.
 *
 * The focus ring of the page region is drawn for the same focus, and not by
 * `:focus-visible`, which a browser also gives a region that was clicked once
 * an arrow key turns the page. It lies over the pages and the toolbar, clear of
 * the edge of the mat, which can meet a ground of the ring's own colour. A line
 * of the mat on either side tells it from a page as light or as dark as the ink.
 */
export const RailKeyboardFocus = ({
  children,
  ref,
}: {
  children: ReactNode;
  ref?: Ref<HTMLDivElement>;
}): JSX.Element => {
  const { areControlsVisible, holdControls, toggleControls } =
    useViewerContext();

  const [isHeld, setIsHeld] = useState(false);

  useEffect(() => {
    if (!isHeld) {
      return;
    }

    holdControls(true);

    return () => {
      holdControls(false);
    };
  }, [holdControls, isHeld]);

  const showControls = () => {
    setIsHeld(true);

    if (!areControlsVisible) {
      toggleControls();
    }
  };

  const onFocus = (event: FocusEvent) => {
    if (event.target.matches(":focus-visible")) {
      showControls();
    }
  };

  const onBlur = (event: FocusEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsHeld(false);
    }
  };

  // The capture phase, because the viewport stops the keys it handles.
  const onKeyDownCapture = (event: KeyboardEvent) => {
    if (event.key === "Tab" && !event.shiftKey) {
      showControls();
    } else if (event.key === "Enter" || event.key === " ") {
      setIsHeld(true);
    }
  };

  const onPointerDownCapture = () => {
    setIsHeld(false);
  };

  return (
    <div
      className="contents"
      data-keyboard-focus={isHeld || undefined}
      onBlur={onBlur}
      onFocus={onFocus}
      onKeyDownCapture={onKeyDownCapture}
      onPointerDownCapture={onPointerDownCapture}
      ref={ref}
    >
      {children}
      <div className="pointer-events-none absolute inset-1 z-20 hidden border-2 border-viewer-ink ring-2 inset-ring-2 ring-viewer-mat inset-ring-viewer-mat in-data-keyboard-focus:peer-focus:block" />
    </div>
  );
};

/** The region the pages are read in, of the viewer `element` is in. */
export const pageRegionOf = (element: Element): HTMLElement | null =>
  element.closest(".pcv-root")?.querySelector<HTMLElement>(".pcv-viewport") ??
  null;

/**
 * Turns the pages with the arrow keys from a button or a link of the controls,
 * which has no use for them itself; the slider keeps its own.
 *
 * A turn that reaches an end disables the button that made it, or puts a link
 * in its place. The page region takes the focus then, as it does from a control
 * that a turn moves off screen.
 */
export const ControlsKeyboard = ({
  children,
}: {
  children: ReactNode;
}): JSX.Element => {
  const { goToNext, goToPrev, readingDirection } = useViewerContext();
  const boxRef = useRef<HTMLDivElement>(null);
  const focusedRef = useRef<Element | null>(null);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const focused = focusedRef.current;

    if (
      box === null ||
      focused === null ||
      (focused.isConnected && !focused.matches(":disabled"))
    ) {
      return;
    }

    if (!focused.isConnected) {
      // No blur is heard from an element React removes, and without one the
      // library would hold the controls on screen for good.
      box.dispatchEvent(
        new globalThis.FocusEvent("focusout", { bubbles: true })
      );
    }

    pageRegionOf(box)?.focus({ preventScroll: true });
  });

  const onFocus = (event: FocusEvent) => {
    focusedRef.current = event.target;
  };

  const onBlur = () => {
    focusedRef.current = null;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.key !== "ArrowLeft" && event.key !== "ArrowRight") ||
      !(event.target instanceof Element) ||
      event.target.closest("a[href], button") === null
    ) {
      return;
    }

    event.preventDefault();

    if ((event.key === "ArrowLeft") === (readingDirection === "rtl")) {
      goToNext();
    } else {
      goToPrev();
    }
  };

  return (
    <div
      className="contents"
      onBlur={onBlur}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      ref={boxRef}
      role="presentation"
    >
      {children}
    </div>
  );
};
