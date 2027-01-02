// @vitest-environment jsdom

import { useViewerContext } from "@publira/comic-viewer";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { act } from "react";
import type React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { EpisodeDetail } from "#lib/catalog";
import { renderWithClientMessages } from "#lib/render-with-client-messages";

import { READING_POSITION_SAVE_DELAY_MS } from "../_lib/reading-position";
import { EpisodeComicViewer } from "./episode-comic-viewer";
import { EpisodeNeighborKeyNavigation } from "./episode-neighbor-key-navigation";
import { EpisodeReadRecorder } from "./episode-read-recorder";
import { EpisodeReadingPositionRecorder } from "./episode-reading-position-recorder";

/** The body the viewer saves a reading position with. */
const readingPositionReportSchema = z.object({ pageIndex: z.number() });

const { mockPush } = vi.hoisted(() => ({ mockPush: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

vi.mock("next/link", () => ({
  default: ({ children, className, href }: React.ComponentProps<"a">) => (
    <a className={className} href={href}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  mockPush.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const pages = [
  { id: "page-1", src: "https://example.test/1.avif", title: "Page 1" },
  { id: "page-2", src: "https://example.test/2.avif", title: "Page 2" },
  { id: "page-3", src: "https://example.test/3.avif", title: "Page 3" },
  { id: "page-4", src: "https://example.test/4.avif", title: "Page 4" },
];

const LayoutProbe = () => {
  const { readingDirection, spreadStartIndex } = useViewerContext();

  return <p>{`${readingDirection}:${spreadStartIndex}`}</p>;
};

describe("EpisodeComicViewer", () => {
  it("turns a left-to-right episode left to right", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="ltr"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      >
        <LayoutProbe />
      </EpisodeComicViewer>
    );

    expect(screen.getByText("ltr:1")).toBeDefined();
    expect(
      screen.getByRole("region", { name: "Comic pages" }).dataset
        .readingDirection
    ).toBe("ltr");
  });

  it("pairs from the first page when the episode says so", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={0}
        wideViewerEnabled={false}
      >
        <LayoutProbe />
      </EpisodeComicViewer>
    );

    expect(screen.getByText("rtl:0")).toBeDefined();
  });
});

const wideViewerMarker = (container: HTMLElement) =>
  container.querySelector<HTMLElement>("[data-wide-viewer]");

/**
 * Press the viewer the way a keyboard does, which shows or hides its controls.
 * `name` is the viewer's label in the catalog the test renders with.
 */
const pressViewer = (name = "Comic pages") => {
  fireEvent.keyDown(screen.getByRole("region", { name }), { key: "Enter" });
};

describe("EpisodeComicViewer wide viewer", () => {
  it("widens on the control, marks itself, and hands the choice to the server", async () => {
    const saveWideViewer = vi.fn(() => Promise.resolve());

    const { container } = await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        saveWideViewer={saveWideViewer}
        spreadStartIndex={1}
        wideViewerEnabled={false}
      />
    );

    expect(wideViewerMarker(container)).toBeNull();

    pressViewer();
    fireEvent.click(
      screen.getByRole("button", { name: "Widen to the window" })
    );

    // The controls the reader just used are still shown, and so is the header.
    expect(wideViewerMarker(container)?.dataset.wideViewer).toBe("revealed");
    expect(
      screen
        .getByRole("button", { name: "Restore the page width" })
        .getAttribute("aria-pressed")
    ).toBe("true");
    expect(window.sessionStorage.getItem("publira.wide-viewer")).toBe("true");
    expect(saveWideViewer).toHaveBeenCalledWith(true);
  });

  it("brings the header back with the reader controls when the viewer is pressed", async () => {
    const { container } = await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled
      />
    );

    // The reader controls start hidden, so the header starts retracted.
    expect(wideViewerMarker(container)?.dataset.wideViewer).toBe("retracted");

    pressViewer();
    expect(wideViewerMarker(container)?.dataset.wideViewer).toBe("revealed");

    pressViewer();
    expect(wideViewerMarker(container)?.dataset.wideViewer).toBe("retracted");
  });

  it("restores the width, and keeps a guest's choice in the browser alone", async () => {
    const { container } = await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled
      />
    );

    pressViewer();
    fireEvent.click(
      screen.getByRole("button", { name: "Restore the page width" })
    );

    expect(wideViewerMarker(container)).toBeNull();
    expect(window.sessionStorage.getItem("publira.wide-viewer")).toBe("false");
  });

  it("follows a choice this tab already made over the value the server read", async () => {
    window.sessionStorage.setItem("publira.wide-viewer", "true");

    const { container } = await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      />
    );

    expect(wideViewerMarker(container)).not.toBeNull();
  });
});

