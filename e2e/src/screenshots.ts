import { existsSync, readFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";

import type { Locator, Page, PageScreenshotOptions } from "@playwright/test";
import { expect, test } from "@playwright/test";

/**
 * The widths every screen is recorded at.
 *
 * A phone, because that is how most of a tenant's readers arrive; a tablet
 * held upright, which is where the layouts change between the two others; and
 * a desktop, because that is where the two consoles are used. The heights only
 * decide how much of a page is on screen at once; the shots are full-page, so
 * they do not appear in the baseline.
 */
export const SCREENSHOT_VIEWPORTS = [
  { height: 844, label: "390", width: 390 },
  { height: 1194, label: "834", width: 834 },
  { height: 900, label: "1280", width: 1280 },
] as const;

export type ScreenshotViewport = (typeof SCREENSHOT_VIEWPORTS)[number];

/**
 * Every loading placeholder on a screen, whichever component drew it.
 *
 * `Skeleton`, `SkeletonLine`, and the few placeholders written inline all word
 * the utility as `motion-safe:animate-pulse`, and the match is on the substring
 * rather than the whole class. That one utility is the whole vocabulary this
 * repository has for "the copy or the data here has not arrived yet" — nothing
 * in `apps/` or `packages/` pulses as decoration — which is what lets one
 * selector stand for a placeholder a screen has not named.
 */
const LOADING_PLACEHOLDER = '[class*="animate-pulse"]';

/**
 * Every image on a screen, fetched and decoded, wherever on the page it sits.
 *
 * The storefront defers the artwork a reader has not scrolled to with
 * `loading="lazy"`, and Chromium requests such an image only once it comes
 * within a distance of the viewport that is Chromium's own and moves with its
 * estimate of the connection. A full-page shot photographs below the viewport
 * without scrolling, and an image that was never requested leaves the network
 * as quiet and the placeholders as absent as one that has arrived, so a cover
 * low on a page records as an empty frame on one run and as artwork on the
 * next. Switching each image to `eager` is the spec's own way of releasing
 * a deferred load, which makes "every image" mean every image rather than every
 * image near the top; the pages themselves keep deferring for a reader.
 *
 * An image that ends up with nothing to draw fails here rather than being
 * recorded, because a baseline of a broken image is a baseline of the bug.
 */
const expectEveryImageLoaded = async (page: Page): Promise<void> => {
  await page.evaluate(() => {
    for (const image of document.images) {
      image.loading = "eager";
    }
  });

  await expect
    .poll(
      () =>
        page.evaluate(() =>
          [...document.images].flatMap((image) =>
            image.complete ? [] : [image.currentSrc || image.src]
          )
        ),
      { message: "an image on the page is still loading" }
    )
    .toEqual([]);

  // `decoding="async"` lets a loaded image paint a frame later than its load,
  // and a rejected `decode()` is an image with nothing to draw.
  const broken = await page.evaluate(async () => {
    const outcomes = await Promise.all(
      [...document.images].map(async (image) => {
        try {
          await image.decode();

          return null;
        } catch {
          return image.currentSrc || image.src;
        }
      })
    );

    return outcomes.filter((source) => source !== null);
  });

  expect(broken, "an image on the page has nothing to draw").toEqual([]);
};

/**
 * The width a screen actually laid its content out at, against the width it
 * was given.
 *
 * A full-page shot is taken at the document's own scroll width, so a screen
 * whose content is laid out wider than that photographs as a screen with its
 * right-hand side missing rather than as an obviously broken one — which is
 * how a `white-space: nowrap` deep inside one component, propagated upward as
 * the min-content width of the console's page grid, reached a committed
 * baseline unnoticed. `<main>` is where that shows: it is the column the page
 * body fills in all three apps, and its scroll width is the width its content
 * demanded. The document's own scroll width covers the other ending, where
 * nothing clips and the window scrolls sideways instead.
 *
 * A box that scrolls sideways on purpose does not register here: `Table` wraps
 * itself in an `overflow-auto` container precisely so that a wide table
 * scrolls inside the page rather than widening it.
 */
const expectNoHorizontalOverflow = async (page: Page): Promise<void> => {
  const measured = await page.evaluate(() => {
    const main = document.querySelector("main");

    if (!main) {
      throw new Error("the page has no <main> to measure");
    }

    return {
      column: main.clientWidth,
      content: main.scrollWidth,
      page: document.documentElement.scrollWidth,
      viewport: document.documentElement.clientWidth,
    };
  });

  expect(
    measured.content,
    "the page content is laid out wider than the column it sits in"
  ).toBeLessThanOrEqual(measured.column + 1);
  expect(
    measured.page,
    "the document scrolls sideways at this width"
  ).toBeLessThanOrEqual(measured.viewport + 1);
};

/**
 * How long a wait for a quiet network goes before it collects the garbage, and
 * then between two collections. Of the waits a run of the documentation shots
 * makes, 95% end within 1.2 seconds, so a collection is spent only on a wait
 * that has already run long.
 */
const GARBAGE_COLLECTION_GRACE_MS = 3000;

/**
 * Wait until nothing the page asked for is in flight.
 *
 * The router of a Next.js app prefetches the links a screen shows, and drops
 * some of those responses without reading their bodies. Chromium keeps a
 * request whose body nobody reads open until the garbage collector frees its
 * `Response`, and only then reports it cancelled, so Playwright counts it in
 * flight until that collection. V8 schedules the collection itself, and on the
 * console screens it came about 30 seconds after the page first navigated, in
 * about one test in sixteen. Collecting the garbage once the wait
 * has run long releases such a request at once, and leaves alone a request
 * that is still being answered, which the page still holds.
 */
const waitForNetworkToGoQuiet = async (page: Page): Promise<void> => {
  // oxlint-disable-next-line sonarjs/no-networkidle-wait
  const quiet = page.waitForLoadState("networkidle").then(() => true);

  const quietWithinGrace = (): Promise<boolean> =>
    Promise.race([quiet, setTimeout(GARBAGE_COLLECTION_GRACE_MS, false)]);

  if (await quietWithinGrace()) {
    return;
  }

  const session = await page.context().newCDPSession(page);

  try {
    do {
      // oxlint-disable-next-line no-await-in-loop -- one collection a round, between two waits
      await session.send("HeapProfiler.collectGarbage");
      // oxlint-disable-next-line no-await-in-loop -- a round starts after the collection before it
    } while (!(await quietWithinGrace()));
  } finally {
    await session.detach();
  }
};

/**
 * Wait until a screen is finished, which is not when it stops changing.
 *
 * `toHaveScreenshot` waits for the page to stop changing, not for it to be
 * finished, and it freezes CSS animations for the shot — so a skeleton that is
 * still standing where a string belongs stops pulsing, holds perfectly still,
 * and photographs as readily as the copy that replaces it. Every string on
 * these screens sits behind a `Suspense` boundary of its own, which makes the
 * outcome a race: the same screen records with the label or with the skeleton
 * depending on which side of the boundary the render happened to be on. So the
 * placeholders are waited out first, and only then is the screen recorded. A
 * test still asserts the screen is the one it means before calling this.
 *
 * The quiet network is what makes that wait mean anything. A string a Client
 * Component resolves is drawn twice: the server render puts it straight into
 * the HTML, and then hydration asks the browser for the catalog chunk, suspends
 * on it, and takes the copy back out again until the chunk arrives. Counting
 * placeholders in the first of those two moments finds none, and the shot then
 * lands in the second. Once nothing is in flight there is no chunk left to
 * suspend on, so a screen with no placeholder is a screen that is finished.
 *
 * Except for its images: a deferred one is neither in flight nor a
 * placeholder, so every image is loaded explicitly before the shot, as
 * {@link expectEveryImageLoaded} explains.
 */
export const waitForScreenToSettle = async (page: Page): Promise<void> => {
  // The quiet network is the readiness condition, as explained above: no
  // locator can tell the hydration that is still to come from one that is done.
  await waitForNetworkToGoQuiet(page);
  await expect(page.locator(LOADING_PLACEHOLDER)).toHaveCount(0);
  await expectEveryImageLoaded(page);
};

/**
 * Every icon the apps draw: `@publira/icons` renders lucide-react's components,
 * each an `<svg>` with the `lucide` class, and nothing else in `apps/` or
 * `packages/` may draw an `<svg>` of its own.
 */
const ICON = "svg.lucide";

/** A rectangle in CSS pixels, from the top left of what a shot takes. */
interface Box {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

/** One capture of a shot, with the boxes its icons had when it was taken. */
interface Capture {
  icons: readonly Box[];
  image: Buffer;
  /** Image pixels to a CSS pixel. */
  scale: number;
}

/** What a shot of a page hands `toHaveScreenshot`. */
type PageShotOptions = Pick<
  PageScreenshotOptions,
  "clip" | "fullPage" | "mask" | "maskColor" | "scale"
>;

/**
 * Image pixels added on every side of an icon's box. The shot's origin is
 * rounded to a whole pixel and the box's edges are not, so the box can land a
 * pixel off from where the icon was drawn.
 */
const ICON_SLACK = 1;

/**
 * The pauses before each capture, in milliseconds: the schedule
 * `toHaveScreenshot` follows, cut off after about five seconds.
 */
const CAPTURE_PAUSES = [0, 100, 250, 500, 1000, 1000, 1000, 1000] as const;

/**
 * The capture `capture` returns twice in a row. A screen still changing once
 * {@link CAPTURE_PAUSES} have run out fails, as `toHaveScreenshot` fails it,
 * rather than being compared by whichever frame came last, which could be the
 * one frame that matches the baseline.
 */
const settledCapture = async (
  capture: () => Promise<Capture>
): Promise<Capture> => {
  let previous: Capture | undefined;

  for (const pause of CAPTURE_PAUSES) {
    // oxlint-disable-next-line no-await-in-loop -- each capture is compared with the one before
    await setTimeout(pause);
    // oxlint-disable-next-line no-await-in-loop -- each capture is compared with the one before
    const current = await capture();

    if (previous?.image.equals(current.image)) {
      return current;
    }

    previous = current;
  }

  throw new Error("Failed to take two consecutive stable screenshots.");
};

/**
 * `capture`'s image with the box of each of its icons drawn as the baseline
 * `expected`, a PNG in base64, draws it, so that a comparison finds nothing
 * there to differ.
 *
 * Both images are decoded by the browser the shot was taken in, as they are
 * stored, with no colour space applied to either, and the result is encoded
 * as a PNG again, which keeps every pixel. An image of another size than the
 * baseline is returned as it is, for the comparison to report.
 */
const withBaselineIcons = async (
  page: Page,
  expected: string,
  capture: Capture
): Promise<Buffer> => {
  const image = await page.evaluate(
    async ({ actual, icons, stored }) => {
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- `page.evaluate` sends the browser this function alone, so a helper it calls is declared inside it
      const decode = async (
        base64: string
      ): Promise<OffscreenCanvasRenderingContext2D> => {
        const bytes = Uint8Array.from(
          atob(base64),
          (character) => character.codePointAt(0) ?? 0
        );

        const bitmap = await createImageBitmap(
          new Blob([bytes], { type: "image/png" }),
          { colorSpaceConversion: "none", premultiplyAlpha: "none" }
        );

        const context = new OffscreenCanvas(
          bitmap.width,
          bitmap.height
        ).getContext("2d", { willReadFrequently: true });

        if (!context) {
          throw new Error("The shot could not be drawn to compare it.");
        }

        context.drawImage(bitmap, 0, 0);
        bitmap.close();

        return context;
      };

      const [baseline, shot] = await Promise.all([
        decode(stored),
        decode(actual),
      ]);

      const { height, width } = shot.canvas;

      if (
        baseline.canvas.width !== width ||
        baseline.canvas.height !== height
      ) {
        return actual;
      }

      for (const icon of icons) {
        const left = Math.max(0, icon.left);
        const top = Math.max(0, icon.top);
        const right = Math.min(width, icon.right);
        const bottom = Math.min(height, icon.bottom);

        // An icon outside the shot, such as one in the sidebar beside a
        // region of a form, covers nothing in it.
        if (left < right && top < bottom) {
          shot.putImageData(
            baseline.getImageData(left, top, right - left, bottom - top),
            left,
            top
          );
        }
      }

      const encoded = await shot.canvas.convertToBlob({ type: "image/png" });

      const bytes = new Uint8Array(await encoded.arrayBuffer());
      let binary = "";

      // In pieces, since one call takes as many arguments as the engine allows.
      for (let offset = 0; offset < bytes.length; offset += 0x80_00) {
        binary += String.fromCodePoint(
          ...bytes.subarray(offset, offset + 0x80_00)
        );
      }

      return btoa(binary);
    },
    {
      actual: capture.image.toString("base64"),
      icons: capture.icons.map((icon) => ({
        bottom: Math.ceil(icon.bottom * capture.scale) + ICON_SLACK,
        left: Math.floor(icon.left * capture.scale) - ICON_SLACK,
        right: Math.ceil(icon.right * capture.scale) + ICON_SLACK,
        top: Math.floor(icon.top * capture.scale) - ICON_SLACK,
      })),
      stored: expected,
    }
  );

  return Buffer.from(image, "base64");
};

/**
 * Where `toHaveScreenshot` keeps the baseline `name`, which is where
 * `toMatchSnapshot` has to find it as well.
 *
 * Playwright documents `snapshotPath(...name[, options])`, and its type
 * declarations accept the options only after a name of one segment, so the
 * call is typed as the documentation states it: the documentation's images
 * are named in segments, by the directories of the page that shows them.
 */
const baselinePath = (name: string | readonly string[]): string => {
  const info = test.info();

  // SAFETY: `snapshotPath(...name[, options])` is the signature Playwright
  // documents, and its implementation reads the options from the last
  // argument whatever number of segments comes before it.
  const snapshotPath = info.snapshotPath as (
    ...args: [...string[], { kind: "screenshot" | "snapshot" }]
  ) => string;

  const segments = [name].flat();

  const screenshot = snapshotPath.call(info, ...segments, {
    kind: "screenshot",
  });

  const snapshot = snapshotPath.call(info, ...segments, { kind: "snapshot" });

  if (snapshot !== screenshot) {
    throw new Error(
      `toMatchSnapshot looks for ${screenshot} at ${snapshot}: give screenshots no path template of their own.`
    );
  }

  return screenshot;
};

/**
 * Compare a shot with its baseline, leaving the boxes of its icons out, or
 * write the baseline with `toHaveScreenshot` as before.
 *
 * Every icon comes from lucide-react, and a release of it that redraws a
 * glyph would otherwise fail every shot showing that glyph until someone took
 * the baselines again. The boxes are measured on the screen being
 * photographed, so an icon that moves or disappears still fails the shot: the
 * pixels where it was drawn in the baseline are outside the box it has now.
 * A tolerance could not do the same, since a changed word of copy covers as
 * many pixels as a redrawn icon, and `mask` could not either, since it paints
 * itself into the image `--update-snapshots` writes.
 *
 * The shot is captured the way `toHaveScreenshot` captures it — animations
 * stopped, the caret hidden, taken again until two captures agree — and
 * compared by `toMatchSnapshot`, which compares images with the comparator and
 * the tolerance `toHaveScreenshot` uses, and attaches the expected, actual,
 * and diff images to the report when they differ; the actual image shows the
 * baseline's icons, since those are what it was compared with. A baseline is
 * always written by `writeWhole`, the `toHaveScreenshot` call the shot made
 * before, so the image written is the whole screen with its icons.
 */
const expectToMatchApartFromIcons = async (
  page: Page,
  name: string | readonly string[],
  capture: () => Promise<Capture>,
  writeWhole: () => Promise<void>
): Promise<void> => {
  const baseline = baselinePath(name);
  const { updateSnapshots } = test.info().config;

  if (
    updateSnapshots === "all" ||
    updateSnapshots === "changed" ||
    !existsSync(baseline)
  ) {
    await writeWhole();

    return;
  }

  const shot = await withBaselineIcons(
    page,
    readFileSync(baseline).toString("base64"),
    await settledCapture(capture)
  );

  expect(shot).toMatchSnapshot(name);
};

/**
 * The box of every icon on `page`, in CSS pixels from the top left of the
 * document for a full-page shot and of the viewport otherwise, less `origin`.
 * An icon that is not painted, by `visibility`, an `opacity` of 0 on it or
 * on an ancestor, or a box of no size, is left out: the baseline's drawing
 * would otherwise be put back where the screen now draws nothing.
 */
const iconBoxesOnPage = async (
  page: Page,
  fullPage: boolean,
  origin: { x: number; y: number }
): Promise<Box[]> => {
  const boxes = await page.evaluate(
    ({ selector, scrolled }) =>
      [...document.querySelectorAll(selector)].flatMap((icon) => {
        const box = icon.getBoundingClientRect();
        const x = scrolled ? window.scrollX : 0;
        const y = scrolled ? window.scrollY : 0;

        return box.width > 0 &&
          box.height > 0 &&
          icon.checkVisibility({
            opacityProperty: true,
            visibilityProperty: true,
          })
          ? [
              {
                bottom: box.bottom + y,
                left: box.left + x,
                right: box.right + x,
                top: box.top + y,
              },
            ]
          : [];
      }),
    { scrolled: fullPage, selector: ICON }
  );

  return boxes.map((box) => ({
    bottom: box.bottom - origin.y,
    left: box.left - origin.x,
    right: box.right - origin.x,
    top: box.top - origin.y,
  }));
};

/** Where `element`'s box starts, in CSS pixels from the viewport's top left. */
const originOf = (element: Locator): Promise<{ x: number; y: number }> =>
  element.evaluate((node) => {
    const box = node.getBoundingClientRect();

    return { x: box.left, y: box.top };
  });

/**
 * Compare a shot of `page` with the baseline `name`, apart from its icons, as
 * {@link expectToMatchApartFromIcons} explains; `options` are the ones
 * `toHaveScreenshot` takes the shot with.
 */
export const expectPageToMatchApartFromIcons = async (
  page: Page,
  name: string | readonly string[],
  options: PageShotOptions
): Promise<void> => {
  const scale = options.scale ?? "css";

  await expectToMatchApartFromIcons(
    page,
    name,
    async () => {
      const shot = await page.screenshot({
        ...options,
        animations: "disabled",
        caret: "hide",
        scale,
      });

      return {
        icons: await iconBoxesOnPage(
          page,
          options.fullPage === true,
          options.clip ?? { x: 0, y: 0 }
        ),
        image: shot,
        scale:
          scale === "device"
            ? await page.evaluate(() => window.devicePixelRatio)
            : 1,
      };
    },
    async () => {
      await expect(page).toHaveScreenshot(name, options);
    }
  );
};

/**
 * Record one screen, or compare it with what was recorded before.
 *
 * Full-page rather than the viewport alone: a section below the fold is as
 * much of the design as the header, and a redesign that moved one would
 * otherwise pass unseen. What the shot waits for first is
 * {@link waitForScreenToSettle}'s, and its icons are left out of the
 * comparison, as {@link expectToMatchApartFromIcons} explains.
 */
export const expectScreenshot = async (
  page: Page,
  viewport: ScreenshotViewport,
  name: string
): Promise<void> => {
  await waitForScreenToSettle(page);
  await expectNoHorizontalOverflow(page);

  await expectPageToMatchApartFromIcons(page, `${name}-${viewport.label}.png`, {
    fullPage: true,
  });
};

/**
 * Record one element of a screen, or compare it with what was recorded before.
 *
 * A panel that floats over the page is not part of the document a full-page
 * shot walks, so what changed inside one is photographed as the panel itself.
 * The waits are the ones {@link waitForScreenToSettle} explains; the overflow
 * measurement is not among them, because it is about the page column rather
 * than about a panel of a fixed width. Its icons are left out of the
 * comparison, as {@link expectToMatchApartFromIcons} explains.
 */
export const expectElementScreenshot = async (
  page: Page,
  viewport: ScreenshotViewport,
  element: Locator,
  name: string
): Promise<void> => {
  await waitForScreenToSettle(page);

  const fileName = `${name}-${viewport.label}.png`;

  await expectToMatchApartFromIcons(
    page,
    fileName,
    async () => {
      const shot = await element.screenshot({
        animations: "disabled",
        caret: "hide",
        scale: "css",
      });

      // Measured after the capture, in the scroll it left the page at: taking
      // an element scrolls it into view first.
      return {
        icons: await iconBoxesOnPage(page, false, await originOf(element)),
        image: shot,
        scale: 1,
      };
    },
    async () => {
      await expect(element).toHaveScreenshot(fileName);
    }
  );
};
