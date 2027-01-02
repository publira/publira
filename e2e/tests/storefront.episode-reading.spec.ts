import type { Locator, Page, Response } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  applyScenarioSql,
  deleteReadingPosition,
  querySql,
  quoteSqlLiteral,
  runSql,
} from "../src/db";
import {
  revalidateStorefrontTags,
  tenantSeriesDetailTag,
  tenantSeriesTag,
} from "../src/revalidate";
import { SEED_TENANT_ID } from "../src/scenarios/auth";
import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import {
  FINISHED_FREE_EPISODE,
  LATER_FREE_EPISODE,
  NEXT_FREE_EPISODE_SCENARIO,
  NEXT_FREE_EPISODE_SERIES,
  PAID_NEXT_EPISODE,
} from "../src/scenarios/next-free-episode";
import { SEED_MEMBER } from "../src/scenarios/seed-users";
import {
  FREE_LAST_EPISODE_PATH,
  FREE_LAST_EPISODE_SERIES_TITLE,
  FREE_LAST_EPISODE_TITLE,
  LAST_EPISODE_PATH,
  LAST_EPISODE_PRICE_LABEL,
  NEXT_EPISODE_PATH,
  NEXT_EPISODE_TITLE,
  PENULTIMATE_EPISODE_PATH,
  VIEWER_EPISODE_ID,
  VIEWER_EPISODE_PATH,
  VIEWER_EPISODE_TITLE,
  VIEWER_PAGE_COUNT,
  VIEWER_PROGRESS_LABEL,
  lastPageNamed,
  showsLastPage,
  viewerPageImageId,
} from "../src/scenarios/viewer-pages";
import { signInAsMember } from "../src/storefront";
import { storefrontPath, WEB_STOREFRONT_BASE_URL } from "../src/urls";
import {
  episodeBody,
  episodePageImage,
  revealViewerControls,
  turnToEndPage,
  viewerPageImage,
} from "../src/viewer";

const seriesPath = `/series/${SEED_TENANT.series.publicId}`;

/** The seed member's read of the seeded episode, if they have finished it. */
const READ_STATE_SCOPE = `
  FROM episode_reads r
      JOIN users u ON u.id = r.user_id
      JOIN episodes e ON e.id = r.episode_id
  WHERE u.public_id = ${quoteSqlLiteral(SEED_MEMBER.publicId)}
      AND e.public_id = ${quoteSqlLiteral(VIEWER_EPISODE_ID)}
`;

/** `read_at` of that read, or an empty string when there is none. */
const episodeReadAt = (): string =>
  querySql(`SELECT r.read_at ${READ_STATE_SCOPE};`);

/**
 * How many `episode_complete` events the read has been projected into.
 *
 * The projection is filed under `(source_table, source_id)`, so counting the
 * events that name this read is what tells a repeated notification apart from
 * a second completion.
 */
const episodeCompleteEventCount = (): string =>
  querySql(`
    SELECT COUNT(*)
    FROM content_events ce
    WHERE ce.event_type = 'episode_complete'
        AND ce.source_table = 'episode_reads'
        AND ce.source_id IN (SELECT r.id ${READ_STATE_SCOPE});
  `);

/** The seed member's reaction to the seeded episode, if they have given one. */
const REACTION_SCOPE = `
  FROM episode_ratings r
      JOIN users u ON u.id = r.user_id
      JOIN episodes e ON e.id = r.episode_id
  WHERE u.public_id = ${quoteSqlLiteral(SEED_MEMBER.publicId)}
      AND e.public_id = ${quoteSqlLiteral(VIEWER_EPISODE_ID)}
`;

/**
 * Put this member back where they had never reacted to the episode.
 *
 * The events go first, because they are found through the rating they came
 * from and `content_events` keeps no foreign key to `episode_ratings` that
 * would take them along. The headcount trigger follows the rating row.
 *
 * The headcount a guest is shown comes from the cached public episode read
 * rather than from Postgres, so the tags that read carries are dropped after
 * the delete the way the Server Action behind the control drops them.
 */
const clearEpisodeReaction = async (): Promise<void> => {
  runSql(`
    BEGIN;
    DELETE FROM content_events ce
    WHERE ce.event_type = 'rating'
        AND ce.user_id IN (
            SELECT u.id FROM users u WHERE u.public_id = ${quoteSqlLiteral(SEED_MEMBER.publicId)}
        )
        AND ce.episode_id IN (
            SELECT e.id FROM episodes e WHERE e.public_id = ${quoteSqlLiteral(VIEWER_EPISODE_ID)}
        );
    DELETE FROM episode_ratings
    WHERE (tenant_id, user_id, episode_id) IN (
        SELECT r.tenant_id, r.user_id, r.episode_id ${REACTION_SCOPE}
    );
    COMMIT;
  `);
  await revalidateStorefrontTags([
    tenantSeriesDetailTag(SEED_TENANT_ID),
    tenantSeriesTag(SEED_TENANT_ID, SEED_TENANT.series.publicId),
  ]);
};

