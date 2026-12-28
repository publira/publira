const observeNothing = () => {
  // Nothing in jsdom has a size to report.
};

/**
 * jsdom implements no `ResizeObserver`, and dnd-kit constructs one as soon as
 * it is imported, `@publira/comic-viewer` as soon as its viewport mounts — so
 * a screen holding either cannot even be rendered without this. Nothing such
 * an observer would report is meaningful in jsdom, where every element
 * measures zero, so the stub only has to exist: what a drag actually does is
 * covered by the e2e suite.
 *
 * A workspace names this file in its config's `setupFiles` instead of
 * importing it from a setup file of its own: `next build` type-checks an app's
 * setup file, and the web images build from a `turbo prune` output, which
 * leaves the repository root's files out.
 */
class ResizeObserverStub implements ResizeObserver {
  disconnect = observeNothing;
  observe = observeNothing;
  unobserve = observeNothing;
}

globalThis.ResizeObserver ??= ResizeObserverStub;
