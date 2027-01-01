import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import {
  VIEWER_EPISODE_PATH,
  VIEWER_PAGE_STORED_WIDTH,
  viewerPageImageId,
} from "../src/scenarios/viewer-pages";
import { storefrontPath } from "../src/urls";
import { viewerPageImage } from "../src/viewer";

const firstPageImagePath = `/images/episodes/${viewerPageImageId(1)}`;

/**
 * The widths the reader has asked image-server for the first page at, in the
 * order it asked, from the moment this is called.
 */
const recordFirstPageWidths = (page: Page): number[] => {
  const widths: number[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    const width = url.searchParams.get("w");

    if (url.pathname === firstPageImagePath && width !== null) {
      widths.push(Number(width));
    }
  });

  return widths;
};

const expectFirstPageDrawn = (page: Page): Promise<void> =>
  expect(viewerPageImage(page, 1)).toHaveAttribute(
    "data-page-status",
    "loaded"
  );

/** Pinches the page open to `scale` times its size, in steps a finger takes. */
const pinchOpen = async (page: Page, scale: number): Promise<void> => {
  const START_DISTANCE = 100;
  const STEPS = 12;
  const box = await page.locator(".pcv-viewport").boundingBox();

  if (box === null) {
    throw new Error("The viewer is not on the page.");
  }

  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;

  const fingers = (distance: number) => [
    { x, id: 0, y: y - distance / 2 },
    { x, id: 1, y: y + distance / 2 },
  ];

  const session = await page.context().newCDPSession(page);
  await session.send("Input.dispatchTouchEvent", {
    touchPoints: fingers(START_DISTANCE),
    type: "touchStart",
  });

  for (let step = 1; step <= STEPS; step += 1) {
    const reached = 1 + ((scale - 1) * step) / STEPS;
    // oxlint-disable-next-line no-await-in-loop -- The steps of one gesture follow each other.
    await session.send("Input.dispatchTouchEvent", {
      touchPoints: fingers(START_DISTANCE * reached),
      type: "touchMove",
    });
  }

  await session.send("Input.dispatchTouchEvent", {
    touchPoints: [],
    type: "touchEnd",
  });
};

test.describe("web-storefront page renditions", () => {
  test.describe("on a phone", () => {
    test.use({ viewport: { height: 844, width: 390 } });

    test("a page is fetched narrower than it is stored, and again wider once the viewer widens", async ({
      page,
    }) => {
      const widths = recordFirstPageWidths(page);

      await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
      await expectFirstPageDrawn(page);

      expect(widths.length).toBeGreaterThan(0);
      const [narrow = 0] = widths;
      expect(narrow).toBeLessThan(VIEWER_PAGE_STORED_WIDTH);

      await page.setViewportSize({ height: 1200, width: 1920 });

      await expect
        .poll(() => Math.max(...widths), {
          message: "the page is fetched again at a larger width",
        })
        .toBeGreaterThan(narrow);
      expect(Math.max(...widths)).toBeLessThanOrEqual(VIEWER_PAGE_STORED_WIDTH);
    });
  });

  test.describe("on a touch screen", () => {
    test.use({ hasTouch: true, viewport: { height: 844, width: 390 } });

    test("a page is fetched once more, wide enough for the zoom, when a pinch ends", async ({
      page,
    }) => {
      const widths = recordFirstPageWidths(page);

      await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
      await expectFirstPageDrawn(page);
      const beforeZoom = [...widths];
      expect(Math.max(...beforeZoom)).toBeLessThan(VIEWER_PAGE_STORED_WIDTH);

      // The pinch passes through the widths of a narrower rendition on its way.
      await pinchOpen(page, 3);

      await expect
        .poll(() => widths, {
          message: "the page is fetched again at its stored width alone",
        })
        .toEqual([...beforeZoom, VIEWER_PAGE_STORED_WIDTH]);
      await expectFirstPageDrawn(page);
    });
  });

  test.describe("on a wide high-density display", () => {
    test.use({
      deviceScaleFactor: 2,
      viewport: { height: 1440, width: 2560 },
    });

    test("a page is fetched at its stored width and no wider", async ({
      page,
    }) => {
      const widths = recordFirstPageWidths(page);

      await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
      await expectFirstPageDrawn(page);

      expect(Math.max(...widths)).toBe(VIEWER_PAGE_STORED_WIDTH);
    });
  });
});