/**
 * Put this member back where they had never finished the episode.
 *
 * The events go first, because they are found through the read they came from
 * and `content_events` keeps no foreign key to `episode_reads` that would take
 * them along.
 */
const clearEpisodeReadState = (): void => {
  runSql(`
    BEGIN;
    DELETE FROM content_events ce
    WHERE ce.source_table = 'episode_reads'
        AND ce.source_id IN (SELECT r.id ${READ_STATE_SCOPE});
    DELETE FROM episode_reads
    WHERE id IN (SELECT r.id ${READ_STATE_SCOPE});
    COMMIT;
  `);
};

/** The seed member's saved position in the seeded episode. */
const READING_POSITION_SCOPE = `
  FROM episode_reading_positions p
      JOIN users u ON u.id = p.user_id
      JOIN episodes e ON e.id = p.episode_id
  WHERE u.public_id = ${quoteSqlLiteral(SEED_MEMBER.publicId)}
      AND e.public_id = ${quoteSqlLiteral(VIEWER_EPISODE_ID)}
`;

/**
 * The zero-based page that position names, or an empty string when the member
 * has no position in the episode.
 */
const savedPageIndex = (): string =>
  querySql(`SELECT p.page_index ${READING_POSITION_SCOPE};`);

/** Put this member back where they had never opened the episode. */
const clearReadingPosition = (): void => {
  deleteReadingPosition(SEED_MEMBER.publicId, VIEWER_EPISODE_ID);
};

/**
 * Read the episode again and again until `control` is on the page after its
 * last one.
 *
 * The reader headcount is part of the control's accessible name and comes from
 * a cached read. Revalidation marks such an entry stale rather than dropping
 * it, so a single navigation can be left waiting on a name that never changes.
 */
const pollEndPageControl = (
  page: Page,
  control: Locator,
  message: string
): Promise<void> =>
  expect
    .poll(
      async () => {
        await page.goto(storefrontPath(VIEWER_EPISODE_PATH));

        return await turnToEndPage(page, control);
      },
      { message, timeout: 60_000 }
    )
    .toBe(true);

const readingProgress = (page: Page) => page.getByLabel(VIEWER_PROGRESS_LABEL);

/** The slider's value text, which names the pages on screen. */
const readingProgressText = (page: Page): Promise<string | null> =>
  readingProgress(page).getAttribute("aria-valuetext");

/** The last page the reader has on screen, as the slider names it. */
const lastPageOnScreen = async (page: Page): Promise<number> =>
  lastPageNamed(await readingProgressText(page));

/**
 * The page after the last one, inside the viewer.
 *
 * Named as a landmark because the rows below the reader link to the same
 * episode and label themselves the same way, so "Next episode" alone matches
 * both.
 */
const endPage = (page: Page) =>
  page.getByRole("region", { exact: true, name: "The end" });

/**
 * The next-episode button on the page after the last one. Its name is the
 * button's own; the episode's number, price, and title describe it.
 */
const nextEpisodeButton = (page: Page) =>
  endPage(page).getByRole("link", { exact: true, name: "Next episode" });

/** The reading history section of `/my`, which names itself as a landmark. */
const readingHistory = (page: Page) =>
  page.getByRole("region", { name: "Reading history" });

/** The history's entry for the seeded episode, as the link that opens it. */
const historyEntry = (page: Page) =>
  readingHistory(page).getByRole("link", { name: VIEWER_EPISODE_TITLE });

/** The row that entry is in, which says how far the reader got. */
const historyRow = (page: Page) =>
  readingHistory(page)
    .getByRole("listitem")
    .filter({ hasText: VIEWER_EPISODE_TITLE });

/**
 * The viewer's report that the episode is finished, answered.
 *
 * `sendBeacon` hands the report to the browser, which delivers it on its own
 * schedule, so the next screen this reader opens could otherwise be rendered
 * from a history the read had not reached yet. The Route Handler answers only
 * after the API has stored the read, so its response is the moment the history
 * behind every screen contains it. Start waiting before the last page turn:
 * the viewer sends the beacon the moment that page appears.
 */
const episodeReadReported = (page: Page): Promise<Response> =>
  page.waitForResponse(
    (response) =>
      response.request().method() === "POST" && response.url().endsWith("/read")
  );

const pageImage = (page: Page, pageNumber: number) =>
  viewerPageImage(page, pageNumber);

const expectFirstPageDrawn = (page: Page): Promise<void> =>
  expect(pageImage(page, 1)).toHaveAttribute("data-page-status", "loaded");

/**
 * Turn pages until the reader reports the last one, and hand back the last
 * page on screen at every stop.
 *
 * The reading direction is right to left, so ArrowLeft is the next page.
 * Counting the last page on screen is what makes "the reader moved forward"
 * one statement whether the reader is showing a single page or a spread.
 *
 * A turn shows at most two pages, so no episode needs more turns than it has
 * pages. That bound is what fails the test on a reader that has stopped
 * moving, rather than pressing the key until the suite times out.
 */
