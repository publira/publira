import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import {
  openComments,
  postComment,
  turnTowardComments,
  uniqueCommentBody,
} from "../src/comments";
import { applyScenarioSql } from "../src/db";
import { uploadEpisodePages } from "../src/episode-pages";
import { fillField } from "../src/forms";
import {
  episodeCommentsTag,
  revalidateStorefrontTags,
  tenantSiteTag,
  revalidateConsoleTenant,
} from "../src/revalidate";
import {
  COMMENT_MODERATION_ADMIN,
  COMMENT_MODERATION_EPISODE,
  COMMENT_MODERATION_MEMBER,
  COMMENT_MODERATION_PATH,
  COMMENT_MODERATION_REPORTER,
  COMMENT_MODERATION_SCENARIO,
  COMMENT_MODERATION_TENANT,
} from "../src/scenarios/comment-moderation";
import { SEED_MEMBER } from "../src/scenarios/seed-users";
import { signInAsMember } from "../src/storefront";
import {
  storefrontPath,
  WEB_ADMIN_COMMENT_MODERATION_BASE_URL,
  WEB_STOREFRONT_COMMENT_MODERATION_BASE_URL,
} from "../src/urls";

/**
 * Moderating comments from the console, on a tenant that holds every comment
 * for approval.
 *
 * The whole round trip goes through the product: a reader posts from the site,
 * an administrator acts from `/comments`, and the result is read back off the
 * public page. Nothing here writes to Postgres except the scenario seed that
 * empties the queue between runs.
 */

const episodeUrl = `${WEB_STOREFRONT_COMMENT_MODERATION_BASE_URL}${storefrontPath(COMMENT_MODERATION_PATH)}`;

/** Choose one mode on the settings card and submit it. */
const saveCommentMode = async (page: Page, option: string): Promise<void> => {
  await page.getByRole("radio", { exact: true, name: option }).click();
  await page.getByRole("button", { name: "Save the comment settings" }).click();
};

/** The console row for one comment, found by the text of the comment itself. */
const consoleRow = (page: Page, body: string) =>
  page.getByRole("row").filter({ hasText: body });

/**
 * The report queue's row for one comment.
 *
 * Both lists on `/comments` carry the comment's text, so the row is narrowed
 * by the sentence only a report has: who sent it and when.
 */
const reportRow = (page: Page, body: string) =>
  page
    .getByRole("row")
    .filter({ hasText: body })
    .filter({ hasText: "Reported by" });

/** The comment list's own row, which is the same page's other table. */
const commentListRow = (page: Page, body: string) =>
  page
    .getByRole("row")
    .filter({ hasText: body })
    .filter({ hasNotText: "Reported by" });

/** Report one comment from the reader's dialog, the way a reader does. */
const reportComment = async (page: Page, body: string): Promise<void> => {
  await page
    .getByRole("listitem")
    .filter({ hasText: body })
    .getByRole("button", { name: /^Report the comment/u })
    .click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: "Spam or advertising" }).click();
  await fillField(
    dialog.getByRole("textbox", { name: "Anything to add" }),
    "Links to a shop."
  );
  await dialog.getByRole("button", { name: "Send report" }).click();

  await expect(
    page.getByText("Thank you. Your report has been sent to the moderators.")
  ).toBeVisible();
};

/**
 * One open confirmation dialog, named by its title.
 *
 * The name is not decoration: a toast is a `role="dialog"` too, so a bare
 * `getByRole("dialog")` matches the success toast of the previous action as
 * well as the popup this step opened.
 */
const openDialog = (page: Page, title: string) =>
  page.getByRole("dialog", { name: title });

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
      message: "the public comment list never caught up with the console",
      timeout: 30_000,
    }
  );

/**
 * Whether this load of the episode offers commenting.
 *
 * The section is the page after the last page, so the answer is read by turning
 * to the end rather than by looking at the page the episode opens on. A series
 * with commenting off simply ends on its last page, which is what the `false`
 * means.
 */
const commentsSectionCountAfterStream = async (page: Page): Promise<number> => {
  await page.goto(episodeUrl);

  return (await turnTowardComments(page)) ? 1 : 0;
};

/**
 * Read the episode page again and again until the comment section itself comes
 * or goes. Separate from {@link pollEpisodePage}, which waits for that section
 * before it reads: here the section's absence is the answer.
 */
const pollCommentsSection = (page: Page) =>
  expect.poll(() => commentsSectionCountAfterStream(page), {
    message: "the episode page never caught up with the saved comment mode",
    timeout: 30_000,
  });