const episode: EpisodeDetail = {
  coinName: "",
  coinPrice: 0,
  coinRentalPrice: 0,
  credits: [],
  id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  locale: "en",
  orderIndex: 1,
  price: 0,
  publicId: "EPISODE_001",
  publishedAt: "2026-08-01T00:00:00Z",
  purchaseSurface: "all",
  ratingCount: 0n,
  readingDirection: "rtl",
  readingPeriodHours: 0,
  rentalPeriodHours: 0,
  rentalPrice: 0,
  scheduledAt: "",
  spreadStartIndex: 1,
  status: "published",
  title: "First light",
};

const CurrentIndexProbe = () => {
  const { currentIndex } = useViewerContext();

  return <p>{`current:${currentIndex}`}</p>;
};

const progressSlider = () =>
  screen.getByRole("slider", { name: "Reading progress" });

/** The page status under the slider, which names the spread it points at. */
const pageStatus = () => screen.getByText(/^Pages? /u);

/** The reader rests where they are for longer than the save delay. */
const settle = () =>
  act(() => vi.advanceTimersByTimeAsync(READING_POSITION_SAVE_DELAY_MS));

/** Grab the thumb and move it to `positions` in turn, without letting go. */
const dragThumb = (...positions: number[]) => {
  const slider = progressSlider();
  fireEvent.pointerDown(slider);

  for (const position of positions) {
    fireEvent.change(slider, { target: { value: String(position) } });
  }
};

const releaseThumb = () => {
  fireEvent.pointerUp(window);
};