const turnToLastPage = async (
  page: Page,
  passed: readonly number[] = []
): Promise<number[]> => {
  const progress = readingProgress(page);
  const text = await readingProgressText(page);
  const current = lastPageNamed(text);
  const visited = [...passed, current];

  if (current >= VIEWER_PAGE_COUNT || visited.length > VIEWER_PAGE_COUNT) {
    return visited;
  }

  await page.keyboard.press("ArrowLeft");
  await expect(progress).not.toHaveAttribute("aria-valuetext", text ?? "");

  return turnToLastPage(page, visited);
};

/**
 * Turn `count` pages forward, waiting for the reader to report each one.
 *
 * Recursive rather than a loop for the reason `turnToLastPage` is: each turn
 * has to be awaited before the next key press, and the reader's own report is
 * what says the turn happened.
 */
const turnPages = async (page: Page, count: number): Promise<void> => {
  if (count <= 0) {
    return;
  }

  const progress = readingProgress(page);
  const current = await readingProgressText(page);
  await page.keyboard.press("ArrowLeft");
  await expect(progress).not.toHaveAttribute("aria-valuetext", current ?? "");

  return turnPages(page, count - 1);
};

/** The index the drag scenario holds the thumb at: the spread that page 6 opens. */
const DRAG_TARGET_INDEX = 5;

/** The width of the slider's thumb, `size-3.5`. */
const SLIDER_THUMB_PX = 14;

/**
 * Grab the slider's thumb where it rests and drag it to `index`, still held.
 *
 * The toolbar runs right to left, so later pages lie toward the slider's left
 * end, and a native range keeps its thumb inside the track by half the
 * thumb's width at either end.
 */
const dragProgressTo = async (page: Page, index: number): Promise<void> => {
  const slider = readingProgress(page);
  const box = await slider.boundingBox();

  if (box === null) {
    throw new Error("the reading progress slider is not laid out");
  }

  const min = Number(await slider.getAttribute("min"));
  const max = Number(await slider.getAttribute("max"));

  const thumbX = (value: number) =>
    box.x +
    SLIDER_THUMB_PX / 2 +
    (1 - (value - min) / (max - min)) * (box.width - SLIDER_THUMB_PX);

  const y = box.y + box.height / 2;

  await page.mouse.move(thumbX(Number(await slider.inputValue())), y);
  await page.mouse.down();
  await page.mouse.move(thumbX(index), y, { steps: 10 });
};

const isStrictlyAscending = (values: readonly number[]): boolean =>
  values.every(
    (value, index) => index === 0 || value > (values[index - 1] ?? value)
  );

/**
 * Reading one episode from its first page to its last, on the origin that
 * serves the reader and its body images alike.
 *
 * Two things are read from the database rather than from the reader's
 * screens, because no screen reports them: the stored `read_at` a repeated
 * read must not move, and the `episode_complete` events the engagement report
 * counts.
 *
 * The read state and the saved position are the only things this suite
 * writes, and no other suite touches them, so the tests stay independent of
 * one another rather than running serially. Each test that writes one
 * arranges it for itself, which is also what makes a retry start from an
 * unopened episode.
 */