/**
 * Put the tenant back the way the suite needs it and tell web-storefront about
 * it.
 *
 * The scenario file deletes the comments a previous run wrote and writes the
 * tenant's comment mode back to `approval_required`, both of them writes no app
 * saw: without the tags the cached public list would still be serving that
 * run's approved comments, and the site chrome would still be carrying the mode
 * the last run left behind.
 *
 * It also describes the episode's pages, and the reader has to turn past the
 * last of them to reach the comment box, so the fixtures behind those rows are
 * uploaded here rather than by `pnpm setup:e2e:db`: seeding this tenant for the whole
 * stack would put it in the tenant list the platform baseline photographs.
 */
const resetComments = async (): Promise<void> => {
  applyScenarioSql(COMMENT_MODERATION_SCENARIO);
  uploadEpisodePages(COMMENT_MODERATION_EPISODE.publicId);
  await revalidateConsoleTenant(COMMENT_MODERATION_TENANT.publicId);
  await revalidateStorefrontTags([
    episodeCommentsTag(
      COMMENT_MODERATION_TENANT.id,
      COMMENT_MODERATION_EPISODE.publicId
    ),
    tenantSiteTag(COMMENT_MODERATION_TENANT.id),
  ]);
};

// The suite works one queue on one episode, so its tests run in order rather
// than beside each other.
test.describe.configure({ mode: "serial" });

