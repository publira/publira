import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { applyScenarioSql } from "../src/db";
import { uploadEpisodePages } from "../src/episode-pages";
import {
  WAIT_FREE_EPISODES,
  WAIT_FREE_MEMBER,
  WAIT_FREE_SCENARIO,
  WAIT_FREE_SERIES,
  WAIT_FREE_TENANT,
  waitFreeEpisodePath,
} from "../src/scenarios/wait-free";
import { mintAccessToken } from "../src/session";
import { signInAsMember } from "../src/storefront";
import {
  PUBLIC_API_BASE_URL,
  storefrontUrl,
  WEB_STOREFRONT_WAIT_FREE_BASE_URL,
} from "../src/urls";
import { episodeBody, episodePageImage, lockedMessage } from "../src/viewer";

const waitFreeUrl = (pathname: string): string =>
  storefrontUrl(pathname, WEB_STOREFRONT_WAIT_FREE_BASE_URL);

const ticketButton = (page: Page) =>
  page.getByRole("button", { name: "Read free with a ticket" });

const nextTicketMessage = (page: Page) =>
  page.getByText(/^Your next free ticket is ready on .+\.$/u);

/**
 * Ask the API to spend the member's ticket on an episode, as a client that
 * does not go through the gate's button can.
 */
const useTicket = async (episodeId: string): Promise<Response> => {
  const token = await mintAccessToken({
    audience: "public",
    subject: WAIT_FREE_MEMBER.publicId,
    tenantId: WAIT_FREE_TENANT.id,
  });

  return await fetch(
    `${PUBLIC_API_BASE_URL}/publira.v1.WaitFreeService/UseTicket`,
    {
      body: JSON.stringify({
        episodeId,
        tenant: { tenantId: WAIT_FREE_TENANT.id },
      }),
      headers: {
        Authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      method: "POST",
    }
  );
};

/**
 * Wait-for-free on the storefront: the series page states the rule and marks
 * the episode it keeps a ticket off, and the episode gate refuses the latest
 * episode, spends the ticket on another, and counts down to the next one.
 *
 * The member's ticket is spent by the last test, and the one before it needs
 * the ticket unspent, so the tests run in order; applying the scenario puts the
 * ticket back for the next run.
 */
test.describe.configure({ mode: "serial" });

test.describe("web-storefront wait-for-free", () => {
  test.beforeAll(() => {
    applyScenarioSql(WAIT_FREE_SCENARIO);
    // The pages the ticket opens are what proves it opened them, so the
    // first episode needs its fixtures behind it.
    uploadEpisodePages(WAIT_FREE_EPISODES.first.publicId);
  });

  test("the series page explains the rule and marks the latest episode", async ({
    page,
  }) => {
    await page.goto(waitFreeUrl(`/series/${WAIT_FREE_SERIES.publicId}`));

    await expect(
      page.getByText(
        "Free if you wait: a free ticket opens one paid episode for 72 hours, and your next ticket is ready 23 hours after you use one."
      )
    ).toBeVisible();
    await expect(
      page.getByText(
        "A free ticket cannot open the newest episodes marked below."
      )
    ).toBeVisible();

    const latestRow = page.getByRole("link", {
      name: new RegExp(WAIT_FREE_EPISODES.latest.title, "u"),
    });

    await expect(latestRow.getByText("No free ticket")).toBeVisible();

    const firstRow = page.getByRole("link", {
      name: new RegExp(WAIT_FREE_EPISODES.first.title, "u"),
    });

    await expect(firstRow.getByText("No free ticket")).toHaveCount(0);
    // A guest has no ticket of their own to be told about.
    await expect(page.getByText(/^Your (?:next )?free ticket/u)).toHaveCount(0);
  });

  test("a guest is told that signing in brings a ticket", async ({ page }) => {
    await page.goto(
      waitFreeUrl(waitFreeEpisodePath(WAIT_FREE_EPISODES.first.publicId))
    );

    await expect(
      episodeBody(page).getByText(
        "This series is free if you wait: sign in to read this episode with a free ticket."
      )
    ).toBeVisible();
    await expect(ticketButton(page)).toHaveCount(0);
  });

  test("a member holding a ticket cannot use it on the latest episode", async ({
    page,
  }) => {
    // A member with no ticket left sees no ticket button on any episode, so
    // the ticket is shown to be ready before the latest episode is opened.
    await signInAsMember(
      page,
      WAIT_FREE_MEMBER,
      waitFreeEpisodePath(WAIT_FREE_EPISODES.first.publicId),
      WEB_STOREFRONT_WAIT_FREE_BASE_URL
    );
    await expect(ticketButton(page)).toBeVisible();

    await page.goto(waitFreeUrl(`/series/${WAIT_FREE_SERIES.publicId}`));
    await expect(
      page.getByText("Your free ticket for this series is ready.")
    ).toBeVisible();

    const refused = await useTicket(WAIT_FREE_EPISODES.latest.id);

    expect(await refused.json()).toMatchObject({
      code: "failed_precondition",
      details: [{ debug: { reason: "WAIT_FREE_EPISODE_EXCLUDED" } }],
    });

    await page.goto(
      waitFreeUrl(waitFreeEpisodePath(WAIT_FREE_EPISODES.latest.publicId))
    );

    await expect(lockedMessage(page)).toBeVisible();
    await expect(
      episodeBody(page).getByText(
        "This is one of the newest episodes, which a free ticket cannot open."
      )
    ).toBeVisible();
    await expect(ticketButton(page)).toHaveCount(0);
  });

  test("a member reads an episode with the ticket, then waits for the next one", async ({
    page,
  }) => {
    const firstPath = waitFreeEpisodePath(WAIT_FREE_EPISODES.first.publicId);
    await signInAsMember(
      page,
      WAIT_FREE_MEMBER,
      firstPath,
      WEB_STOREFRONT_WAIT_FREE_BASE_URL
    );

    // The ready ticket heads the gate: the episode is not closed to a reader
    // who holds one.
    await expect(
      episodeBody(page).getByText("Your free ticket opens this episode")
    ).toBeVisible();
    await expect(lockedMessage(page)).toHaveCount(0);
    await expect(
      episodeBody(page).getByText(
        "Your free ticket for this series is ready. It opens this episode for 72 hours."
      )
    ).toBeVisible();
    await ticketButton(page).click();

    await expect(page).toHaveURL(new RegExp(`${firstPath}$`, "u"));
    await expect(
      episodePageImage(page, WAIT_FREE_EPISODES.first.title, 1)
    ).toBeVisible();
    await expect(ticketButton(page)).toHaveCount(0);
    // The reader's own end, apart from the viewing period a purchase gives.
    await expect(page.getByText("Open with a ticket")).toBeVisible();
    await expect(page.getByText(/^Readable until /u)).toBeVisible();
    await expect(
      page.getByText(
        /^You used your free ticket\. This episode stays open until .+\.$/u
      )
    ).toBeVisible();
    await expect(nextTicketMessage(page)).toBeVisible();

    await page.goto(waitFreeUrl(`/series/${WAIT_FREE_SERIES.publicId}`));
    await expect(nextTicketMessage(page)).toBeVisible();

    const openedRow = page.getByRole("link", {
      name: new RegExp(WAIT_FREE_EPISODES.first.title, "u"),
    });

    await expect(openedRow.getByText("Open with a ticket")).toBeVisible();
    await expect(openedRow.getByText(/^¥/u)).toBeVisible();

    // The ticket is spent, so the next episode counts down to the moment the
    // next one is ready, 23 hours from now.
    await page.goto(
      waitFreeUrl(waitFreeEpisodePath(WAIT_FREE_EPISODES.second.publicId))
    );
    await expect(
      episodeBody(page).getByText(
        /^Your next free ticket is ready in (?:22 hr \d+ min|23 hr)\.$/u
      )
    ).toBeVisible();
    await expect(ticketButton(page)).toHaveCount(0);
  });
});
