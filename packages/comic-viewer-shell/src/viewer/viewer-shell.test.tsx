// @vitest-environment jsdom

import { useViewerContext } from "@publira/comic-viewer";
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
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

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