test.describe("web-storefront episode reading", () => {
  test.afterAll(async () => {
    clearEpisodeReadState();
    await clearEpisodeReaction();
    clearReadingPosition();
  });

  test("turning pages moves the reading progress to the last page of the episode", async ({
    page,
  }) => {
    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
    await expectFirstPageDrawn(page);

    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      showsLastPage(1)
    );

    const visited = await turnToLastPage(page);

    expect(visited.at(0), "the reader opens on the first page").toBe(1);
    expect(visited.at(-1), "the last turn reaches the last page").toBe(
      VIEWER_PAGE_COUNT
    );
    expect(
      isStrictlyAscending(visited),
      `every turn moved the reader forward: ${visited.join(", ")}`
    ).toBe(true);
    await expect(pageImage(page, VIEWER_PAGE_COUNT)).toHaveAttribute(
      "data-page-status",
      "loaded"
    );
  });

  test("finishing the episode puts it in the reader's history and marks it on the series page", async ({
    page,
  }) => {
    clearEpisodeReadState();
    clearReadingPosition();
    await signInAsMember(page, SEED_MEMBER, "/my", WEB_STOREFRONT_BASE_URL);
    await expect(readingHistory(page)).toBeVisible();
    await expect(
      historyEntry(page),
      "the reader has not opened the episode yet"
    ).toHaveCount(0);

    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
    await expectFirstPageDrawn(page);
    const readReported = episodeReadReported(page);
    await turnToLastPage(page);
    await readReported;

    await page.goto(storefrontPath("/my"));
    await expect(historyEntry(page)).toHaveAttribute(
      "href",
      storefrontPath(VIEWER_EPISODE_PATH)
    );
    await expect(
      historyRow(page),
      "the finished episode is not in progress as well"
    ).toHaveCount(1);
    await expect(historyRow(page)).toContainText("Finished");

    await page.goto(storefrontPath(seriesPath));
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: VIEWER_EPISODE_TITLE })
        .getByText("Finished"),
      "the series page marks the episode the reader finished"
    ).toBeVisible();

    const firstReadAt = episodeReadAt();
    await expect
      .poll(episodeCompleteEventCount, {
        message: "the read reached the engagement projection",
      })
      .toBe("1");

    // The reader stopped on the last page, so that is where the episode opens
    // again. Waiting for the position to be written is what makes the return
    // land somewhere this test can name, and it puts the reader back on the
    // last page without a single turn — which is the re-read this asserts is
    // not a second completion.
    await expect
      .poll(savedPageIndex, { message: "the last page was saved" })
      .toBe(String(VIEWER_PAGE_COUNT - 1));

    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      showsLastPage(VIEWER_PAGE_COUNT)
    );
    await expect(pageImage(page, VIEWER_PAGE_COUNT)).toHaveAttribute(
      "data-page-status",
      "loaded"
    );

    expect(episodeReadAt(), "the first read keeps its timestamp").toBe(
      firstReadAt
    );
    expect(
      episodeCompleteEventCount(),
      "a re-read is not a second completion"
    ).toBe("1");

    // A later session renders the history from the stored read rather than
    // from anything this browser was still holding.
    await page.context().clearCookies();
    await signInAsMember(page, SEED_MEMBER, "/my", WEB_STOREFRONT_BASE_URL);
    await expect(
      historyEntry(page),
      "the history is still there in a new session"
    ).toBeVisible();
  });

  test("reopening the episode puts the member back on the page they stopped on", async ({
    page,
  }) => {
    clearReadingPosition();
    expect(savedPageIndex(), "the member has never opened the episode").toBe(
      ""
    );
    await signInAsMember(
      page,
      SEED_MEMBER,
      VIEWER_EPISODE_PATH,
      WEB_STOREFRONT_BASE_URL
    );
    await expect(page).toHaveURL(new RegExp(`${VIEWER_EPISODE_PATH}$`, "u"));
    await expectFirstPageDrawn(page);

    await turnPages(page, 3);
    const stoppedOn = await lastPageOnScreen(page);
    expect(stoppedOn, "the reader moved off the first page").toBeGreaterThan(1);

    // `sendBeacon` hands the position to the browser, which delivers it on its
    // own schedule, and the viewer waits for the reader to settle before
    // handing over anything at all. Opening the episode saves the first page
    // on its own, so what this waits for is a page past it: `-1` stands for a
    // member who still has no position at all.
    await expect
      .poll(() => Number(savedPageIndex() || "-1"), {
        message: "the page the reader stopped on reached the database",
      })
      .toBeGreaterThan(0);

    await page.reload();

    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      showsLastPage(stoppedOn)
    );
  });

  test("a reading position moved while offline is recorded once the connection returns", async ({
    page,
  }) => {
    clearReadingPosition();
    await signInAsMember(
      page,
      SEED_MEMBER,
      VIEWER_EPISODE_PATH,
      WEB_STOREFRONT_BASE_URL
    );
    await expect(page).toHaveURL(new RegExp(`${VIEWER_EPISODE_PATH}$`, "u"));
    await expectFirstPageDrawn(page);
    // Opening the episode saves the first page on its own; waiting for it keeps
    // that save from being the one the drop below catches.
    await expect
      .poll(savedPageIndex, { message: "the first page was saved on opening" })
      .toBe("0");

    await page.context().setOffline(true);

    const refused = page.waitForEvent(
      "requestfailed",
      (request) =>
        request.method() === "POST" &&
        request.url().endsWith("/reading-position")
    );

    await turnPages(page, 3);
    const stoppedOn = await lastPageOnScreen(page);
    expect(stoppedOn, "the reader moved off the first page").toBeGreaterThan(1);
    await refused;
    expect(savedPageIndex(), "nothing reached the database offline").toBe("0");

    await page.context().setOffline(false);

    await expect
      .poll(() => Number(savedPageIndex()), {
        message: "the page turned to offline reached the database on reconnect",
      })
      .toBeGreaterThan(0);
    await page.reload();
    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      showsLastPage(stoppedOn)
    );
  });

  test("dragging the reading progress shows the spread under the thumb, saves it once on release, and reopens there", async ({
    page,
  }) => {
    clearReadingPosition();
    // Counted from before the episode opens, so the save of the first page is
    // one of them. Playwright can report a save after the database already
    // holds it, so a listener attached once the first page is in the database
    // could still be handed that save, and a count read the moment a later save
    // landed could still miss it. The counts are polled for that reason.
    const saves: string[] = [];
    page.on("request", (request) => {
      if (
        request.method() === "POST" &&
        request.url().endsWith("/reading-position")
      ) {
        saves.push(request.url());
      }
    });
    await signInAsMember(
      page,
      SEED_MEMBER,
      VIEWER_EPISODE_PATH,
      WEB_STOREFRONT_BASE_URL
    );
    await expect(page).toHaveURL(new RegExp(`${VIEWER_EPISODE_PATH}$`, "u"));
    await expectFirstPageDrawn(page);
    await expect
      .poll(savedPageIndex, { message: "the first page was saved on opening" })
      .toBe("0");
    await expect
      .poll(() => saves.length, {
        message: "opening the episode sent one save",
      })
      .toBe(1);

    await revealViewerControls(page);
    await dragProgressTo(page, DRAG_TARGET_INDEX);

    const target = pageImage(page, DRAG_TARGET_INDEX + 1);
    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      /^Pages? 6\b/u
    );
    await expect(target, "the pages follow the thumb").toBeInViewport();
    expect(saves, "nothing is saved while the thumb is held").toHaveLength(1);

    await page.mouse.up();

    await expect(target).toHaveAttribute("data-page-status", "loaded");
    await expect
      .poll(savedPageIndex, { message: "the page let go on was saved" })
      .toBe(String(DRAG_TARGET_INDEX));
    await expect
      .poll(() => saves.length, { message: "the release saved one page" })
      .toBe(2);

    const landedOn = await lastPageOnScreen(page);
    await page.reload();

    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      showsLastPage(landedOn)
    );
    await expect(target).toHaveAttribute("data-page-status", "loaded");
  });

  test("the arrow keys on the focused reading progress turn one spread", async ({
    page,
  }) => {
    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
    await expectFirstPageDrawn(page);
    await revealViewerControls(page);
    await readingProgress(page).focus();

    // The cover stands alone, so one step forward puts the spread of pages 2
    // and 3 on screen, and the next one the spread after it.
    await page.keyboard.press("ArrowLeft");
    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      showsLastPage(3)
    );
    await page.keyboard.press("ArrowLeft");
    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      showsLastPage(5)
    );

    await page.keyboard.press("ArrowRight");
    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      showsLastPage(3)
    );
    await expect(readingProgress(page)).toBeFocused();
  });

  test("Tab goes from the pages to the viewer's controls, and the arrow keys turn the pages from a button", async ({
    page,
  }) => {
    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
    await expectFirstPageDrawn(page);

    const toolbar = page.locator(".pcv-toolbar");
    await expect(toolbar).toHaveAttribute("inert");

    // The browser takes a focus no pointer brought for the keyboard's.
    await page.locator(".pcv-viewport").focus();
    await expect(toolbar).not.toHaveAttribute("inert");

    await page.keyboard.press("Tab");
    await expect(readingProgress(page)).toBeFocused();
    await page.keyboard.press("Tab");
    const button = toolbar.getByRole("button").first();
    await expect(button).toBeFocused();

    await page.keyboard.press("ArrowLeft");
    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      showsLastPage(3)
    );
    await page.keyboard.press("ArrowRight");
    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      showsLastPage(1)
    );
    await expect(button).toBeFocused();
  });

  test("the series page, the home page, and My Page offer the episode the member stopped in", async ({
    page,
  }) => {
    clearEpisodeReadState();
    clearReadingPosition();
    await signInAsMember(
      page,
      SEED_MEMBER,
      VIEWER_EPISODE_PATH,
      WEB_STOREFRONT_BASE_URL
    );
    await expect(page).toHaveURL(new RegExp(`${VIEWER_EPISODE_PATH}$`, "u"));
    await expectFirstPageDrawn(page);

    await turnPages(page, 2);
    await expect
      .poll(() => Number(savedPageIndex() || "-1"), {
        message: "the page the reader stopped on reached the database",
      })
      .toBeGreaterThan(0);

    await page.goto(storefrontPath(seriesPath));
    await expect(
      page.getByRole("link", { name: "Continue reading" })
    ).toHaveAttribute("href", storefrontPath(VIEWER_EPISODE_PATH));
    // The dot at the head of a row says what the button above the list says,
    // so it has to land on the same episode. It is a mark rather than words,
    // and this is the name it carries for a reader who cannot see it.
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: VIEWER_EPISODE_TITLE })
        .getByText("Next to read")
    ).toBeAttached();

    await page.goto(storefrontPath("/"));
    await expect(
      page
        .getByRole("region", { name: "Continue reading" })
        .getByRole("link", { name: SEED_TENANT.series.title })
    ).toHaveAttribute("href", storefrontPath(VIEWER_EPISODE_PATH));

    await page.goto(storefrontPath("/my"));
    await expect(
      readingHistory(page).getByRole("heading", { name: "In progress" })
    ).toBeVisible();
    await expect(historyRow(page)).toContainText(
      `Page ${Number(savedPageIndex()) + 1} of ${VIEWER_PAGE_COUNT}`
    );
    await historyEntry(page).click();
    await expect(page).toHaveURL(new RegExp(`${VIEWER_EPISODE_PATH}$`, "u"));
    await expect(
      readingProgress(page),
      "the episode reopens where the reader left it"
    ).not.toHaveAttribute("aria-valuetext", showsLastPage(1));
  });

  test("a page that fails to load is retried on its own", async ({ page }) => {
    // The first attempt at the first page only. The retry the reader asks for
    // reaches the network, which is what makes this the failure of one page
    // rather than of the episode.
    await page.route(
      (url) => url.pathname === `/images/episodes/${viewerPageImageId(1)}`,
      (route) => route.abort("failed"),
      { times: 1 }
    );

    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));

    const firstPage = pageImage(page, 1);
    await expect(firstPage).toHaveAttribute("data-page-status", "error");
    await expect(
      page.getByText(
        "This page could not be loaded because of a network error or a temporary problem on the server. Reload to try again."
      )
    ).toBeVisible();

    await page.getByRole("button", { name: "Reload" }).click();

    await expect(firstPage).toHaveAttribute("data-page-status", "loaded");
    await expect(
      page.getByText(
        "This page could not be loaded because of a network error or a temporary problem on the server. Reload to try again."
      )
    ).toHaveCount(0);
    // The control is drawn over the page, where a click near the edge of the
    // viewport would otherwise turn it: asking for the page again must not
    // carry the reader past it.
    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      showsLastPage(1)
    );
    const visited = await turnToLastPage(page);
    expect(visited.at(-1), "the rest of the episode is still readable").toBe(
      VIEWER_PAGE_COUNT
    );
  });

  test("a page refused mid-read draws its reload control and leaves the drawn pages on screen", async ({
    page,
  }) => {
    // The first page opens on its own, so the spread after it holds pages 2
    // and 3. Only the third is refused, and only its first attempt: the page
    // beside it is drawn, and the reload reaches the network.
    await page.route(
      (url) => url.pathname === `/images/episodes/${viewerPageImageId(3)}`,
      (route) => route.abort("internetdisconnected"),
      { times: 1 }
    );

    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
    await expectFirstPageDrawn(page);
    await turnPages(page, 1);

    const drawnPage = pageImage(page, 2);
    const refusedPage = pageImage(page, 3);
    await expect(refusedPage).toHaveAttribute("data-page-status", "error");
    await expect(
      page.getByText(
        "This page could not be loaded because of a network error or a temporary problem on the server. Reload to try again."
      )
    ).toBeVisible();
    await expect(drawnPage, "the page beside it stays drawn").toHaveAttribute(
      "data-page-status",
      "loaded"
    );
    await expect(drawnPage).toBeInViewport();

    await page.getByRole("button", { name: "Reload" }).click();

    await expect(refusedPage).toHaveAttribute("data-page-status", "loaded");
    await expect(drawnPage).toHaveAttribute("data-page-status", "loaded");
    await expect(readingProgress(page)).toHaveAttribute(
      "aria-valuetext",
      showsLastPage(3)
    );
  });

  test("the end of an episode opens the next one in a single click", async ({
    page,
  }) => {
    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
    await expectFirstPageDrawn(page);

    await expect(
      page.getByRole("link", { name: NEXT_EPISODE_TITLE }),
      "nothing over the pages links out of the episode; only the row under the reader does"
    ).toHaveCount(1);

    const nextEpisode = nextEpisodeButton(page);

    await expect(
      nextEpisode,
      "the page after the last one is not offered before the pages are read"
    ).toHaveCount(0);

    expect(
      await turnToEndPage(page, nextEpisode),
      "the page after the last one offers the next episode"
    ).toBe(true);
    await expect(nextEpisode).toHaveAccessibleDescription(
      new RegExp(NEXT_EPISODE_TITLE, "u")
    );
    await expect(nextEpisode).toHaveAttribute(
      "href",
      storefrontPath(NEXT_EPISODE_PATH)
    );
    await nextEpisode.click();

    await expect(page).toHaveURL(new RegExp(`${NEXT_EPISODE_PATH}$`, "u"));
    await expect(
      page.getByRole("heading", { level: 1, name: NEXT_EPISODE_TITLE })
    ).toBeVisible();
  });

  test("an episode a guest returns to draws its pages again on the page they left", async ({
    page,
  }) => {
    // The route a reader leaves is kept hidden rather than unmounted, and the
    // viewer it shows again has to draw pages it released while hidden. No
    // reading position is saved for a guest, so the page they come back to is
    // the one that kept state holds.
    const progress = readingProgress(page).filter({ visible: true });

    const expectBackWhereLeft = async (leftOn: string | null) => {
      await expect(
        page.getByRole("heading", { level: 1, name: VIEWER_EPISODE_TITLE })
      ).toBeVisible();
      await expect(progress).toHaveAttribute("aria-valuetext", leftOn ?? "");
      await expect(
        pageImage(page, lastPageNamed(leftOn)),
        "the page on screen is drawn rather than the body's error"
      ).toHaveAttribute("data-page-status", "loaded");
      await expect(page.getByText("Could not show the episode")).toHaveCount(0);
    };

    const openNextEpisode = async () => {
      await page.getByRole("link", { name: NEXT_EPISODE_TITLE }).click();
      await expect(
        page.getByRole("heading", { level: 1, name: NEXT_EPISODE_TITLE })
      ).toBeVisible();
      await expect(
        episodePageImage(page, NEXT_EPISODE_TITLE, 1)
      ).toHaveAttribute("data-page-status", "loaded");
    };

    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
    await expectFirstPageDrawn(page);
    await turnPages(page, 2);
    const leftOn = await readingProgressText(page);

    await openNextEpisode();
    await page.goBack();
    await expectBackWhereLeft(leftOn);

    await openNextEpisode();
    await page.getByRole("link", { name: VIEWER_EPISODE_TITLE }).click();
    await expectBackWhereLeft(leftOn);
  });

  test("the next episode opened while offline arrives once the connection returns", async ({
    page,
  }) => {
    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
    await expectFirstPageDrawn(page);

    const nextEpisode = nextEpisodeButton(page);

    expect(
      await turnToEndPage(page, nextEpisode),
      "the page after the last one offers the next episode"
    ).toBe(true);

    // Survives a soft navigation only. Without the retry a refused navigation
    // falls back to loading the document, whose error page the browser reloads
    // on reconnect, which reaches the next episode as well.
    await page.evaluate(() => {
      document.documentElement.dataset.e2eSoftNavigation = "pending";
    });
    await page.context().setOffline(true);

    const refused = page.waitForEvent(
      "requestfailed",
      (request) =>
        request.resourceType() === "fetch" &&
        request.url().includes(NEXT_EPISODE_PATH)
    );

    await nextEpisode.click();
    await refused;
    // The retry checks for the connection with a `HEAD` against the current
    // URL, so one of those refused after the navigation is what says it is
    // being held rather than failed. Only then is the absence of the error
    // boundary, and of a document load, worth asserting.
    await page.waitForEvent(
      "requestfailed",
      (request) => request.method() === "HEAD"
    );
    await expect(page.getByText("Could not show this page")).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute(
      "data-e2e-soft-navigation",
      "pending"
    );

    await page.context().setOffline(false);

    await expect(page).toHaveURL(new RegExp(`${NEXT_EPISODE_PATH}$`, "u"));
    await expect(
      page.getByRole("heading", { level: 1, name: NEXT_EPISODE_TITLE })
    ).toBeVisible();
    await expect(page.getByText("Could not show this page")).toHaveCount(0);
    await expect(
      page.locator("html"),
      "the document was not reloaded to get there"
    ).toHaveAttribute("data-e2e-soft-navigation", "pending");
  });

  test("a paid next episode says what it costs before the reader opens it", async ({
    page,
  }) => {
    await page.goto(storefrontPath(PENULTIMATE_EPISODE_PATH));

    await expect(
      page.getByRole("heading", { name: "More episodes" })
    ).toBeVisible();
    // The episode being read is free, so the only price on the page is the one
    // the row puts on the episode it offers.
    await expect(page.getByText(LAST_EPISODE_PRICE_LABEL)).toBeVisible();

    await page
      .getByRole("link", { name: SEED_TENANT.series.paidEpisodeTitle })
      .click();

    await expect(page).toHaveURL(new RegExp(`${LAST_EPISODE_PATH}$`, "u"));
    await expect(
      episodeBody(page).getByText("This episode is paid"),
      "the gate still decides who reads a paid body"
    ).toBeVisible();
  });

  test("a free episode before a paid one also offers the next free episode, from both ends of the reader", async ({
    page,
  }) => {
    // The scenario prices two episodes of the series, a write no app saw, so
    // the series' cached reads are dropped the way the console's save drops
    // them. Revalidation marks an entry stale rather than dropping it, so the
    // loads that follow may still be the all-free series'.
    applyScenarioSql(NEXT_FREE_EPISODE_SCENARIO);
    await revalidateStorefrontTags([
      tenantSeriesDetailTag(SEED_TENANT_ID),
      tenantSeriesTag(SEED_TENANT_ID, NEXT_FREE_EPISODE_SERIES.publicId),
    ]);

    const freeRow = page.getByRole("link", {
      name: LATER_FREE_EPISODE.title,
    });

    await expect
      .poll(
        async () => {
          await page.goto(storefrontPath(FINISHED_FREE_EPISODE.path));

          return await freeRow.count();
        },
        { timeout: 60_000 }
      )
      .toBe(1);

    await expect(
      freeRow,
      "More episodes lists the free one under a direction of its own"
    ).toContainText("Next free episode");
    await expect(freeRow).toHaveAttribute(
      "href",
      storefrontPath(LATER_FREE_EPISODE.path)
    );
    await expect(
      page.getByRole("link", { name: PAID_NEXT_EPISODE.title }),
      "beside the next episode, which keeps its price"
    ).toContainText(PAID_NEXT_EPISODE.priceLabel);

    const nextFreeEpisode = endPage(page).getByRole("link", {
      name: `Read episode ${LATER_FREE_EPISODE.number} for free`,
    });

    expect(
      await turnToEndPage(page, nextFreeEpisode),
      "the page after the last one offers the free episode"
    ).toBe(true);
    await expect(
      nextEpisodeButton(page),
      "beside the next episode, which stays the reading action"
    ).toHaveAccessibleDescription(new RegExp(PAID_NEXT_EPISODE.title, "u"));
    await expect(nextFreeEpisode).toHaveAttribute(
      "href",
      storefrontPath(LATER_FREE_EPISODE.path)
    );
    await nextFreeEpisode.click();

    await expect(page).toHaveURL(
      new RegExp(`${LATER_FREE_EPISODE.path}$`, "u")
    );
    await expect(
      page.getByRole("heading", { level: 1, name: LATER_FREE_EPISODE.title })
    ).toBeVisible();
  });

  test("the last episode of a series says so and offers to follow it", async ({
    page,
  }) => {
    await page.goto(storefrontPath(LAST_EPISODE_PATH));

    await expect(
      page.getByRole("heading", { name: "You are up to date" })
    ).toBeVisible();
    await expect(
      page.getByRole("link", {
        name: `Sign in to follow ${SEED_TENANT.series.title}`,
      })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Next episode" }),
      "there is no episode after the last one to offer in the rows"
    ).toHaveCount(0);

    // The paid last episode is gated, so its pages are read on a free one.
    await page.goto(storefrontPath(FREE_LAST_EPISODE_PATH));
    await expect(
      episodePageImage(page, FREE_LAST_EPISODE_TITLE, 1)
    ).toHaveAttribute("data-page-status", "loaded");

    await expect(
      page.getByRole("link", { name: "Next episode" }),
      "nor over the pages"
    ).toHaveCount(0);

    const reaction = endPage(page).getByRole("link", {
      name: /^Sign in to react to this episode/u,
    });

    expect(
      await turnToEndPage(page, reaction),
      "the page after the last one was reached"
    ).toBe(true);
    await expect(
      endPage(page).getByRole("button", { name: "Next episode" }),
      "the page after the last one offers no episode in its place"
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "You are up to date" }),
      "the panel under the reader says it once, even with the end page shown"
    ).toHaveCount(1);
    await expect(
      endPage(page).getByRole("heading", { name: "You are up to date" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", {
        name: `Sign in to follow ${FREE_LAST_EPISODE_SERIES_TITLE}`,
      })
    ).toHaveCount(1);
  });

  test("only the end of a series suggests other works to read", async ({
    page,
  }) => {
    await page.goto(storefrontPath(LAST_EPISODE_PATH));

    await expect(
      page.getByRole("heading", { name: "You may also like" })
    ).toBeVisible();

    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));

    await expect(
      page.getByRole("heading", { name: "You may also like" }),
      "the next episode is the one offer a panel in the middle of a series makes"
    ).toHaveCount(0);
  });

  test("the running head below the viewer names the instalment and leads back to the work", async ({
    page,
  }) => {
    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));

    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toContainText(VIEWER_EPISODE_TITLE);
    await expect(heading, "the episode carries its number").toContainText(
      "Episode 2"
    );
    await expect(
      page.getByRole("link", { exact: true, name: SEED_TENANT.series.title }),
      "the work is named once, by the link the panel ends on"
    ).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Back to the series" })
    ).toHaveAttribute("href", storefrontPath(seriesPath));
    await expect(page.getByText(`${VIEWER_PAGE_COUNT} pages`)).toBeVisible();
  });

  test("the running head names who the episode is credited to, in what role", async ({
    page,
  }) => {
    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));

    // An episode carries its own credits, baked from the series when it was
    // created, so the role is one of the tenant's own vocabulary and the page
    // shows it without reordering anything.
    await expect(
      page.getByText(`Original Author ${SEED_TENANT.creatorName}`).first()
    ).toBeVisible();
  });

  test("a reader reacts to an episode, and the reaction survives a reload", async ({
    page,
  }) => {
    await clearEpisodeReaction();
    await page.goto(storefrontPath(VIEWER_EPISODE_PATH));
    await expectFirstPageDrawn(page);

    const loginLink = page.getByRole("link", {
      exact: true,
      name: "Sign in to react to this episode. Readers who reacted: 0",
    });

    await expect(
      loginLink,
      "a reaction is a reader's, so a guest reaches it only by finishing the episode"
    ).toHaveCount(0);
    await pollEndPageControl(
      page,
      loginLink,
      "the headcount a guest is shown never went back to no readers"
    );
    await expect(loginLink).toHaveAttribute(
      "href",
      new RegExp(`returnTo=${encodeURIComponent(VIEWER_EPISODE_PATH)}`, "u")
    );

    await signInAsMember(
      page,
      SEED_MEMBER,
      VIEWER_EPISODE_PATH,
      WEB_STOREFRONT_BASE_URL
    );
    await expect(page).toHaveURL(new RegExp(`${VIEWER_EPISODE_PATH}$`, "u"));

    // The member may resume a page another reading scenario saved, so the end
    // page is reached by turning rather than assumed to be on screen.
    const reactButton = page.getByRole("button", {
      exact: true,
      name: "React to this episode. Readers who reacted: 0",
    });

    await pollEndPageControl(
      page,
      reactButton,
      "the member was never offered the episode with no reaction of their own"
    );
    await reactButton.click();

    const reacted = page.getByRole("button", {
      exact: true,
      name: "You have reacted to this episode. Readers who reacted: 1",
    });

    await expect(
      reacted,
      "one press in single mode fills the control and counts the reader once"
    ).toBeVisible();

    await reacted.click();
    await expect(reacted, "a second press changes nothing").toBeVisible();

    await pollEndPageControl(
      page,
      reacted,
      "the reaction was not there when the episode was opened again"
    );
  });
});