describe("EpisodeComicViewer progress slider", () => {
  it("counts every page of the episode and the end page after it", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        endPage={<p>Leave a comment</p>}
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      />
    );
    pressViewer();

    const slider = progressSlider();
    expect(slider.getAttribute("min")).toBe("0");
    expect(slider.getAttribute("max")).toBe(String(pages.length));
    expect(pageStatus().textContent).toBe("Page 1 of 4");
  });

  it("counts a preview's pages alone, and calls the page after them the end of the preview", async () => {
    const previewPages = pages.slice(0, 3);

    await renderWithClientMessages(
      <EpisodeComicViewer
        endPage={<p>Buy this episode</p>}
        pages={previewPages}
        preview
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      />
    );
    pressViewer();

    const slider = progressSlider();
    expect(slider.getAttribute("max")).toBe(String(previewPages.length));
    expect(pageStatus().textContent).toBe("Page 1 of 3");

    fireEvent.change(slider, {
      target: { value: String(previewPages.length) },
    });
    releaseThumb();

    expect(slider.getAttribute("aria-valuetext")).toBe("End of the preview");
    expect(
      screen.getByRole("region", { name: "End of the preview" }).textContent
    ).toBe("Buy this episode");
    expect(screen.queryByRole("region", { name: "The end" })).toBeNull();
  });

  it("announces the pages under the thumb in the words the page status shows", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      />
    );
    pressViewer();

    // The library's own value text joins a range with a hyphen, so the
    // catalog's en dash proves the slider took the storefront's formatter.
    const slider = progressSlider();

    const expectAnnounced = (label: string) => {
      expect(pageStatus().textContent).toBe(label);
      expect(slider.getAttribute("aria-valuetext")).toBe(label);
    };

    expectAnnounced("Page 1 of 4");

    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: "1.4" } });
    expectAnnounced("Pages 2–3 of 4");

    releaseThumb();
    expectAnnounced("Pages 2–3 of 4");
  });

  it("shows the page under the thumb while dragging and turns to it on release", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      >
        <CurrentIndexProbe />
      </EpisodeComicViewer>
    );
    pressViewer();

    dragThumb(1.4, 2.6);

    expect(pageStatus().textContent).toBe("Page 4 of 4");
    expect(
      screen.getByText("current:0"),
      "the reader has not left the page they were on mid-drag"
    ).toBeDefined();

    releaseThumb();

    expect(screen.getByText("current:3")).toBeDefined();
    expect(pageStatus().textContent).toBe("Page 4 of 4");
  });

  it("saves the page the reader lets go on, once, and nothing the thumb passed over", async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 204 }))
    );

    vi.stubGlobal("fetch", fetchMock);

    // The viewer fetches the page images through the same global.
    const savedPageIndices = () =>
      fetchMock.mock.calls
        .filter(([url]) => String(url).endsWith("/reading-position"))
        .map(
          ([, init]) =>
            readingPositionReportSchema.parse(JSON.parse(String(init?.body)))
              .pageIndex
        );

    await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      >
        <EpisodeReadingPositionRecorder episode={episode} />
      </EpisodeComicViewer>
    );
    await settle();
    expect(
      savedPageIndices(),
      "opening the episode saves its first page"
    ).toEqual([0]);

    pressViewer();
    dragThumb(1);
    // Holding the thumb over a page for longer than the save delay is not
    // settling on it.
    await settle();
    dragThumb(2.6);
    await settle();
    releaseThumb();
    await settle();

    expect(savedPageIndices()).toEqual([0, 3]);
  });

  it("finishes the episode when the reader lets go on its last page, and not before", async () => {
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 204 }))
    );

    vi.stubGlobal("fetch", fetchMock);

    const readReports = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/read"));

    await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      >
        <EpisodeReadRecorder episode={episode} />
      </EpisodeComicViewer>
    );
    pressViewer();

    dragThumb(3);
    expect(
      readReports(),
      "the last page under the thumb is not yet read"
    ).toHaveLength(0);

    releaseThumb();
    expect(readReports()).toHaveLength(1);
  });

  it("turns one spread for a keyboard step on the focused slider", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      >
        <CurrentIndexProbe />
      </EpisodeComicViewer>
    );
    pressViewer();

    // jsdom has no native range behaviour, so the step an arrow key makes is
    // delivered as the change event the browser would fire for it: one index
    // on from where the thumb rests.
    fireEvent.change(progressSlider(), { target: { value: "1" } });

    expect(screen.getByText("current:1")).toBeDefined();
    expect(pageStatus().textContent).toBe("Pages 2–3 of 4");

    fireEvent.change(progressSlider(), { target: { value: "2" } });

    expect(
      screen.getByText("current:3"),
      "a step onto the facing page of a spread goes on to the next spread"
    ).toBeDefined();
    expect(pageStatus().textContent).toBe("Page 4 of 4");
  });

  it("leaves an arrow key on the focused slider to the slider at the end of the episode", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        initialPageIndex={pages.length - 1}
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      >
        <EpisodeNeighborKeyNavigation nextHref="/series/SERIES_001/episodes/EPISODE_002" />
      </EpisodeComicViewer>
    );
    pressViewer();

    const slider = progressSlider();
    slider.focus();
    fireEvent.keyDown(slider, { key: "ArrowLeft" });
    fireEvent.keyDown(slider, { key: "ArrowLeft" });

    expect(
      screen.queryByText("Press the key again to open the next episode.")
    ).toBeNull();
    expect(mockPush).not.toHaveBeenCalled();
  });
});

describe("EpisodeComicViewer arrow keys", () => {
  it("turns the page from an arrow key pressed while focus is outside the pages", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      >
        <CurrentIndexProbe />
      </EpisodeComicViewer>
    );

    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });

    expect(await screen.findByText("current:1")).toBeDefined();
  });
});

