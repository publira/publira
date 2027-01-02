import { expect, test } from "@playwright/test";
import type { Browser, BrowserContextOptions, Page } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import { applyScenarioSql, deleteReadingPosition, runSql } from "../src/db";
import { uploadEpisodePages } from "../src/episode-pages";
import {
  SHUFFLED_PAGES_ADMIN,
  SHUFFLED_PAGES_EPISODES,
  SHUFFLED_PAGES_MEMBER,
  SHUFFLED_PAGES_SCENARIO,
  SHUFFLED_PAGES_TENANT_ID,
} from "../src/scenarios/shuffled-pages";
import { signInAsMember } from "../src/storefront";
import {
  adminUrl,
  storefrontUrl,
  WEB_ADMIN_SHUFFLED_PAGES_BASE_URL,
  WEB_STOREFRONT_SHUFFLED_PAGES_BASE_URL,
} from "../src/urls";
import { drawnPageImage, episodePageImage } from "../src/viewer";

/**
 * The reader of a tenant whose pages leave the server as shuffled tiles.
 *
 * The server decides by the tenant's setting alone how it answers the URL of a
 * page, so a screen opened with the setting on and then off shows the same page
 * composed of tiles and delivered whole.
 */

const PUZZLE_HEADER = "x-publira-image-puzzle";
const PAGE_IMAGE = /\/images\/episodes\//u;
const READING_POSITION = /\/reading-position$/u;

const { free, paid } = SHUFFLED_PAGES_EPISODES;

/** A spread, a spread where a page pixel is no whole number of screen pixels, and a phone. */
const SCREENS = [
  { deviceScaleFactor: 1, viewport: { height: 900, width: 1440 } },
  { deviceScaleFactor: 1.5, viewport: { height: 700, width: 1000 } },
  { deviceScaleFactor: 3, viewport: { height: 844, width: 390 } },
] as const satisfies BrowserContextOptions[];

type Screen = (typeof SCREENS)[number];

const deliverPagesShuffled = (shuffled: boolean): void => {
  runSql(
    `UPDATE tenant_episode_image_settings
     SET pages_shuffled = ${String(shuffled)}, updated_at = NOW()
     WHERE tenant_id = '${SHUFFLED_PAGES_TENANT_ID}'`
  );
};

/** The parts of a drawing on screen, in every page the rail holds. */
const countDrawn = (page: Page) =>
  page.evaluate(() => {
    const viewport = document.querySelector(".pcv-viewport");

    const count = (selector: string) =>
      viewport?.querySelectorAll(selector).length ?? 0;

    return {
      canvases: count("canvas"),
      pages: count("[data-page-status]"),
      tiles: count("image"),
    };
  });

/** A picture of the viewer on the page or the spread after the first page. */
const photographSecondPage = async (
  page: Page,
  episodeTitle: string
): Promise<Buffer> => {
  await expect(drawnPageImage(page)).toBeVisible();
  await page.locator(".pcv-viewport").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(episodePageImage(page, episodeTitle, 2)).toBeInViewport({
    ratio: 0.9,
  });
  await expect(
    page.locator('[data-page-status]:not([data-page-status="loaded"])')
  ).toHaveCount(0);
  await expect(page.locator(".pcv-viewport-track")).not.toHaveAttribute(
    "data-transition-state",
    "active"
  );

  const box = await page.locator(".pcv-viewport").boundingBox();

  if (box === null) {
    throw new Error("The viewer is not on the page.");
  }

  return await page.screenshot({ clip: box });
};

/**
 * The most two pictures differ by anywhere, of 255, once each is scaled down to
 * a few dozen cells across. That leaves out what the two ways of drawing do to
 * the outline of a stroke, and keeps a tile in the wrong place.
 */