test.describe("web-admin comment moderation", () => {
  test.beforeAll(async () => {
    await resetComments();
  });

  test.afterAll(async () => {
    await resetComments();
  });

  test("an approved comment reaches the public episode page", async ({
    browser,
    page,
  }) => {
    const body = uniqueCommentBody(
      "A comment the moderators will let through."
    );

    await signInAsMember(
      page,
      COMMENT_MODERATION_MEMBER,
      COMMENT_MODERATION_PATH,
      WEB_STOREFRONT_COMMENT_MODERATION_BASE_URL
    );
    await postComment(page, body);
    await expect(
      page.getByText(
        "Your comment has been sent for approval. It appears here once a moderator approves it."
      )
    ).toBeVisible();

    const consoleContext = await browser.newContext();
    const consolePage = await consoleContext.newPage();

    try {
      await signInAsAdmin(
        consolePage,
        COMMENT_MODERATION_ADMIN,
        "/comments",
        WEB_ADMIN_COMMENT_MODERATION_BASE_URL
      );

      const row = consoleRow(consolePage, body);
      await expect(row).toBeVisible();
      await expect(row.getByText("Awaiting approval")).toBeVisible();
      await expect(row.getByText(COMMENT_MODERATION_MEMBER.name)).toBeVisible();
      // The episode is a link into the console, so a moderator can read the
      // comment beside what it is about.
      await expect(
        row.getByRole("link", { name: COMMENT_MODERATION_EPISODE.title })
      ).toHaveAttribute(
        "href",
        `/series/${COMMENT_MODERATION_EPISODE.seriesPublicId}/episodes/${COMMENT_MODERATION_EPISODE.publicId}`
      );

      await row.getByRole("button", { exact: true, name: "Approve" }).click();
      await expect(
        consolePage.getByText("The comment was published.")
      ).toBeVisible();
      await expect(
        consoleRow(consolePage, body).getByText("Published")
      ).toBeVisible();
    } finally {
      await consoleContext.close();
    }

    // The approval is what makes the comment public, and the API drops the
    // storefront's cached list for the episode as it lands.
    const readerContext = await browser.newContext();
    const readerPage = await readerContext.newPage();

    try {
      await pollEpisodePage(readerPage, () =>
        readerPage.getByText(body).count()
      ).toBe(1);
    } finally {
      await readerContext.close();
    }
  });

  test("a removed comment leaves the public page and comes back on a restore", async ({
    browser,
    page,
  }) => {
    const body = uniqueCommentBody(
      "A comment the moderators will take down and put back."
    );

    await signInAsMember(
      page,
      COMMENT_MODERATION_MEMBER,
      COMMENT_MODERATION_PATH,
      WEB_STOREFRONT_COMMENT_MODERATION_BASE_URL
    );
    await postComment(page, body);

    const consoleContext = await browser.newContext();
    const consolePage = await consoleContext.newPage();
    const readerContext = await browser.newContext();
    const readerPage = await readerContext.newPage();

    try {
      await signInAsAdmin(
        consolePage,
        COMMENT_MODERATION_ADMIN,
        "/comments",
        WEB_ADMIN_COMMENT_MODERATION_BASE_URL
      );
      await consoleRow(consolePage, body)
        .getByRole("button", { exact: true, name: "Approve" })
        .click();
      await expect(
        consoleRow(consolePage, body).getByText("Published")
      ).toBeVisible();
      await pollEpisodePage(readerPage, () =>
        readerPage.getByText(body).count()
      ).toBe(1);

      await consoleRow(consolePage, body)
        .getByRole("button", { exact: true, name: "Remove" })
        .click();
      const removeDialog = openDialog(consolePage, "Remove this comment?");
      await expect(removeDialog).toBeVisible();
      await removeDialog
        .getByRole("button", { exact: true, name: "Remove" })
        .click();
      await expect(
        consolePage.getByText("The comment was removed.")
      ).toBeVisible();

      const removedRow = consoleRow(consolePage, body);
      await expect(
        removedRow.getByText("Removed by a moderator.")
      ).toBeVisible();
      // A removal is silent, and staff have to be told so they are not caught
      // out by the commenter quoting it back at them.
      await expect(
        removedRow.getByText(
          "The commenter still sees it exactly as they posted it — they are never told about a removal."
        )
      ).toBeVisible();
      await pollEpisodePage(readerPage, () =>
        readerPage.getByText(body).count()
      ).toBe(0);

      await consoleRow(consolePage, body)
        .getByRole("button", { exact: true, name: "Restore" })
        .click();
      await expect(
        consolePage.getByText("The comment was restored.")
      ).toBeVisible();
      await pollEpisodePage(readerPage, () =>
        readerPage.getByText(body).count()
      ).toBe(1);
    } finally {
      await consoleContext.close();
      await readerContext.close();
    }
  });

  test("purging asks for a reason, says it cannot be undone, and removes the row", async ({
    browser,
    page,
  }) => {
    const body = uniqueCommentBody("A comment that has to be gone for good.");
    await signInAsMember(
      page,
      COMMENT_MODERATION_MEMBER,
      COMMENT_MODERATION_PATH,
      WEB_STOREFRONT_COMMENT_MODERATION_BASE_URL
    );
    await postComment(page, body);

    const consoleContext = await browser.newContext();
    const consolePage = await consoleContext.newPage();

    try {
      await signInAsAdmin(
        consolePage,
        COMMENT_MODERATION_ADMIN,
        "/comments",
        WEB_ADMIN_COMMENT_MODERATION_BASE_URL
      );
      await consoleRow(consolePage, body)
        .getByRole("button", { exact: true, name: "Purge" })
        .click();

      const purgeDialog = openDialog(
        consolePage,
        "Purge this comment for good?"
      );

      await expect(purgeDialog).toBeVisible();
      await expect(
        purgeDialog.getByText(/this cannot be undone/u)
      ).toBeVisible();

      // Spaces pass the field's `required` and are refused by the Action,
      // which has to leave the dialog open on what was written.
      const reasonField = purgeDialog.getByRole("textbox", { name: "Reason" });
      await fillField(reasonField, "   ");
      await purgeDialog
        .getByRole("button", { exact: true, name: "Purge" })
        .click();
      await expect(
        purgeDialog.getByText(
          "Write why the comment is being purged. It is the only record left once the row is gone."
        )
      ).toBeVisible();
      await expect(reasonField).toHaveValue("   ");

      await fillField(reasonField, "Personal information in the text.");
      await purgeDialog
        .getByRole("button", { exact: true, name: "Purge" })
        .click();

      await expect(
        consolePage.getByText("The comment was purged.")
      ).toBeVisible();
      await expect(consoleRow(consolePage, body)).toHaveCount(0);
    } finally {
      await consoleContext.close();
    }
  });

  test("a reader's report reaches the console queue and is decided there", async ({
    browser,
    page,
  }) => {
    const body = uniqueCommentBody(
      "A comment another reader will report to the moderators."
    );

    await signInAsMember(
      page,
      COMMENT_MODERATION_MEMBER,
      COMMENT_MODERATION_PATH,
      WEB_STOREFRONT_COMMENT_MODERATION_BASE_URL
    );
    await postComment(page, body);

    const consoleContext = await browser.newContext();
    const consolePage = await consoleContext.newPage();
    const reporterContext = await browser.newContext();
    const reporterPage = await reporterContext.newPage();

    try {
      await signInAsAdmin(
        consolePage,
        COMMENT_MODERATION_ADMIN,
        "/comments",
        WEB_ADMIN_COMMENT_MODERATION_BASE_URL
      );
      // Only a published comment can be reported, so the approval comes first.
      await consoleRow(consolePage, body)
        .getByRole("button", { exact: true, name: "Approve" })
        .click();
      await expect(
        consoleRow(consolePage, body).getByText("Published")
      ).toBeVisible();

      // A reader may not report their own comment, so the report comes from
      // the second member of this tenant.
      await signInAsMember(
        reporterPage,
        COMMENT_MODERATION_REPORTER,
        COMMENT_MODERATION_PATH,
        WEB_STOREFRONT_COMMENT_MODERATION_BASE_URL
      );
      await pollEpisodePage(reporterPage, () =>
        reporterPage.getByText(body).count()
      ).toBe(1);
      await reportComment(reporterPage, body);

      await consolePage.goto(
        `${WEB_ADMIN_COMMENT_MODERATION_BASE_URL}/comments`
      );
      const queued = reportRow(consolePage, body);
      await expect(queued).toBeVisible();
      // The queue carries what the reader said, who they are, and how many
      // reports the comment is still carrying.
      await expect(queued.getByText("Spam or advertising")).toBeVisible();
      await expect(queued.getByText("Links to a shop.")).toBeVisible();
      await expect(
        queued.getByText(
          new RegExp(`Reported by ${COMMENT_MODERATION_REPORTER.name}`, "u")
        )
      ).toBeVisible();
      await expect(queued.getByText("1 report still waiting")).toBeVisible();

      await queued.getByRole("button", { exact: true, name: "Uphold" }).click();
      await expect(
        consolePage.getByText("The report was upheld.")
      ).toBeVisible();
      await expect(
        reportRow(consolePage, body).getByText("Already decided.")
      ).toBeVisible();

      // Agreeing with a report is not the same act as removing what it is
      // about: the comment is where it was, and a reader still reads it.
      await expect(
        commentListRow(consolePage, body).getByText("Published")
      ).toBeVisible();
      await pollEpisodePage(reporterPage, () =>
        reporterPage.getByText(body).count()
      ).toBe(1);
    } finally {
      await consoleContext.close();
      await reporterContext.close();
    }
  });

  test("the commenter opens onto their reader page, and another tenant's reader is not found", async ({
    browser,
    page,
  }) => {
    const body = uniqueCommentBody(
      "A comment the moderators will read beside its author's account."
    );

    await signInAsMember(
      page,
      COMMENT_MODERATION_MEMBER,
      COMMENT_MODERATION_PATH,
      WEB_STOREFRONT_COMMENT_MODERATION_BASE_URL
    );
    await postComment(page, body);

    const consoleContext = await browser.newContext();
    const consolePage = await consoleContext.newPage();

    try {
      await signInAsAdmin(
        consolePage,
        COMMENT_MODERATION_ADMIN,
        "/comments",
        WEB_ADMIN_COMMENT_MODERATION_BASE_URL
      );
      await commentListRow(consolePage, body)
        .getByRole("link", { name: COMMENT_MODERATION_MEMBER.name })
        .click();

      await expect(consolePage).toHaveURL(
        new RegExp(`/readers/${COMMENT_MODERATION_MEMBER.publicId}$`, "u")
      );
      await expect(
        consolePage
          .getByRole("definition")
          .getByText(COMMENT_MODERATION_MEMBER.email)
      ).toBeVisible();
      const row = consoleRow(consolePage, body);
      await expect(row.getByText("Awaiting approval")).toBeVisible();
      await expect(
        row.getByRole("link", { name: COMMENT_MODERATION_EPISODE.title })
      ).toHaveAttribute(
        "href",
        `/series/${COMMENT_MODERATION_EPISODE.seriesPublicId}/episodes/${COMMENT_MODERATION_EPISODE.publicId}`
      );

      // The dev seed's member belongs to the `localhost` tenant, so this
      // console has no reader by that id.
      await consolePage.goto(
        `${WEB_ADMIN_COMMENT_MODERATION_BASE_URL}/readers/${SEED_MEMBER.publicId}`
      );
      await expect(consolePage.getByText("Page not found")).toBeVisible();
      await expect(consolePage.getByText(SEED_MEMBER.email)).toHaveCount(0);
    } finally {
      await consoleContext.close();
    }
  });

  // The setting is the one thing that decides whether the storefront offers
  // commenting at all, so it is measured where a reader would see it rather
  // than by reading the console back.
  test("turning comments off in the settings takes the section off the public page", async ({
    browser,
    page,
  }) => {
    await signInAsAdmin(
      page,
      COMMENT_MODERATION_ADMIN,
      "/settings",
      WEB_ADMIN_COMMENT_MODERATION_BASE_URL
    );

    const readerContext = await browser.newContext();
    const readerPage = await readerContext.newPage();

    try {
      await readerPage.goto(episodeUrl);
      await openComments(readerPage);

      await saveCommentMode(page, "Do not accept comments");
      await expect(
        page.getByText("The comment settings were saved.")
      ).toBeVisible();
      await pollCommentsSection(readerPage).toBe(0);

      // Back to what the rest of the suite runs on. The poll is what says this
      // save landed: both saves report the same sentence, so the message left
      // over from the first one would satisfy an assertion about this one.
      await saveCommentMode(page, "Publish after approval");
      await pollCommentsSection(readerPage).toBe(1);
      await openComments(readerPage);
      await expect(
        readerPage.getByText(
          "A comment appears here once a moderator approves it."
        )
      ).toBeVisible();
    } finally {
      await readerContext.close();
    }
  });
});