describe("EpisodeComicViewer page keys", () => {
  it.each(["ltr", "rtl"] as const)(
    "turns on with Page Down and back with Page Up in a %s episode",
    async (readingDirection) => {
      await renderWithClientMessages(
        <EpisodeComicViewer
          pages={pages}
          readingDirection={readingDirection}
          spreadStartIndex={1}
          wideViewerEnabled={false}
        >
          <CurrentIndexProbe />
        </EpisodeComicViewer>
      );

      fireEvent.keyDown(document.body, { key: "PageDown" });
      expect(await screen.findByText("current:1")).toBeDefined();

      fireEvent.keyDown(document.body, { key: "PageUp" });
      expect(await screen.findByText("current:0")).toBeDefined();
    }
  );

  it("leaves the keys to a form field and to a button", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      >
        <CurrentIndexProbe />
        <textarea aria-label="Comment" />
        <button type="button">Post</button>
      </EpisodeComicViewer>
    );

    // `fireEvent` answers false for an event whose default was prevented.
    for (const control of [
      screen.getByRole("textbox", { name: "Comment" }),
      screen.getByRole("button", { name: "Post" }),
    ]) {
      expect(fireEvent.keyDown(control, { key: "PageDown" })).toBe(true);
    }

    expect(screen.getByText("current:0")).toBeDefined();
  });
});

describe("EpisodeComicViewer key hint", () => {
  it.each([
    {
      hint: "Press ← or Page Down for the next page, and → or Page Up for the previous one. Press Tab to reach the pages, then Enter to show the controls.",
      readingDirection: "rtl",
    },
    {
      hint: "Press → or Page Down for the next page, and ← or Page Up for the previous one. Press Tab to reach the pages, then Enter to show the controls.",
      readingDirection: "ltr",
    },
  ] as const)(
    "describes the pages of a $readingDirection episode by the keys that turn them",
    async ({ hint, readingDirection }) => {
      await renderWithClientMessages(
        <EpisodeComicViewer
          pages={pages}
          readingDirection={readingDirection}
          spreadStartIndex={1}
          wideViewerEnabled={false}
        />
      );

      const region = screen.getByRole("region", { name: "Comic pages" });

      expect(
        document.querySelector(
          `#${CSS.escape(region.getAttribute("aria-describedby") ?? "")}`
        )
      ).toBe(screen.getByText(hint));
    }
  );
});

describe("EpisodeComicViewer neighbouring episodes", () => {
  it("hands the control that has run out of pages over to the episode before", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        nextEpisodeHref="/series/SR01/episodes/EP03"
        pages={pages}
        previousEpisodeHref="/series/SR01/episodes/EP01"
        readingDirection="rtl"
        spreadStartIndex={0}
        wideViewerEnabled={false}
      />
    );

    // The controls start hidden, which takes them out of the accessibility
    // tree until a tap brings them out.
    const previous = screen.getByRole("link", {
      hidden: true,
      name: "Previous episode",
    });

    expect(previous.getAttribute("href")).toBe("/series/SR01/episodes/EP01");
    expect(
      screen.queryByRole("button", { hidden: true, name: "Previous page" })
    ).toBeNull();
    // The other end still has pages to turn.
    expect(
      screen.getByRole("button", { hidden: true, name: "Next page" })
    ).toBeDefined();
    expect(
      screen.queryByRole("link", { hidden: true, name: "Next episode" })
    ).toBeNull();
  });

  it("hands the control over to the episode after on the last page", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        initialPageIndex={pages.length - 1}
        nextEpisodeHref="/series/SR01/episodes/EP03"
        pages={pages}
        previousEpisodeHref="/series/SR01/episodes/EP01"
        readingDirection="ltr"
        spreadStartIndex={0}
        wideViewerEnabled={false}
      />
    );

    const next = screen.getByRole("link", {
      hidden: true,
      name: "Next episode",
    });

    expect(next.getAttribute("href")).toBe("/series/SR01/episodes/EP03");
    expect(
      screen.queryByRole("button", { hidden: true, name: "Next page" })
    ).toBeNull();
    expect(
      screen.getByRole("button", { hidden: true, name: "Previous page" })
    ).toBeDefined();
  });

  it("hands the control over once the reader turns to the last spread", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        nextEpisodeHref="/series/SR01/episodes/EP03"
        pages={pages}
        readingDirection="ltr"
        spreadStartIndex={0}
        wideViewerEnabled={false}
      />
    );

    fireEvent.click(
      screen.getByRole("button", { hidden: true, name: "Next page" })
    );

    expect(
      await screen.findByRole("link", { hidden: true, name: "Next episode" })
    ).toBeDefined();
  });

  it("hands the control over on the spread the end page shares with the last page", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        endPage={<p>Leave a comment</p>}
        initialPageIndex={pages.length - 1}
        nextEpisodeHref="/series/SR01/episodes/EP03"
        pages={pages}
        readingDirection="ltr"
        spreadStartIndex={1}
        wideViewerEnabled={false}
      />
    );

    expect(
      screen.getByRole("link", { hidden: true, name: "Next episode" })
    ).toBeDefined();
  });

  it("keeps the page-turn control on the last page while the end page is still ahead", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        endPage={<p>Leave a comment</p>}
        initialPageIndex={pages.length - 1}
        nextEpisodeHref="/series/SR01/episodes/EP03"
        pages={pages}
        readingDirection="ltr"
        spreadStartIndex={0}
        wideViewerEnabled={false}
      />
    );

    expect(
      screen.getByRole("button", { hidden: true, name: "Next page" })
    ).toBeDefined();
    expect(
      screen.queryByRole("link", { hidden: true, name: "Next episode" })
    ).toBeNull();
  });

  it("keeps the page-turn control where there is no episode to hand over to", async () => {
    await renderWithClientMessages(
      <EpisodeComicViewer
        pages={pages}
        readingDirection="rtl"
        spreadStartIndex={0}
        wideViewerEnabled={false}
      />
    );

    expect(
      screen.getByRole("button", { hidden: true, name: "Previous page" })
    ).toBeDefined();
    expect(
      screen.queryByRole("link", { hidden: true, name: "Previous episode" })
    ).toBeNull();
  });
});