const greatestDifference = (
  page: Page,
  composed: Buffer,
  whole: Buffer
): Promise<number> =>
  page.evaluate(
    async (pictures) => {
      const CELLS = 48;

      const [first, second] = await Promise.all(
        pictures.map(async (base64) => {
          const image = new Image();
          image.src = `data:image/png;base64,${base64}`;
          await image.decode();

          const height = Math.round(
            (CELLS * image.naturalHeight) / image.naturalWidth
          );

          const bitmap = await createImageBitmap(image, {
            resizeHeight: height,
            resizeQuality: "high",
            resizeWidth: CELLS,
          });

          const context = new OffscreenCanvas(CELLS, height).getContext("2d");
          context?.drawImage(bitmap, 0, 0);

          return context?.getImageData(0, 0, CELLS, height).data ?? [];
        })
      );

      return Math.max(
        ...Array.from(first, (value, index) => Math.abs(value - second[index]))
      );
    },
    [composed.toString("base64"), whole.toString("base64")]
  );

/**
 * Opens the same screen with the tenant's pages shuffled and then whole, and
 * holds the two pictures to each other.
 */
const expectComposedAsDeliveredWhole = async ({
  browser,
  episodeTitle,
  screen,
  storageState,
  url,
}: {
  browser: Browser;
  episodeTitle: string;
  screen: Screen;
  storageState?: BrowserContextOptions["storageState"];
  url: string;
}): Promise<void> => {
  const photograph = async (shuffled: boolean) => {
    deliverPagesShuffled(shuffled);
    // A context of its own, since the browser keeps a page it has been sent.
    const context = await browser.newContext({ storageState, ...screen });
    // A position the first screen saved would open the second one on it.
    await context.route(READING_POSITION, (route) =>
      route.fulfill({ status: 204 })
    );
    const page = await context.newPage();
    await page.goto(url);
    const picture = await photographSecondPage(page, episodeTitle);

    return { drawn: await countDrawn(page), context, page, picture };
  };

  const composed = await photograph(true);
  const whole = await photograph(false);

  expect(composed.drawn.canvases, "an atlas is never drawn on a canvas").toBe(
    0
  );
  expect(composed.drawn.tiles).toBeGreaterThan(composed.drawn.pages);
  expect(whole.drawn).toMatchObject({
    canvases: whole.drawn.pages,
    tiles: 0,
  });
  expect(
    await greatestDifference(whole.page, composed.picture, whole.picture),
    "the composed page is the page delivered whole"
  ).toBeLessThan(12);

  await composed.context.close();
  await whole.context.close();
};

