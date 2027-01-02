import { expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import {
  episodePageLabel,
  VIEWER_EPISODE_TITLE,
} from "./scenarios/viewer-pages";

/** How many forward turns reach the end of any episode the seeds hold. */
const TURN_LIMIT = 12;

/** How long one turn has to settle before another key press is worth trying. */
const TURN_SETTLE_MS = 1000;

/**
 * The region the viewer lays its pages out in. React streams the episode body
 * into a hidden `<div>` before it moves it into place, and a search of the
 * whole page finds the pages of that copy as well. A role locator leaves
 * hidden elements out, so what is looked for inside the region is found once.
 * The class tells the region apart instead of its name, which is translated.
 */
const viewerPages = (page: Page): Locator =>
  page.getByRole("region").and(page.locator(".pcv-viewport"));

/**
 * The section of an episode's page that holds its viewer or, for a reader it is
 * not open to, the gate. What the gate says is looked for in here and not in
 * the whole page, for the reason {@link viewerPages} gives.
 */
export const episodeBody = (page: Page): Locator =>
  page.getByRole("region", { exact: true, name: "Episode body" });

/**
 * What the gate says to a signed-in reader the episode is not open to: that it
 * is paid where the site sells it, and that they cannot read it otherwise. It
 * is missing while the body still streams in as well, so a test that the gate
 * is gone first waits for what stands in its place.
 */
export const lockedMessage = (page: Page): Locator =>
  episodeBody(page).getByText(
    /^(?:This episode is paid|You cannot read this episode)$/u
  );

/**
 * The image the viewer lays out for one page of an episode. It is found by the
 * status it reports rather than by its role, since `rolling.upgrade.spec.ts`
 * opens the previous release's storefront, whose page has no role of its own.
 */
export const episodePageImage = (
  page: Page,
  episodeTitle: string,
  pageNumber: number
): Locator =>
  viewerPages(page).locator(
    `[data-page-status][aria-label="${episodePageLabel(episodeTitle, pageNumber)}"]`
  );

/** The same, for the episode the viewer suites open. */
export const viewerPageImage = (page: Page, pageNumber: number): Locator =>
  episodePageImage(page, VIEWER_EPISODE_TITLE, pageNumber);

/** The first page the viewer has drawn, whichever page it holds. */
export const drawnPageImage = (page: Page): Locator =>
  viewerPages(page).locator('[data-page-status="loaded"]').first();

/**
 * Bring the viewer's controls out, which is what makes the toolbar reachable:
 * it is `inert` while they are hidden, so a click on a button of its own never
 * lands. A tap in the middle of the rail is the reader's own way of asking for
 * them, and they retract again on a timer — hence the retry.
 */
export const revealViewerControls = async (page: Page): Promise<void> => {
  const toolbar = page.locator(".pcv-toolbar");

  await expect(async () => {
    await page.locator(".pcv-viewport").click();
    await expect(toolbar).not.toHaveAttribute("inert", { timeout: 1000 });
  }).toPass();
};

/**
 * Turn forward until `control` is on screen, and answer whether it ever was.
 *
 * Everything a reader does once they have finished the episode — reacting to
 * it, reading what others said, saying something — is on the page after the
 * last page, so a test that is about any of it has to read the episode first.
 * The reading direction is right to left, which makes ArrowLeft the next page,
 * and how many turns that takes depends on how the viewer pairs the pages into
 * spreads at the window's width.
 *
 * Waiting for the control between presses is what absorbs both the presses that
 * land before the reader has hydrated — those reach no listener at all — and
 * the ones that land while the rail is still animating.
 *
 * It answers `false` rather than failing, so a caller can ask whether the page
 * carries the control at all.
 */
export const turnToEndPage = async (
  page: Page,
  control: Locator,
  turns = TURN_LIMIT
): Promise<boolean> => {
  if (turns === TURN_LIMIT) {
    // The reader fetches and draws its pages in the browser, so a drawn page is
    // also the proof that the key presses below reach a listener at all. On a
    // cold first navigation they would otherwise be spent before it hydrates.
    await expect(drawnPageImage(page)).toBeVisible();
  }

  try {
    await control.waitFor({ state: "visible", timeout: TURN_SETTLE_MS });

    return true;
  } catch (error) {
    if (!(error instanceof Error && error.name === "TimeoutError")) {
      throw error;
    }
  }

  if (turns <= 0) {
    return false;
  }

  await page.keyboard.press("ArrowLeft");

  return turnToEndPage(page, control, turns - 1);
};