/** image-server, refusing every URL whose media token has expired. */
const stubImageServer = () => {
  const fetchMock = vi.fn<typeof fetch>((input) =>
    Promise.resolve(
      new Response(null, {
        status: String(input).includes("expired") ? 403 : 200,
      })
    )
  );

  vi.stubGlobal("fetch", fetchMock);

  return fetchMock;
};

describe("EpisodeComicViewer expired page URLs", () => {
  const expiredPages = pages.map((page) => ({
    ...page,
    src: `${page.src}?t=expired`,
  }));

  const freshUrls = Object.fromEntries(
    pages.map((page) => [page.id, `${page.src}?t=fresh`])
  );

  it("reads the pages' URLs again, once, for pages whose own were refused", async () => {
    const fetchMock = stubImageServer();
    const renewPageUrls = vi.fn(() => Promise.resolve(freshUrls));

    await renderWithClientMessages(
      <EpisodeComicViewer
        pages={expiredPages}
        readingDirection="rtl"
        renewPageUrls={renewPageUrls}
        spreadStartIndex={1}
        wideViewerEnabled={false}
      />
    );

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "https://example.test/1.avif?t=fresh",
        expect.anything()
      );
    });
    expect(renewPageUrls).toHaveBeenCalledTimes(1);
  });

  it("recovers a refused page through Reload once a fresh URL can be had", async () => {
    const fetchMock = stubImageServer();

    const renewPageUrls = vi
      .fn<() => Promise<Record<string, string>>>()
      .mockResolvedValueOnce({})
      .mockResolvedValue(freshUrls);

    // Awaited inside act: the catalog read with use() can leave React work
    // queued in the synchronous act that render() opens, and the error state
    // the refused page commits afterwards is then never rendered.
    await act(async () => {
      await renderWithClientMessages(
        <EpisodeComicViewer
          pages={expiredPages}
          readingDirection="rtl"
          renewPageUrls={renewPageUrls}
          spreadStartIndex={1}
          wideViewerEnabled={false}
        />
      );
    });

    const [reload] = await screen.findAllByRole("button", { name: "Reload" });
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("?t=fresh"),
      expect.anything()
    );

    fireEvent.click(reload);

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("?t=fresh"),
        expect.anything()
      );
    });
  });
});