test.describe("web-storefront shuffled pages", () => {
  test.beforeAll(() => {
    applyScenarioSql(SHUFFLED_PAGES_SCENARIO);
    uploadEpisodePages(free.publicId);
    uploadEpisodePages(paid.publicId);
  });

  test.beforeEach(() => {
    deliverPagesShuffled(true);
  });

  test.afterAll(() => {
    deliverPagesShuffled(true);
  });

  for (const screen of SCREENS) {
    const { height, width } = screen.viewport;

    test(`composes a free episode's pages for a signed-out reader at ${width}x${height}, ${screen.deviceScaleFactor}x`, async ({
      browser,
    }) => {
      await expectComposedAsDeliveredWhole({
        browser,
        screen,
        episodeTitle: free.title,
        url: storefrontUrl(free.path, WEB_STOREFRONT_SHUFFLED_PAGES_BASE_URL),
      });
    });
  }

  test("composes a priced episode's pages for the reader who bought it", async ({
    browser,
    page,
  }) => {
    // Before signing in, which opens the episode and saves the page it opens on.
    deleteReadingPosition(SHUFFLED_PAGES_MEMBER.publicId, paid.publicId);
    await signInAsMember(
      page,
      SHUFFLED_PAGES_MEMBER,
      paid.path,
      WEB_STOREFRONT_SHUFFLED_PAGES_BASE_URL
    );

    await expectComposedAsDeliveredWhole({
      browser,
      episodeTitle: paid.title,
      screen: SCREENS[0],
      storageState: await page.context().storageState(),
      url: storefrontUrl(paid.path, WEB_STOREFRONT_SHUFFLED_PAGES_BASE_URL),
    });
  });

  test("composes the pages of the console's preview", async ({
    browser,
    page,
  }) => {
    await signInAsAdmin(
      page,
      SHUFFLED_PAGES_ADMIN,
      paid.path,
      WEB_ADMIN_SHUFFLED_PAGES_BASE_URL
    );

    await expectComposedAsDeliveredWhole({
      browser,
      episodeTitle: paid.title,
      screen: SCREENS[0],
      storageState: await page.context().storageState(),
      url: adminUrl(paid.path, WEB_ADMIN_SHUFFLED_PAGES_BASE_URL),
    });
  });

  test("composes the pages of the console's list as they are delivered whole", async ({
    browser,
    page,
  }) => {
    await signInAsAdmin(
      page,
      SHUFFLED_PAGES_ADMIN,
      free.path,
      WEB_ADMIN_SHUFFLED_PAGES_BASE_URL
    );

    const storageState = await page.context().storageState();

    const photographList = async (shuffled: boolean) => {
      deliverPagesShuffled(shuffled);

      const context = await browser.newContext({
        storageState,
        ...SCREENS[0],
      });

      const screen = await context.newPage();
      await screen.goto(adminUrl(free.path, WEB_ADMIN_SHUFFLED_PAGES_BASE_URL));

      const list = screen.getByRole("list", {
        exact: true,
        name: "Registered page images",
      });

      await list.scrollIntoViewIfNeeded();
      await expect(list.getByRole("img")).toHaveCount(3);
      await expect(list.locator("[aria-busy]")).toHaveCount(0);
      await expect
        .poll(() =>
          list
            .locator("img")
            .evaluateAll((images) =>
              images.every(
                (image) =>
                  image instanceof HTMLImageElement &&
                  image.complete &&
                  image.naturalWidth > 0
              )
            )
        )
        .toBe(true);

      return {
        context,
        page: screen,
        picture: await list.screenshot(),
        plainImages: await list.locator("img").count(),
      };
    };

    const composed = await photographList(true);
    const whole = await photographList(false);

    expect(composed.plainImages, "no `img` shows an atlas as it is").toBe(0);
    expect(whole.plainImages).toBe(3);
    expect(
      await greatestDifference(whole.page, composed.picture, whole.picture),
      "the composed list is the list delivered whole"
    ).toBeLessThan(12);

    await composed.context.close();
    await whole.context.close();
  });

  test("holds nothing of a page but its atlas", async ({ page }) => {
    const puzzles = new Set<string | undefined>();
    page.on("response", (response) => {
      if (PAGE_IMAGE.test(response.url())) {
        puzzles.add(response.headers()[PUZZLE_HEADER]);
      }
    });

    await page.goto(
      storefrontUrl(free.path, WEB_STOREFRONT_SHUFFLED_PAGES_BASE_URL)
    );
    await expect(drawnPageImage(page)).toBeVisible();

    const firstPage = episodePageImage(page, free.title, 1);
    await expect(firstPage).toHaveRole("img");
    await expect(firstPage.locator("canvas, img")).toHaveCount(0);

    const sizes = await firstPage.locator("image").evaluateAll((tiles) =>
      Promise.all(
        [...new Set(tiles.map((tile) => tile.getAttribute("href")))].map(
          async (href) => {
            const image = new Image();
            image.src = href ?? "";
            await image.decode();

            return { height: image.naturalHeight, width: image.naturalWidth };
          }
        )
      )
    );

    const drawn = await firstPage
      .locator("image")
      .first()
      .evaluate((tile) => ({
        atlas: {
          height: Number(tile.getAttribute("height")),
          width: Number(tile.getAttribute("width")),
        },
        // The outermost drawing is laid out in the pixels of the page.
        page: tile
          .closest('[role="img"]')
          ?.querySelector("svg")
          ?.getAttribute("viewBox"),
      }));

    expect(sizes).toEqual([drawn.atlas]);
    expect(drawn.page).not.toBe(
      `0 0 ${drawn.atlas.width} ${drawn.atlas.height}`
    );

    expect(puzzles.size).toBeGreaterThan(0);

    for (const puzzle of puzzles) {
      expect(puzzle, "the layout is encrypted").toMatch(/^[\w-]+$/u);
    }
  });

  for (const { deviceScaleFactor, ink, name, viewport } of SCREENS.flatMap(
    (screen) => [
      { ...screen, ink: "rgb(255 255 255)", name: "opaque" },
      { ...screen, ink: "rgb(255 255 255 / 50%)", name: "translucent" },
    ]
  )) {
    test(`leaves no seam between the tiles of ${name} pages at ${viewport.width}x${viewport.height}, ${deviceScaleFactor}x`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ deviceScaleFactor, viewport });
      const page = await context.newPage();

      // An atlas of one colour, on the dark mat of the viewer: a pixel of the
      // page that is darker than the rest is the mat showing through, and one
      // that is brighter is a translucent tile drawn over another.
      await page.goto(WEB_STOREFRONT_SHUFFLED_PAGES_BASE_URL);

      const flat = await page.evaluate((color) => {
        const canvas = document.createElement("canvas");
        canvas.width = 1152;
        canvas.height = 1728;
        const context2d = canvas.getContext("2d");

        if (context2d) {
          context2d.fillStyle = color;
          context2d.fillRect(0, 0, canvas.width, canvas.height);
        }

        return canvas.toDataURL("image/png").split(",")[1];
      }, ink);

      await page.route(PAGE_IMAGE, (route) =>
        route.fulfill({
          body: Buffer.from(flat, "base64"),
          contentType: "image/png",
          headers: {
            [PUZZLE_HEADER]: `v1;w=1050;h=1500;tile=176;bleed=8;columns=6;slots=${Array.from(
              { length: 54 },
              (_, tile) => 53 - tile
            ).join(",")}`,
          },
        })
      );
      await page.goto(
        storefrontUrl(free.path, WEB_STOREFRONT_SHUFFLED_PAGES_BASE_URL)
      );
      await expect(drawnPageImage(page)).toBeVisible();

      const box = await episodePageImage(page, free.title, 1).boundingBox();

      if (box === null) {
        throw new Error("The page is not on screen.");
      }

      const picture = await page.screenshot({
        clip: {
          height: Math.floor(box.height) - 4,
          width: Math.floor(box.width) - 4,
          x: Math.ceil(box.x) + 2,
          y: Math.ceil(box.y) + 2,
        },
      });

      const colours = await page.evaluate(async (base64) => {
        const image = new Image();
        image.src = `data:image/png;base64,${base64}`;
        await image.decode();

        const context2d = new OffscreenCanvas(
          image.naturalWidth,
          image.naturalHeight
        ).getContext("2d");

        context2d?.drawImage(image, 0, 0);

        const { data } = context2d?.getImageData(
          0,
          0,
          image.naturalWidth,
          image.naturalHeight
        ) ?? { data: new Uint8ClampedArray() };

        return [...new Set(new Uint32Array(data.buffer))];
      }, picture.toString("base64"));

      expect(colours).toHaveLength(1);
      expect(colours[0] === 0xff_ff_ff_ff).toBe(name === "opaque");
      await context.close();
    });
  }

  test("offers another attempt at a page whose layout it cannot read", async ({
    page,
  }) => {
    await page.route(
      (url) =>
        PAGE_IMAGE.test(url.pathname) && url.pathname.endsWith("000000000101"),
      async (route) => {
        const response = await route.fetch();

        await route.fulfill({
          headers: {
            ...response.headers(),
            [PUZZLE_HEADER]: (response.headers()[PUZZLE_HEADER] ?? "")
              .split("")
              .toReversed()
              .join(""),
          },
          response,
        });
      },
      { times: 1 }
    );

    await page.goto(
      storefrontUrl(free.path, WEB_STOREFRONT_SHUFFLED_PAGES_BASE_URL)
    );

    const firstPage = episodePageImage(page, free.title, 1);
    await expect(firstPage).toHaveAttribute("data-page-status", "error");
    await expect(firstPage.locator("image, canvas, img")).toHaveCount(0);

    await page.getByRole("button", { name: "Reload" }).click();

    await expect(firstPage).toHaveAttribute("data-page-status", "loaded");
  });
});
