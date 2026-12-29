import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import {
  commentBox,
  commentsTrigger,
  openComments,
  postComment,
  uniqueCommentBody,
} from "../src/comments";
import { applyScenarioSql, querySql, quoteSqlLiteral, runSql } from "../src/db";
import { uploadEpisodePages } from "../src/episode-pages";
import {
  episodeCommentsTag,
  revalidateStorefrontTags,
} from "../src/revalidate";
import {
  EPISODE_COMMENTS_AUTHOR,
  EPISODE_COMMENTS_EPISODE,
  EPISODE_COMMENTS_PAID_PATH,
  EPISODE_COMMENTS_PATH,
  EPISODE_COMMENTS_READER,
  EPISODE_COMMENTS_SCENARIO,
  EPISODE_COMMENTS_TENANT,
} from "../src/scenarios/episode-comments";
import { signInAsMember } from "../src/storefront";
import {
  storefrontPath,
  WEB_STOREFRONT_EPISODE_COMMENTS_BASE_URL,
} from "../src/urls";
import { episodePageCanvas, lockedMessage } from "../src/viewer";

/**
 * Commenting on a published episode, from both sides of the one rule that
 * cannot be read off the screen: a comment staff removed keeps rendering to its
 * author, unchanged, and is gone for everyone else.
 *
 * The removal is written straight to Postgres. What staff do is asserted from
 * the console by `admin.comment-moderation.spec.ts`; here the removal is only
 * the precondition, and this tenant publishes comments immediately, so the
 * database is the shortest way to reach the state the reader-side rules are
 * about.
 */

const episodeUrl = `${WEB_STOREFRONT_EPISODE_COMMENTS_BASE_URL}${storefrontPath(EPISODE_COMMENTS_PATH)}`;

/** Remove one comment the way staff moderation will. */
const hideComment = (body: string): void => {
  runSql(`
    UPDATE episode_comments
    SET status = 'hidden',
        hidden_at = NOW(),
        hidden_reason = 'staff',
        updated_at = NOW()
    WHERE episode_id = ${quoteSqlLiteral(EPISODE_COMMENTS_EPISODE.id)}::uuid
      AND body = ${quoteSqlLiteral(body)};
  `);
};

/** Report one comment from the dialog, the way a reader does. */
const reportComment = async (page: Page, body: string): Promise<void> => {
  await page
    .getByRole("listitem")
    .filter({ hasText: body })
    .getByRole("button", { name: /^Report the comment/u })
    .click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: "Spoilers" }).click();
  await dialog.getByRole("button", { name: "Send report" }).click();

  await expect(
    page.getByText("Thank you. Your report has been sent to the moderators.")
  ).toBeVisible();
};

/** The counter the removal threshold reads, as the database holds it. */
const openReportCount = (body: string): string =>
  querySql(`
    SELECT open_report_count
    FROM episode_comments
    WHERE episode_id = ${quoteSqlLiteral(EPISODE_COMMENTS_EPISODE.id)}::uuid
      AND body = ${quoteSqlLiteral(body)};
  `).trim();

const storedReports = (body: string): string =>
  querySql(`
    SELECT count(*)
    FROM episode_comment_reports r
    JOIN episode_comments c ON c.id = r.comment_id
    WHERE c.episode_id = ${quoteSqlLiteral(EPISODE_COMMENTS_EPISODE.id)}::uuid
      AND c.body = ${quoteSqlLiteral(body)};
  `).trim();

/**
 * Read the episode page again and again until the comment list catches up.
 *
 * Revalidation marks a `"use cache"` entry stale rather than dropping it, so
 * the request right after it is still answered from the old copy. Waiting on a
 * single navigation would be waiting on a page that can never change.
 */
const pollEpisodePage = <T>(page: Page, read: () => Promise<T>) =>
  expect.poll(
    async () => {
      await page.goto(episodeUrl);
      await openComments(page);

      return await read();
    },
    {
      message: "the comment list never caught up with the database",
      timeout: 30_000,
    }
  );

/**
 * Empty the list and tell web-storefront about it.
 *
 * The scenario file deletes the comments a previous run wrote, which is a
 * write the app never saw: without the tag the cached public list would still
 * be serving that run's comments to this one.
 *
 * It also describes the episode's pages, and the reader has to turn past the
 * last of them to reach the comments at all, so the fixtures behind those rows
 * are uploaded here rather than by `pnpm setup:e2e:db`: seeding this tenant for the
 * whole stack would put it in the tenant list the platform baseline
 * photographs.
 */
