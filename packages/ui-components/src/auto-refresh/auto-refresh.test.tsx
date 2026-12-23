// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AutoRefresh, AutoRefreshButton } from "./auto-refresh";

const router = vi.hoisted(() => ({ refresh: vi.fn<() => void>() }));

vi.mock("next/navigation", () => ({ useRouter: () => router }));

const INTERVAL_MS = 1000;

/** 12 refreshes at the interval, then waits of 2, 4, 8, 16, and 32 of it. */
const UNTIL_STOPPED_MS = 74 * INTERVAL_MS;

const LIMIT = 17;

const setVisibility = (state: DocumentVisibilityState) => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
};

const changeVisibility = (state: DocumentVisibilityState) => {
  setVisibility(state);
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};

// Each timer is set by the render that the one before it caused, so the time
// passes in steps React renders between.
const advance = (ms: number) => {
  const step = INTERVAL_MS / 2;

  for (let passed = 0; passed < ms; passed += step) {
    act(() => {
      vi.advanceTimersByTime(Math.min(step, ms - passed));
    });
  }
};

const refresher = (work = "first") => (
  <AutoRefresh intervalMs={INTERVAL_MS} key={work}>
    <AutoRefreshButton>Check again</AutoRefreshButton>
  </AutoRefresh>
);

const button = () => screen.queryByRole("button", { name: "Check again" });

beforeEach(() => {
  vi.useFakeTimers();
  setVisibility("visible");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  router.refresh.mockClear();
});

describe("AutoRefresh", () => {
  it("refreshes on every interval while the tab is visible", () => {
    render(refresher());

    expect(router.refresh).not.toHaveBeenCalled();
    advance(3 * INTERVAL_MS);

    expect(router.refresh).toHaveBeenCalledTimes(3);
    expect(button()).toBeNull();
  });

  it("does not refresh while the tab is hidden", () => {
    render(refresher());
    advance(INTERVAL_MS);
    changeVisibility("hidden");
    advance(10 * UNTIL_STOPPED_MS);

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("does not refresh in a tab opened in the background until it is shown", () => {
    setVisibility("hidden");
    render(refresher());
    advance(UNTIL_STOPPED_MS);

    expect(router.refresh).not.toHaveBeenCalled();

    changeVisibility("visible");

    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes once when the tab is shown again, then on the interval", () => {
    render(refresher());
    changeVisibility("hidden");
    advance(UNTIL_STOPPED_MS);
    changeVisibility("visible");

    expect(router.refresh).toHaveBeenCalledTimes(1);

    advance(INTERVAL_MS - 1);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    advance(1);
    expect(router.refresh).toHaveBeenCalledTimes(2);
  });

  it("waits twice as long before each refresh after the first twelve", () => {
    render(refresher());
    advance(12 * INTERVAL_MS);
    expect(router.refresh).toHaveBeenCalledTimes(12);

    advance(2 * INTERVAL_MS - 1);
    expect(router.refresh).toHaveBeenCalledTimes(12);
    advance(1);
    expect(router.refresh).toHaveBeenCalledTimes(13);

    advance(4 * INTERVAL_MS - 1);
    expect(router.refresh).toHaveBeenCalledTimes(13);
    advance(1);
    expect(router.refresh).toHaveBeenCalledTimes(14);
  });

  it("stops after the limit and offers the button instead", () => {
    render(refresher());
    advance(UNTIL_STOPPED_MS - 1);
    expect(button()).toBeNull();

    advance(1);
    expect(button()).toBeTruthy();

    advance(10 * UNTIL_STOPPED_MS);
    expect(router.refresh).toHaveBeenCalledTimes(LIMIT);
  });

  it("refreshes once per press of the button, without starting over", () => {
    render(refresher());
    advance(UNTIL_STOPPED_MS);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    advance(UNTIL_STOPPED_MS);

    expect(router.refresh).toHaveBeenCalledTimes(LIMIT + 1);
    expect(button()).toBeTruthy();
  });

  it("refreshes a stopped tab once when it is shown again", () => {
    render(refresher());
    advance(UNTIL_STOPPED_MS);
    changeVisibility("hidden");
    changeVisibility("visible");
    advance(UNTIL_STOPPED_MS);

    expect(router.refresh).toHaveBeenCalledTimes(LIMIT + 1);
    expect(button()).toBeTruthy();
  });

  it("starts over for new work", () => {
    const { rerender } = render(refresher());
    advance(UNTIL_STOPPED_MS);
    rerender(refresher("second"));

    expect(button()).toBeNull();

    advance(INTERVAL_MS);
    expect(router.refresh).toHaveBeenCalledTimes(LIMIT + 1);
  });

  it("stops once it is unmounted", () => {
    const { unmount } = render(refresher());
    unmount();
    advance(UNTIL_STOPPED_MS);
    changeVisibility("visible");

    expect(router.refresh).not.toHaveBeenCalled();
  });
});
