// @vitest-environment jsdom

import { EndPage, useViewerContext } from "@publira/comic-viewer";
import type {
  PageStatusValue,
  ViewerPage as Page,
} from "@publira/comic-viewer";
import { ChevronLeftIcon, ChevronRightIcon } from "@publira/icons";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as Viewer from ".";
import { describeVisiblePages } from "../page-status";
import { stubPageImages } from "../stub-page-images";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const pages: Page[] = [
  { id: "page-1", src: "https://example.test/1.avif", title: "Page 1" },
  { id: "page-2", src: "https://example.test/2.avif", title: "Page 2" },
  { id: "page-3", src: "https://example.test/3.avif", title: "Page 3" },
  { id: "page-4", src: "https://example.test/4.avif", title: "Page 4" },
];

/** Stands in for the caller's catalog. */
const formatPageStatus = (value: PageStatusValue): string => {
  const visible = describeVisiblePages(value);

  switch (visible.kind) {
    case "none": {
      return "No pages";
    }

    case "end-page": {
      return "The end";
    }

    case "page": {
      return `Page ${visible.first} of ${visible.total}`;
    }

    case "spread": {
      return `Pages ${visible.first}–${visible.last} of ${visible.total}`;
    }

    default: {
      return visible satisfies never;
    }
  }
};

/** The shell as an app composes it, with `children` mounted in the root. */
const Shell = ({
  actions,
  children,
  pages: shellPages = pages,
  readingDirection = "rtl",
  spreadStartIndex = 1,
}: {
  actions?: ReactNode;
  children?: ReactNode;
  pages?: Page[];
  readingDirection?: "ltr" | "rtl";
  spreadStartIndex?: number;
}) => (
  <Viewer.Root
    pages={shellPages}
    readingDirection={readingDirection}
    spreadStartIndex={spreadStartIndex}
  >
    <Viewer.Rail aria-label="Episode pages" boxHeight={0}>
      <Viewer.Page>
        <Viewer.PageLoading>Loading…</Viewer.PageLoading>
        <Viewer.PageError>
          <Viewer.PageErrorMessage>
            This page could not be loaded.
          </Viewer.PageErrorMessage>
          <Viewer.PageRetryButton>Reload</Viewer.PageRetryButton>
        </Viewer.PageError>
      </Viewer.Page>
    </Viewer.Rail>
    <Viewer.Empty>This episode has no pages.</Viewer.Empty>
    <Viewer.Toolbar>
      <Viewer.Progress aria-label="Reading progress">
        <Viewer.ProgressSlider format={formatPageStatus} />
        <Viewer.PageStatus format={formatPageStatus} />
      </Viewer.Progress>
      {actions === undefined ? null : (
        <Viewer.ToolbarActions>{actions}</Viewer.ToolbarActions>
      )}
    </Viewer.Toolbar>
    <Viewer.PageNavigation aria-label="Page navigation">
      <Viewer.PreviousPageButton aria-label="Previous page" />
      <Viewer.NextPageButton aria-label="Next page" />
    </Viewer.PageNavigation>
    {children}
  </Viewer.Root>
);

const LayoutProbe = () => {
  const { currentIndex, readingDirection, spreadStartIndex } =
    useViewerContext();

  return <p>{`${readingDirection}:${spreadStartIndex}:${currentIndex}`}</p>;
};

/** A page request that is still in flight when the test looks. */
const pendingFetch = () =>
  vi.fn<typeof fetch>(() => Promise.withResolvers<Response>().promise);

/** The path an icon draws, whatever size or class it is given. */
const pathIn = (element: HTMLElement) =>
  element.querySelector("svg path")?.getAttribute("d");

const pathOfButton = (name: string) =>
  pathIn(screen.getByRole("button", { hidden: true, name }));

const pathOfIcon = (Icon: typeof ChevronLeftIcon) =>
  pathIn(render(<Icon />).container);

/** Press the viewer the way a keyboard does, which shows or hides its controls. */
const pressViewer = () => {
  fireEvent.keyDown(screen.getByRole("region", { name: "Episode pages" }), {
    key: "Enter",
  });
};

