// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PageThumbnail } from "./page-thumbnail";
import { stubPageImages } from "./stub-page-images";
import type { ViewerPageImage } from "./viewer-pages";

const PUZZLE = "v1;w=32;h=16;tile=16;bleed=8;columns=2;slots=1,0";

/** The size of the atlas that `PUZZLE` describes. */
const ATLAS = { height: 32, width: 64 };

const imageWithToken = (token: string): ViewerPageImage => ({
  contentType: "image/webp",
  height: 16,
  id: "page-1",
  imageUrl: `/images/episodes/1?puzzle=1&t=${token}`,
  width: 32,
});

const fetchPage = vi.fn<typeof fetch>();
let scrollNear: () => void;

/** Tells whoever observes an element that it is near the screen when the test says so. */
class IntersectionObserverStub implements IntersectionObserver {
  disconnect = vi.fn<() => void>();
  observe = vi.fn<() => void>();
  root = null;
  rootMargin = "";
  scrollMargin = "";
  takeRecords = vi.fn<() => IntersectionObserverEntry[]>(() => []);
  thresholds = [];
  unobserve = vi.fn<() => void>();

  constructor(notify: IntersectionObserverCallback) {
    scrollNear = () => {
      const target = document.body;
      const rect = target.getBoundingClientRect();

      notify(
        [
          {
            boundingClientRect: rect,
            intersectionRatio: 1,
            intersectionRect: rect,
            isIntersecting: true,
            rootBounds: null,
            time: 0,
            target,
          },
        ],
        this
      );
    };
  }
}

beforeEach(() => {
  stubPageImages(ATLAS);
  vi.stubGlobal("fetch", fetchPage);
  vi.stubGlobal("IntersectionObserver", IntersectionObserverStub);
});

afterEach(() => {
  cleanup();
  fetchPage.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const answerAtlas = () =>
  Promise.resolve(
    new Response("atlas", { headers: { "X-Publira-Image-Puzzle": PUZZLE } })
  );

const tilesOf = (thumbnail: HTMLElement) =>
  [...thumbnail.querySelectorAll("image")].map((tile) =>
    tile.getAttribute("href")
  );

describe("PageThumbnail", () => {
  it("composes a page delivered as an atlas once it is near the screen", async () => {
    fetchPage.mockImplementation(answerAtlas);
    render(<PageThumbnail aria-label="Page 1" image={imageWithToken("a")} />);

    const thumbnail = screen.getByRole("img", { name: "Page 1" });
    expect(fetchPage).not.toHaveBeenCalled();
    expect(thumbnail.getAttribute("aria-busy")).toBe("true");

    act(scrollNear);

    await vi.waitFor(() => {
      expect(tilesOf(thumbnail)).toEqual(["blob:1", "blob:1"]);
    });
    expect(thumbnail.getAttribute("aria-busy")).toBeNull();

    const [[url]] = fetchPage.mock.calls;
    expect(
      new URL(String(url), "http://localhost").searchParams.get("aes")
    ).toBe("1");
  });

  it("keeps the page it shows when its URL comes with a new media token", async () => {
    fetchPage.mockImplementation(answerAtlas);

    const { rerender } = render(
      <PageThumbnail aria-label="Page 1" image={imageWithToken("a")} />
    );

    const thumbnail = screen.getByRole("img", { name: "Page 1" });
    act(scrollNear);
    await vi.waitFor(() => {
      expect(tilesOf(thumbnail)).toHaveLength(2);
    });

    rerender(<PageThumbnail aria-label="Page 2" image={imageWithToken("b")} />);
    act(scrollNear);

    expect(tilesOf(thumbnail)).toEqual(["blob:1", "blob:1"]);
    expect(fetchPage).toHaveBeenCalledOnce();
  });

  it("shows the name of a page that cannot be loaded", async () => {
    fetchPage.mockResolvedValue(new Response(null, { status: 503 }));
    render(<PageThumbnail aria-label="Page 1" image={imageWithToken("a")} />);
    act(scrollNear);

    expect(await screen.findByText("Page 1")).toBeDefined();
  });
});