const resetComments = async (): Promise<void> => {
  applyScenarioSql(EPISODE_COMMENTS_SCENARIO);
  uploadEpisodePages(EPISODE_COMMENTS_EPISODE.publicId);
  await revalidateStorefrontTags([
    episodeCommentsTag(
      EPISODE_COMMENTS_TENANT.id,
      EPISODE_COMMENTS_EPISODE.publicId
    ),
  ]);
};

// The suite posts, removes, and deletes comments on one episode, so its tests
// have to run in order rather than beside each other.
test.describe.configure({ mode: "serial" });

test.describe("web-storefront episode comments", () => {
  test.beforeAll(async () => {
    await resetComments();
  });

  test.afterAll(async () => {
    await resetComments();
  });

  test("a reader who has not turned the last page is offered no comments at all", async ({
    page,
  }) => {
    await page.goto(episodeUrl);
    // The viewer draws its pages in the browser, so a drawn first page is what
    // says it has rendered and the missing control is an answer.
    await expect(
      episodePageCanvas(page, EPISODE_COMMENTS_EPISODE.title, 1)
    ).toHaveAttribute("data-page-status", "loaded");

    // A comment is about the ending, so nothing on the way to it may carry one.
    await expect(commentsTrigger(page)).toHaveCount(0);
  });

  test("a signed-out reader is invited to sign in instead of being shown a form", async ({
    page,
  }) => {
    await page.goto(episodeUrl);
    await openComments(page);

    await expect(page.getByText("Sign in to leave a comment.")).toBeVisible();
    await expect(commentBox(page)).toHaveCount(0);
  });

  test("a signed-in reader posts a comment and finds it in the list", async ({
    page,
  }) => {
    const body = uniqueCommentBody("This episode landed the ending perfectly.");
    await signInAsMember(
      page,
      EPISODE_COMMENTS_AUTHOR,
      EPISODE_COMMENTS_PATH,
      WEB_STOREFRONT_EPISODE_COMMENTS_BASE_URL
    );
    await pollEpisodePage(page, () =>
      page.getByText("No comments yet. Be the first to post one.").count()
    ).toBe(1);

    await postComment(page, body);

    await expect(page.getByText("Your comment has been posted.")).toBeVisible();
    const comment = page.getByRole("listitem").filter({ hasText: body });
    await expect(comment).toBeVisible();
    await expect(comment.getByText(EPISODE_COMMENTS_AUTHOR.name)).toBeVisible();
    // The tenant publishes immediately, so nothing may say the comment is
    // waiting for anyone.
    await expect(page.getByText("Awaiting approval")).toHaveCount(0);
  });

  test("a comment removed by staff stays with its author and leaves every other reader's page", async ({
    browser,
    page,
  }) => {
    const body = uniqueCommentBody("A comment the moderators will take down.");
    await signInAsMember(
      page,
      EPISODE_COMMENTS_AUTHOR,
      EPISODE_COMMENTS_PATH,
      WEB_STOREFRONT_EPISODE_COMMENTS_BASE_URL
    );
    await page.goto(episodeUrl);
    await postComment(page, body);
    await expect(page.getByText("Your comment has been posted.")).toBeVisible();

    hideComment(body);
    await revalidateStorefrontTags([
      episodeCommentsTag(
        EPISODE_COMMENTS_TENANT.id,
        EPISODE_COMMENTS_EPISODE.publicId
      ),
    ]);

    const readerContext = await browser.newContext();
    const readerPage = await readerContext.newPage();

    try {
      await signInAsMember(
        readerPage,
        EPISODE_COMMENTS_READER,
        EPISODE_COMMENTS_PATH,
        WEB_STOREFRONT_EPISODE_COMMENTS_BASE_URL
      );
      await pollEpisodePage(readerPage, () =>
        readerPage.getByText(body).count()
      ).toBe(0);
    } finally {
      await readerContext.close();
    }

    // The author's own read is uncached, so the comment is back on their page
    // the moment they reload — with nothing on it saying it was removed.
    await page.goto(episodeUrl);
    await openComments(page);
    const comment = page.getByRole("listitem").filter({ hasText: body });
    await expect(comment).toBeVisible();
    await expect(comment.getByText("Awaiting approval")).toHaveCount(0);
  });

  test("the author deletes a comment and it leaves their own page too", async ({
    page,
  }) => {
    const body = uniqueCommentBody(
      "A comment its author will think better of."
    );

    await signInAsMember(
      page,
      EPISODE_COMMENTS_AUTHOR,
      EPISODE_COMMENTS_PATH,
      WEB_STOREFRONT_EPISODE_COMMENTS_BASE_URL
    );
    await page.goto(episodeUrl);
    await postComment(page, body);
    await expect(page.getByText("Your comment has been posted.")).toBeVisible();

    const comment = page.getByRole("listitem").filter({ hasText: body });
    await comment
      .getByRole("button", { name: /^Delete your comment/u })
      .click();

    // The row goes rather than the button: the Action re-renders the section
    // without the comment, so the control and the message beside it leave with
    // it.
    await expect(comment).toHaveCount(0);
    // The comment was published the moment it was posted, so the cached public
    // list holds it too. Poll for the reload, the way the reader-side
    // assertion above does.
    await pollEpisodePage(page, () => page.getByText(body).count()).toBe(0);
  });

  test("a reader is offered no deletion of another reader's comment", async ({
    browser,
    page,
  }) => {
    const body = uniqueCommentBody("A comment only its author may delete.");
    await signInAsMember(
      page,
      EPISODE_COMMENTS_AUTHOR,
      EPISODE_COMMENTS_PATH,
      WEB_STOREFRONT_EPISODE_COMMENTS_BASE_URL
    );
    await page.goto(episodeUrl);
    await postComment(page, body);
    await expect(page.getByText("Your comment has been posted.")).toBeVisible();

    const readerContext = await browser.newContext();
    const readerPage = await readerContext.newPage();

    try {
      await signInAsMember(
        readerPage,
        EPISODE_COMMENTS_READER,
        EPISODE_COMMENTS_PATH,
        WEB_STOREFRONT_EPISODE_COMMENTS_BASE_URL
      );
      await pollEpisodePage(readerPage, () =>
        readerPage.getByText(body).count()
      ).toBe(1);

      const comment = readerPage
        .getByRole("listitem")
        .filter({ hasText: body });

      // The report control is there, so the row's controls have rendered and
      // the missing deletion is an answer rather than a row still loading.
      await expect(
        comment.getByRole("button", { name: /^Report the comment/u })
      ).toBeVisible();
      await expect(
        comment.getByRole("button", { name: /^Delete/u })
      ).toHaveCount(0);
    } finally {
      await readerContext.close();
    }
  });

  test("a reader who has not bought a paid episode is offered no comment form on it", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      EPISODE_COMMENTS_READER,
      EPISODE_COMMENTS_PAID_PATH,
      WEB_STOREFRONT_EPISODE_COMMENTS_BASE_URL
    );

    // The gate stands where the episode's pages would be, and the comments
    // are what follows the last of those pages.
    await expect(lockedMessage(page)).toBeVisible();
    await expect(commentsTrigger(page)).toHaveCount(0);
    await expect(commentBox(page)).toHaveCount(0);
  });

  test("a reader reports another reader's comment once, however many times they send it", async ({
    browser,
    page,
  }) => {
    const body = uniqueCommentBody("A comment another reader will report.");
    await signInAsMember(
      page,
      EPISODE_COMMENTS_AUTHOR,
      EPISODE_COMMENTS_PATH,
      WEB_STOREFRONT_EPISODE_COMMENTS_BASE_URL
    );
    await page.goto(episodeUrl);
    await postComment(page, body);
    await expect(page.getByText("Your comment has been posted.")).toBeVisible();
    // The author has a deletion for their own comment instead.
    await expect(
      page.getByRole("button", { name: /^Report the comment/u })
    ).toHaveCount(0);

    const readerContext = await browser.newContext();
    const readerPage = await readerContext.newPage();

    try {
      await signInAsMember(
        readerPage,
        EPISODE_COMMENTS_READER,
        EPISODE_COMMENTS_PATH,
        WEB_STOREFRONT_EPISODE_COMMENTS_BASE_URL
      );
      await pollEpisodePage(readerPage, () =>
        readerPage.getByText(body).count()
      ).toBe(1);

      await reportComment(readerPage, body);
      expect(openReportCount(body)).toBe("1");

      // Sending it again is answered the same way and adds nothing: what the
      // platform has since done about the earlier report is not something a
      // second submission may reveal.
      await readerPage.goto(episodeUrl);
      await openComments(readerPage);
      await reportComment(readerPage, body);
      expect(openReportCount(body)).toBe("1");
      expect(storedReports(body)).toBe("1");
    } finally {
      await readerContext.close();
    }
  });
});