describe("Viewer.Root", () => {
  it("opens in the reading direction and spread start it is given", () => {
    render(
      <Shell readingDirection="ltr" spreadStartIndex={0}>
        <LayoutProbe />
      </Shell>
    );

    expect(screen.getByText("ltr:0:0")).toBeDefined();
    expect(
      screen.getByRole("region", { name: "Episode pages" }).dataset
        .readingDirection
    ).toBe("ltr");
  });

  it("asks for a page with the Accept header image-server resizes by", async () => {
    const fetchMock = pendingFetch();
    vi.stubGlobal("fetch", fetchMock);

    render(<Shell />);

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    for (const [url, init] of fetchMock.mock.calls) {
      expect(pages.map((page) => page.src)).toContain(String(url));
      expect(new Headers(init?.headers).get("Accept")).toContain("image/avif");
    }
  });
});

describe("Viewer.Rail", () => {
  it("has the region the pages are read in described by the element it is given", () => {
    render(
      <Viewer.Root pages={pages} readingDirection="rtl" spreadStartIndex={1}>
        <Viewer.Rail
          aria-describedby="hint"
          aria-label="Episode pages"
          boxHeight={0}
        >
          <Viewer.Page />
        </Viewer.Rail>
      </Viewer.Root>
    );

    expect(
      screen
        .getByRole("region", { name: "Episode pages" })
        .getAttribute("aria-describedby")
    ).toBe("hint");
  });

  it("marks the track active only while a turn is under way, and one slot as the current one", () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", pendingFetch());

    const { container } = render(<Shell />);

    // The rail's classes read these attributes: the track slides only while
    // its transition is active, and only the current slot is zoomed.
    const track = container.querySelector<HTMLElement>(".pcv-viewport-track");

    const currentSlots = () =>
      container.querySelectorAll(
        '.pcv-viewport-page-set[data-rail-slot="current"]'
      );

    if (!track) {
      throw new Error("Expected the rail to render its track");
    }

    expect(track.dataset.transitionState).toBe("idle");
    expect(currentSlots()).toHaveLength(1);

    pressViewer();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    for (
      let step = 0;
      step < 200 && track.dataset.transitionState !== "active";
      step += 1
    ) {
      act(() => {
        vi.advanceTimersByTime(16);
      });
    }

    expect(track.dataset.transitionState).toBe("active");
    expect(currentSlots()).toHaveLength(1);

    fireEvent.transitionEnd(track, { propertyName: "transform" });

    expect(track.dataset.transitionState).toBe("idle");
    expect(currentSlots()).toHaveLength(1);
  });
});

describe("Viewer.Page", () => {
  it("says a page is loading while it has nothing on screen", () => {
    vi.stubGlobal("fetch", pendingFetch());

    render(<Shell />);

    expect(screen.getAllByText("Loading…").length).toBeGreaterThan(0);
  });

  it("offers another attempt at a page that failed, without turning it", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 503 }))
    );

    vi.stubGlobal("fetch", fetchMock);

    render(
      <Shell>
        <LayoutProbe />
      </Shell>
    );

    const [reload] = await screen.findAllByRole("button", { name: "Reload" });

    if (!reload) {
      throw new Error("Expected a Reload button");
    }

    expect(screen.getAllByRole("alert")[0]?.textContent).toContain(
      "This page could not be loaded."
    );
    const attempts = fetchMock.mock.calls.length;

    fireEvent.click(reload);

    expect(screen.getByText("rtl:1:0")).toBeDefined();
    await vi.waitFor(() => {
      expect(fetchMock.mock.calls.length).toBeGreaterThan(attempts);
    });
  });
});

/** Answers every page with an atlas of one image, which `header` describes. */
const deliverAtlases = (header: string) => {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(Uint8Array.from([1]), {
          headers: {
            "Content-Type": "image/webp",
            "X-Publira-Image-Puzzle": header,
          },
        })
      )
    )
  );
  stubPageImages({ height: 64, width: 96 });
};

