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

/**
 * Tells `onWidth` how wide `box` is on screen, in device pixels: at once, and
 * whenever that may have changed until the function it answers is called.
 */
export const watchDrawnWidth = (
  box: HTMLElement,
  onWidth: (width: number) => void
): (() => void) => {
  const report = (): void => {
    onWidth(box.clientWidth * window.devicePixelRatio);
  };

  report();
  const controller = new AbortController();
  const observer = new ResizeObserver(report);
  observer.observe(box);
  watchDensity(report, controller.signal);

  return () => {
    controller.abort();
    observer.disconnect();
  };
};