const pageImage = (name: string) =>
  screen.getByRole("img", { hidden: true, name });

describe("Viewer.Page of an atlas", () => {
  it("is one named image composed of the atlas, with no canvas and no other image in it", async () => {
    deliverAtlases("v1;w=40;h=20;tile=16;bleed=8;columns=3;slots=1,2,3,4,5,0");
    render(<Shell />);

    await vi.waitFor(() => {
      expect(pageImage("Page 1").dataset.pageStatus).toBe("loaded");
    });

    const page = pageImage("Page 1");
    const images = [...page.querySelectorAll("image")];

    expect(page.hasAttribute("aria-busy")).toBe(false);
    expect(page.querySelector("canvas, img")).toBeNull();
    expect(images).toHaveLength(6);
    expect(
      new Set(images.map((image) => image.getAttribute("href"))).size
    ).toBe(1);
  });

  it("offers another attempt where the atlas cannot be put together", async () => {
    deliverAtlases("v2;w=40;h=20;tile=16;bleed=8;columns=3;slots=1,2,3,4,5,0");
    render(<Shell />);

    await expect(
      screen.findAllByRole("button", { name: "Reload" })
    ).resolves.toHaveLength(1);
    expect(pageImage("Page 1").dataset.pageStatus).toBe("error");
    expect(pageImage("Page 1").querySelector("image")).toBeNull();
  });
});

const zoomablePages: Page[] = pages.map((page) => ({
  ...page,
  srcset: [480, 720, 1080, 1440]
    .map((width) => `${page.src}?w=${width} ${width}w`)
    .join(", "),
}));

/** Two fingers on the viewer, `distance` apart. */
const fingers = (distance: number) => ({
  touches: [
    { clientX: 0, clientY: 0, identifier: 0 },
    { clientX: distance, clientY: 0, identifier: 1 },
  ],
});

/** Pinches the page through each scale of `scales`, without lifting a finger. */
const pinch = (scales: number[]) => {
  const viewer = screen.getByRole("region", { name: "Episode pages" });
  fireEvent.touchStart(viewer, fingers(100));

  for (const scale of scales) {
    fireEvent.touchMove(viewer, fingers(100 * scale));
  }

  return {
    release: () =>
      fireEvent.touchEnd(viewer, { changedTouches: [], touches: [] }),
  };
};

/** Turns to the next spread, through the slide that jsdom does not run. */
const turnPage = async () => {
  const viewer = screen.getByRole("region", { name: "Episode pages" });
  const track = viewer.querySelector<HTMLElement>(".pcv-viewport-track");

  if (track === null) {
    throw new Error("Expected the rail to render its track");
  }

  fireEvent.keyDown(viewer, { key: "ArrowLeft" });
  await vi.waitFor(() => {
    expect(track.dataset.transitionState).toBe("active");
  });
  fireEvent.transitionEnd(track, { propertyName: "transform" });
};

/** Lets what a gesture set off reach the store and the page be drawn again. */
const settle = () =>
  act(async () => {
    const { promise, resolve } = Promise.withResolvers<null>();
    setTimeout(resolve, 0, null);
    await promise;
  });

describe.each([
  {
    delivery: "whole",
    drawing: "canvas",
    headers: new Headers({ "Content-Type": "image/webp" }),
  },
  {
    delivery: "as an atlas",
    drawing: "image",
    headers: new Headers({
      "Content-Type": "image/webp",
      "X-Publira-Image-Puzzle":
        "v1;w=40;h=20;tile=16;bleed=8;columns=3;slots=1,2,3,4,5,0",
    }),
  },
])("Viewer.Page delivered $delivery, zoomed", ({ drawing, headers }) => {
  /** Opens the viewer on spreads of pages 400 pixels wide, and waits for the first. */
  const openViewer = async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(Uint8Array.from([1]), { headers }))
    );

    vi.stubGlobal("fetch", fetchMock);
    stubPageImages({ height: 64, width: 96 });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(
      function clientWidth(this: Element) {
        return this.getAttribute("role") === "img" ? 400 : 1000;
      }
    );

    render(
      <Shell pages={zoomablePages}>
        <EndPage>The end</EndPage>
      </Shell>
    );
    await vi.waitFor(() => {
      expect(pageImage("Page 1").dataset.pageStatus).toBe("loaded");
    });

    /** The widths page `number` has been asked for at, in order. */
    const widthsOf = (number: number) =>
      fetchMock.mock.calls
        .map(([url]) => new URL(String(url)))
        .filter(({ pathname }) => pathname === `/${number}.avif`)
        .map(({ searchParams }) => Number(searchParams.get("w")));

    return { fetchMock, widthsOf };
  };

  it("is asked for once, at the narrowest rendition that covers it, when the pinch ends", async () => {
    const { widthsOf } = await openViewer();

    const gesture = pinch([1.5, 2, 2.5]);
    await settle();
    expect(widthsOf(1)).toEqual([480]);

    gesture.release();
    await settle();
    expect(widthsOf(1)).toEqual([480, 1080]);
    expect(widthsOf(2)).toEqual([480]);
  });

  it("is asked for at the widest rendition where none covers it", async () => {
    const { widthsOf } = await openViewer();

    pinch([4]).release();
    await settle();

    expect(widthsOf(1)).toEqual([480, 1440]);
  });

  it("is asked for when it shares the spread with the end page, which the rail moves as it is", async () => {
    const { widthsOf } = await openViewer();

    await turnPage();
    await settle();
    expect(widthsOf(4)).toEqual([480]);

    await turnPage();
    pinch([2.5]).release();
    await settle();
    expect(widthsOf(4)).toEqual([480, 1080]);
  });

  it("keeps the wider rendition when the reader zooms out", async () => {
    const { widthsOf } = await openViewer();

    pinch([2.5]).release();
    await settle();
    pinch([0.5]).release();
    await settle();

    expect(widthsOf(1)).toEqual([480, 1080]);
  });

  it("stays drawn while the wider rendition loads, and when it fails to", async () => {
    const { fetchMock, widthsOf } = await openViewer();
    const wider = Promise.withResolvers<Response>();
    fetchMock.mockImplementation(() => wider.promise);

    pinch([2.5]).release();
    await settle();
    expect(widthsOf(1)).toEqual([480, 1080]);
    expect(pageImage("Page 1").dataset.pageStatus).toBe("loaded");
    expect(pageImage("Page 1").querySelector(drawing)).not.toBeNull();

    wider.resolve(new Response(null, { status: 503 }));
    await settle();
    expect(pageImage("Page 1").dataset.pageStatus).toBe("loaded");
    expect(pageImage("Page 1").querySelector(drawing)).not.toBeNull();
  });
});

describe("Viewer.Empty", () => {
  it("says the episode has no pages instead of leaving the mat bare", () => {
    render(<Shell pages={[]} />);

    expect(screen.getByText("This episode has no pages.")).toBeDefined();
  });

  it("stays out of the way of an episode that has pages", () => {
    render(<Shell />);

    expect(screen.queryByText("This episode has no pages.")).toBeNull();
  });
});

describe("Viewer.Toolbar", () => {
  it("announces the pages under the thumb in the words the page status shows", () => {
    render(<Shell />);
    pressViewer();

    const slider = screen.getByRole("slider", { name: "Reading progress" });
    expect(slider.getAttribute("aria-valuetext")).toBe("Page 1 of 4");
    expect(screen.getByText("Page 1 of 4")).toBeDefined();

    fireEvent.change(slider, { target: { value: "1" } });

    expect(slider.getAttribute("aria-valuetext")).toBe("Pages 2–3 of 4");
    expect(screen.getByText("Pages 2–3 of 4")).toBeDefined();
  });

  it("keeps room for the app's own controls only where it has some", () => {
    const { container, rerender } = render(<Shell />);

    const toolbar = () =>
      container.querySelector("[data-viewer-toolbar-actions]");

    expect(toolbar()).toBeNull();

    rerender(<Shell actions={<button type="button">Full screen</button>} />);

    expect(toolbar()?.textContent).toBe("Full screen");
  });
});

const region = () => screen.getByRole("region", { name: "Episode pages" });

/** Whether the page region is marked for its focus ring. */
const isRingDrawn = () =>
  region().closest("[data-keyboard-focus]") !== null &&
  document.activeElement === region();

const queryNextPageButton = () =>
  screen.queryByRole("button", { name: "Next page" });

/** Longer than the controls stay once nothing keeps them. */
const waitOutCountdown = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(3000);
  });

/** Focuses the region as a press of the pointer on a page does. */
const clickPage = () => {
  // jsdom takes any focus for one a key brought.
  vi.spyOn(Element.prototype, "matches").mockReturnValue(false);
  fireEvent.pointerDown(region());
  act(() => region().focus());
  vi.mocked(Element.prototype.matches).mockRestore();

  vi.spyOn(region(), "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 1000, 500)
  );
  fireEvent.click(region(), { clientX: 500 });
};

/** The page-turn control an app swaps for a link at the last page. */
const NextControl = () => {
  const { currentIndex } = useViewerContext();

  return currentIndex >= 2 ? (
    <a href="https://example.test/next">Next episode</a>
  ) : (
    <Viewer.NextPageButton aria-label="Next page" />
  );
};

describe("Keyboard focus in the viewer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", pendingFetch());
  });

  it("shows the controls on the page region and keeps them until it leaves the viewer", async () => {
    render(
      <>
        <Shell />
        <button type="button">After</button>
      </>
    );
    expect(queryNextPageButton()).toBeNull();

    act(() => region().focus());
    expect(isRingDrawn()).toBe(true);
    await waitOutCountdown();
    expect(queryNextPageButton()).not.toBeNull();

    act(() => screen.getByRole("slider", { name: "Reading progress" }).focus());
    await waitOutCountdown();
    expect(queryNextPageButton()).not.toBeNull();

    act(() => screen.getByRole("button", { name: "After" }).focus());
    await waitOutCountdown();
    expect(queryNextPageButton()).toBeNull();
  });

  it("draws no ring for a click, and leaves the controls it shows to hide on their own", async () => {
    render(<Shell />);

    clickPage();
    expect(queryNextPageButton()).not.toBeNull();

    fireEvent.keyDown(region(), { key: "ArrowLeft" });
    await waitOutCountdown();
    expect(queryNextPageButton()).toBeNull();
    expect(isRingDrawn()).toBe(false);
  });

  it("keeps the controls Enter shows after a click", async () => {
    render(<Shell />);

    clickPage();
    await waitOutCountdown();
    pressViewer();
    await waitOutCountdown();

    expect(queryNextPageButton()).not.toBeNull();
    expect(isRingDrawn()).toBe(true);
  });

  it("hides the controls on Enter, and shows them as Tab leaves the page region for them", () => {
    render(<Shell />);
    act(() => region().focus());

    pressViewer();
    expect(queryNextPageButton()).toBeNull();

    fireEvent.keyDown(region(), { key: "Tab", shiftKey: true });
    expect(queryNextPageButton()).toBeNull();

    fireEvent.keyDown(region(), { key: "Tab" });
    expect(queryNextPageButton()).not.toBeNull();
  });

  it("starts the countdown again once the pointer is pressed on a page", async () => {
    render(<Shell />);
    act(() => region().focus());

    fireEvent.pointerDown(region());
    await waitOutCountdown();

    expect(queryNextPageButton()).toBeNull();
  });

  it.each([
    { back: "ArrowRight", on: "ArrowLeft", readingDirection: "rtl" },
    { back: "ArrowLeft", on: "ArrowRight", readingDirection: "ltr" },
  ] as const)(
    "turns the pages of a $readingDirection episode with the arrow keys from a button",
    ({ back, on, readingDirection }) => {
      render(
        <Shell
          actions={<button type="button">Full screen</button>}
          readingDirection={readingDirection}
          spreadStartIndex={0}
        >
          <LayoutProbe />
        </Shell>
      );
      act(() => region().focus());

      for (const name of ["Full screen", "Next page"]) {
        const button = screen.getByRole("button", { name });

        fireEvent.keyDown(button, { altKey: true, key: on });
        expect(screen.getByText(`${readingDirection}:0:0`)).toBeDefined();

        fireEvent.keyDown(button, { key: on });
        expect(screen.getByText(`${readingDirection}:0:2`)).toBeDefined();

        fireEvent.keyDown(button, { key: back });
        expect(screen.getByText(`${readingDirection}:0:0`)).toBeDefined();
      }
    }
  );

  it("leaves the arrow keys on the slider to it", () => {
    render(
      <Shell spreadStartIndex={0}>
        <LayoutProbe />
      </Shell>
    );
    act(() => region().focus());

    const isLeftToBrowser = fireEvent.keyDown(
      screen.getByRole("slider", { name: "Reading progress" }),
      { key: "ArrowLeft" }
    );

    expect(isLeftToBrowser).toBe(true);
    expect(screen.getByText("rtl:0:0")).toBeDefined();
  });

  it("moves to the page region from a button the last page disables", () => {
    render(<Shell spreadStartIndex={0} />);
    act(() => region().focus());

    const button = screen.getByRole("button", { name: "Next page" });
    act(() => button.focus());
    fireEvent.click(button);

    expect(document.activeElement).toBe(region());
  });

  it("moves to the page region from a button the last page replaces, and lets the controls hide after it leaves", async () => {
    render(
      <>
        <Viewer.Root pages={pages} readingDirection="rtl" spreadStartIndex={0}>
          <Viewer.Rail aria-label="Episode pages" boxHeight={0}>
            <Viewer.Page />
          </Viewer.Rail>
          <Viewer.PageNavigation aria-label="Page navigation">
            <NextControl />
          </Viewer.PageNavigation>
        </Viewer.Root>
        <button type="button">After</button>
      </>
    );
    act(() => region().focus());

    const button = screen.getByRole("button", { name: "Next page" });
    act(() => button.focus());
    fireEvent.click(button);
    expect(document.activeElement).toBe(region());
    expect(screen.getByRole("link", { name: "Next episode" })).toBeDefined();

    act(() => screen.getByRole("button", { name: "After" }).focus());
    await waitOutCountdown();
    expect(screen.queryByRole("link", { name: "Next episode" })).toBeNull();
  });

  it("moves to the page region from the reload control, which leaves with the error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() =>
        Promise.resolve(new Response(null, { status: 503 }))
      )
    );
    render(<Shell />);
    await waitOutCountdown();

    const button = within(
      pageImage("Page 1").parentElement ?? region()
    ).getByRole("button", { name: "Reload" });

    act(() => button.focus());
    fireEvent.click(button);

    expect(document.activeElement).toBe(region());
  });
});

describe("Viewer.PageNavigation", () => {
  it.each([
    {
      Backward: ChevronRightIcon,
      Forward: ChevronLeftIcon,
      readingDirection: "rtl",
    },
    {
      Backward: ChevronLeftIcon,
      Forward: ChevronRightIcon,
      readingDirection: "ltr",
    },
  ] as const)(
    "points each chevron the way a $readingDirection episode turns",
    ({ Backward, Forward, readingDirection }) => {
      render(<Shell readingDirection={readingDirection} />);

      expect(pathOfIcon(Forward)).not.toBe(pathOfIcon(Backward));
      expect(pathOfButton("Next page")).toBe(pathOfIcon(Forward));
      expect(pathOfButton("Previous page")).toBe(pathOfIcon(Backward));
    }
  );

  it("turns the page in the reading direction", () => {
    render(
      <Shell spreadStartIndex={0}>
        <LayoutProbe />
      </Shell>
    );
    pressViewer();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    expect(screen.getByText("rtl:0:2")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));

    expect(screen.getByText("rtl:0:0")).toBeDefined();
  });
});
