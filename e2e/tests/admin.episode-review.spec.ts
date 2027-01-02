import type { Browser, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  addEpisodePageViaUi,
  episodeFormFields,
  fillPublishAt,
  signInAsAdmin,
} from "../src/admin";
import { applyScenarioSql } from "../src/db";
import { fillField } from "../src/forms";
import {
  episodeStatusInDb,
  nudgeScheduledEpisodeReady,
  waitForPublishEpisodesPass,
  waitUntilEpisodePublishedInDb,
} from "../src/publish";
import { revalidateConsoleTenant } from "../src/revalidate";
import { SEED_TENANT_TIME_ZONE } from "../src/scenarios/admin-publish";
import {
  EPISODE_REVIEW_ADMIN,
  EPISODE_REVIEW_AUDITOR,
  EPISODE_REVIEW_CATALOG,
  EPISODE_REVIEW_EDITOR,
  EPISODE_REVIEW_SCENARIO,
  EPISODE_REVIEW_TENANT,
} from "../src/scenarios/episode-review";
import { adminUrl, WEB_ADMIN_EPISODE_REVIEW_BASE_URL } from "../src/urls";

const episodePath = `/series/${EPISODE_REVIEW_CATALOG.seriesPublicId}/episodes/${EPISODE_REVIEW_CATALOG.episodePublicId}`;

const RETURN_COMMENT =
  "Page 3 is upside down. Turn it before submitting again.";

/** A browser of its own for one member of staff, signed in on the episode. */
const signedInPage = async (
  browser: Browser,
  credentials: { email: string; password: string }
): Promise<Page> => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInAsAdmin(
    page,
    credentials,
    episodePath,
    WEB_ADMIN_EPISODE_REVIEW_BASE_URL
  );

  return page;
};

/** The episode's Review section, once it has streamed in. */
const reviewSection = (page: Page) =>
  page.locator("section", {
    has: page.getByRole("heading", { exact: true, name: "Review" }),
  });

/** Opens the episode and waits for its Publishing settings to arrive. */
const openEpisode = async (page: Page): Promise<void> => {
  await page.goto(adminUrl(episodePath, WEB_ADMIN_EPISODE_REVIEW_BASE_URL));
  await expect(
    page.getByRole("button", { name: "Update publication date and time" })
  ).toBeVisible();
};

/** Saves a publication time from the episode's Publishing settings. */
const schedule = async (
  page: Page,
  publishAt: Temporal.Instant
): Promise<void> => {
  await fillPublishAt(page, publishAt);
  await page
    .getByRole("button", { name: "Update publication date and time" })
    .click();
  await expect(
    page.getByText("Publication date and time updated.")
  ).toBeVisible();
};

/** Approves the episode the page is on, with no comment. */
const approve = async (page: Page): Promise<void> => {
  await page.getByRole("button", { exact: true, name: "Approve" }).click();
  await expect(page.getByText("Episode approved.")).toBeVisible();
};

/**
 * Opens the calendar on the month the episode is scheduled in and returns its
 * entry.
 */
const openCalendarEntry = async (page: Page, publishAt: Temporal.Instant) => {
  const month = publishAt
    .toZonedDateTimeISO(SEED_TENANT_TIME_ZONE)
    .toPlainDate()
    .toPlainYearMonth();

  await page.goto(
    adminUrl(`/calendar?month=${month}`, WEB_ADMIN_EPISODE_REVIEW_BASE_URL)
  );

  return page
    .getByRole("main")
    .getByRole("link", { name: EPISODE_REVIEW_CATALOG.episodeTitle });
};

/** The episode's row on the screen of the episodes waiting for review. */
const waitingRow = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("row")
    .filter({ hasText: EPISODE_REVIEW_CATALOG.episodeTitle });

/**
 * Waits for the worker to file a notification about the episode in the bell of
 * whoever the page is signed in as.
 */
const expectNotification = async (
  page: Page,
  title: string,
  outcome: string
): Promise<void> => {
  const { episodeTitle, seriesTitle } = EPISODE_REVIEW_CATALOG;

  await expect(async () => {
    await page.goto(
      adminUrl("/notifications", WEB_ADMIN_EPISODE_REVIEW_BASE_URL)
    );
    await expect(
      page
        .getByRole("row")
        .filter({ hasText: title })
        .getByText(`“${episodeTitle}” (${seriesTitle}) ${outcome}`)
    ).toBeVisible({ timeout: 5000 });
  }).toPass({ timeout: 45_000 });
};

/**
 * The tenant admin turns on Require review before publishing under Settings.
 * The scenario turned it off behind the console, whose first page after that
 * can still show it on, as the test before left it.
 */
const turnReviewOn = async (admin: Page): Promise<void> => {
  const required = admin.getByRole("checkbox", {
    name: "Require review before publishing",
  });

  await expect(async () => {
    await admin.goto(adminUrl("/settings", WEB_ADMIN_EPISODE_REVIEW_BASE_URL));
    await expect(required).toHaveAttribute("aria-checked", "false", {
      timeout: 5000,
    });
  }).toPass({ timeout: 30_000 });
  await required.click();
  await admin.getByRole("button", { name: "Save the review setting" }).click();
  await admin
    .getByRole("alertdialog")
    .getByRole("button", { name: "Save and require review" })
    .click();
  await expect(admin.getByText("The review setting was saved.")).toBeVisible();
};

/**
 * A tenant that requires review, from the setting to an approval: the editor
 * schedules a draft, which submits it, the tenant admin returns it with a
 * comment, the editor reads the comment and submits it again, and the tenant
 * admin approves it. Whoever has to act next, or learn of an approval, finds
 * a notification in the console. The auditor reads every round and is offered no control;
 * what a role is refused when it sends a write it is not offered is
 * `admin.tenant-roles.spec.ts`.
 */
test.describe("episode review in the console", () => {
  test.beforeAll(async () => {
    applyScenarioSql(EPISODE_REVIEW_SCENARIO);
    await revalidateConsoleTenant(EPISODE_REVIEW_TENANT);
  });

  test("takes an episode through a return and an approval", async ({
    browser,
  }) => {
    test.setTimeout(180_000);

    const admin = await signedInPage(browser, EPISODE_REVIEW_ADMIN);
    const editor = await signedInPage(browser, EPISODE_REVIEW_EDITOR);

    // Review off: the episode screen is what it has always been. The note
    // sits in the same section as the button, so it has had its answer.
    await openEpisode(admin);
    await expect(admin.getByText(/This tenant requires review/u)).toHaveCount(
      0
    );
    await expect(
      admin.getByRole("button", { name: "Submit for review" })
    ).toHaveCount(0);

    // Nor is there a list of what waits for it. The first page after the
    // scenario can still show what the run before left, as in `turnReviewOn`.
    await expect(async () => {
      await admin.goto(
        adminUrl("/episodes-in-review", WEB_ADMIN_EPISODE_REVIEW_BASE_URL)
      );
      await expect(
        admin.getByRole("heading", { name: "Page not found" })
      ).toBeVisible({ timeout: 5000 });
    }).toPass({ timeout: 30_000 });

    // The tenant admin turns review on.
    await turnReviewOn(admin);

    // The editor saves a time, which submits the draft rather than
    // scheduling it on its own.
    await openEpisode(editor);
    await expect(
      editor.getByText(/This tenant requires review/u)
    ).toBeVisible();
    const publishAt = Temporal.Now.instant().add({ hours: 24 * 30 });
    await schedule(editor, publishAt);
    await expect(
      reviewSection(editor).getByText(/^Submitted by Review Editor on /u)
    ).toBeVisible();
    await expect(
      reviewSection(editor).getByText("Waiting for a Tenant admin's decision.")
    ).toBeVisible();
    // Deciding is a Tenant admin's alone.
    await expect(
      editor.getByRole("button", { exact: true, name: "Approve" })
    ).toHaveCount(0);

    // The tenant admin is told that it waits for them, and by whom.
    await expectNotification(
      admin,
      "An episode is waiting for review",
      "was submitted for review by Review Editor."
    );

    // The list and the Dashboard mark the episode as waiting.
    await editor.goto(
      adminUrl(
        `/series/${EPISODE_REVIEW_CATALOG.seriesPublicId}/episodes`,
        WEB_ADMIN_EPISODE_REVIEW_BASE_URL
      )
    );

    const row = editor
      .getByRole("listitem")
      .filter({ hasText: EPISODE_REVIEW_CATALOG.episodeTitle });

    await expect(row.getByText("In review", { exact: true })).toBeVisible();

    await admin.goto(adminUrl("/", WEB_ADMIN_EPISODE_REVIEW_BASE_URL));

    const queued = admin
      .getByRole("row")
      .filter({ hasText: EPISODE_REVIEW_CATALOG.episodeTitle });

    await expect(queued.getByText("In review", { exact: true })).toBeVisible();

    // The Dashboard's figure opens the list of what waits, with who submitted
    // each episode.
    await admin
      .getByRole("link", { exact: true, name: "Waiting for review" })
      .click();
    await expect(admin).toHaveURL(
      adminUrl("/episodes-in-review", WEB_ADMIN_EPISODE_REVIEW_BASE_URL)
    );
    await expect(
      waitingRow(admin).getByRole("cell", {
        exact: true,
        name: EPISODE_REVIEW_EDITOR.name,
      })
    ).toBeVisible();
    await expect(
      waitingRow(admin).getByText("Returned before", { exact: true })
    ).toHaveCount(0);

    // So does the calendar, beside the schedule.
    const waiting = await openCalendarEntry(editor, publishAt);
    await expect(waiting).toContainText("Scheduled");
    await expect(waiting).toContainText("In review");

    // Its row leads to the episode, where a return has to say what to fix.
    await waitingRow(admin)
      .getByRole("link", {
        exact: true,
        name: EPISODE_REVIEW_CATALOG.episodeTitle,
      })
      .click();
    await expect(admin).toHaveURL(
      adminUrl(episodePath, WEB_ADMIN_EPISODE_REVIEW_BASE_URL)
    );
    await admin.getByRole("button", { exact: true, name: "Return" }).click();
    await expect(
      admin.getByText("Write what to fix before returning the episode.").first()
    ).toBeVisible();

    await fillField(
      admin.getByRole("textbox", { name: "Comment" }),
      RETURN_COMMENT
    );
    await admin.getByRole("button", { exact: true, name: "Return" }).click();
    await expect(admin.getByText("Episode returned.")).toBeVisible();
    await expect(
      reviewSection(admin).getByText(/^Returned by Review Admin on /u)
    ).toBeVisible();
    await expect(await openCalendarEntry(editor, publishAt)).toContainText(
      "Returned"
    );

    // The editor reads the comment and submits the episode again, without
    // moving its time.
    await openEpisode(editor);
    await expect(reviewSection(editor).getByText(RETURN_COMMENT)).toBeVisible();
    await editor.getByRole("button", { name: "Submit for review" }).click();
    await expect(editor.getByText("Submitted for review.")).toBeVisible();
    await expect(
      editor.getByRole("button", { name: "Submit for review" })
    ).toHaveCount(0);
    await expect(
      reviewSection(editor).getByText("Waiting for a Tenant admin's decision.")
    ).toBeVisible();

    // It is back on the list, marked as one that was returned, for every
    // member of the staff to read.
    const auditor = await signedInPage(browser, EPISODE_REVIEW_AUDITOR);
    await auditor.goto(
      adminUrl("/episodes-in-review", WEB_ADMIN_EPISODE_REVIEW_BASE_URL)
    );
    await expect(
      waitingRow(auditor).getByText("Returned before", { exact: true })
    ).toBeVisible();

    // The tenant admin approves it, with no comment.
    await openEpisode(admin);
    await approve(admin);
    await expect(
      reviewSection(admin).getByText(/^Approved by Review Admin on /u)
    ).toBeVisible();
    await expect(
      admin.getByRole("button", { exact: true, name: "Approve" })
    ).toHaveCount(0);

    const approved = await openCalendarEntry(editor, publishAt);
    await expect(approved).toContainText("Scheduled");
    await expect(approved).toContainText("Approved");

    // The editor is told that it was approved.
    await expectNotification(
      editor,
      "An episode was approved",
      "was approved."
    );

    // The auditor reads both rounds and the comment, and decides nothing.
    await openEpisode(auditor);
    const auditorReview = reviewSection(auditor);
    await expect(auditorReview.getByRole("listitem")).toHaveCount(2);
    await expect(auditorReview.getByText(RETURN_COMMENT)).toBeVisible();

    await Promise.all(
      ["Approve", "Return", "Submit for review"].map((name) =>
        expect(auditor.getByRole("button", { exact: true, name })).toHaveCount(
          0
        )
      )
    );

    await Promise.all(
      [admin, editor, auditor].map((page) => page.context().close())
    );
  });
});

/**
 * What a save does to an episode's review is said where the save is made: a
 * time on a new episode submits it, and a change to an approved one sends it
 * back. A draft's changes do neither, and answer as they do without review.
 */
test.describe("saves that change where an episode stands in review", () => {
  test.beforeAll(async () => {
    applyScenarioSql(EPISODE_REVIEW_SCENARIO);
    await revalidateConsoleTenant(EPISODE_REVIEW_TENANT);
  });

  test("says that a time submits a new episode, and that a change sends an approved one back", async ({
    browser,
  }) => {
    test.setTimeout(180_000);

    const admin = await signedInPage(browser, EPISODE_REVIEW_ADMIN);
    const editor = await signedInPage(browser, EPISODE_REVIEW_EDITOR);
    const publishAt = Temporal.Now.instant().add({ hours: 24 * 30 });

    const submits = /saving a time submits the episode for review/u;
    const approvedNotice = /^This episode is approved\./u;

    const createUrl = adminUrl(
      `/series/${EPISODE_REVIEW_CATALOG.seriesPublicId}/episodes/new`,
      WEB_ADMIN_EPISODE_REVIEW_BASE_URL
    );

    // Review off: the form says nothing of it. The first page after the
    // scenario can still show what the test before left, as in `turnReviewOn`.
    await expect(async () => {
      await editor.goto(createUrl);
      await expect(
        editor.getByText(/^Leave blank to create as a draft/u)
      ).toBeVisible();
      await expect(editor.getByText(submits)).toHaveCount(0, { timeout: 5000 });
    }).toPass({ timeout: 30_000 });

    await turnReviewOn(admin);

    // A draft's change is answered as ever.
    await openEpisode(editor);
    await expect(editor.getByText(approvedNotice)).toHaveCount(0);
    await fillField(
      episodeFormFields(editor).title,
      EPISODE_REVIEW_CATALOG.episodeTitle
    );
    await editor.getByRole("button", { name: "Update title" }).click();
    await expect(editor.getByText("Title updated.")).toBeVisible();

    // A new episode given a time is submitted by being created.
    await editor.goto(createUrl);
    await expect(editor.getByText(submits)).toBeVisible();
    await fillField(episodeFormFields(editor).title, "Review Episode 001-03");
    await fillPublishAt(editor, publishAt);
    await editor
      .getByRole("button", { exact: true, name: "Create episode" })
      .click();
    await expect(
      editor.getByText("Episode created and submitted for review.")
    ).toBeVisible();
    await expect(
      reviewSection(editor).getByText("Waiting for a Tenant admin's decision.")
    ).toBeVisible();

    const createdUrl = new URL(editor.url());
    createdUrl.search = "";

    await admin.goto(createdUrl.href);
    await approve(admin);

    // The approved episode's screen says what a change does before it is made.
    await editor.goto(createdUrl.href);
    await expect(editor.getByText(approvedNotice)).toBeVisible();
    await fillField(
      episodeFormFields(editor).title,
      "Review Episode 001-03, retitled"
    );
    await editor.getByRole("button", { name: "Update title" }).click();
    await expect(
      editor.getByText(
        "Saved. The episode is in review again and will not be published until a Tenant admin approves it."
      )
    ).toBeVisible();
    await expect(
      reviewSection(editor).getByText("Waiting for a Tenant admin's decision.")
    ).toBeVisible();
    await expect(editor.getByText(approvedNotice)).toHaveCount(0);

    await Promise.all([admin, editor].map((page) => page.context().close()));
  });
});

/**
 * What the review gate is for: the publish job leaves out an episode in review
 * whose time has passed, and publishes an approved one when its time passes.
 */
test.describe("publication of a reviewed episode", () => {
  test.beforeAll(async () => {
    applyScenarioSql(EPISODE_REVIEW_SCENARIO);
    await revalidateConsoleTenant(EPISODE_REVIEW_TENANT);
  });

  test("holds an episode in review past its time and publishes it at its time once approved", async ({
    browser,
  }) => {
    test.setTimeout(180_000);

    const admin = await signedInPage(browser, EPISODE_REVIEW_ADMIN);
    const editor = await signedInPage(browser, EPISODE_REVIEW_EDITOR);
    const { episodePublicId, seriesPublicId } = EPISODE_REVIEW_CATALOG;
    const publishAt = Temporal.Now.instant().add({ hours: 24 * 30 });

    await turnReviewOn(admin);

    // The job leaves out an episode with no pages whatever its review says, so
    // without one the episode would be held for the wrong reason.
    await addEpisodePageViaUi(
      editor,
      seriesPublicId,
      episodePublicId,
      WEB_ADMIN_EPISODE_REVIEW_BASE_URL
    );
    await openEpisode(editor);
    await schedule(editor, publishAt);
    await expect(
      reviewSection(editor).getByText("Waiting for a Tenant admin's decision.")
    ).toBeVisible();

    nudgeScheduledEpisodeReady(episodePublicId);
    await waitForPublishEpisodesPass();
    expect(episodeStatusInDb(episodePublicId)).toBe("scheduled");

    // Approving an episode whose time has passed publishes it there and then,
    // without the job, so the editor moves the time ahead first.
    await openEpisode(editor);
    await schedule(editor, publishAt.add({ hours: 24 }));

    await openEpisode(admin);
    await approve(admin);
    expect(episodeStatusInDb(episodePublicId)).toBe("scheduled");

    nudgeScheduledEpisodeReady(episodePublicId);
    await waitUntilEpisodePublishedInDb(episodePublicId);

    await Promise.all([admin, editor].map((page) => page.context().close()));
  });
});

/**
 * Opens a bulk action of the episode list, reads that it leaves published
 * episodes to the tenant admin, and closes it again.
 */
const expectBulkRefusalNotice = async (
  page: Page,
  action: string
): Promise<void> => {
  const notice = page.getByText(
    /only a Tenant admin can change a published episode/u
  );

  await page.getByRole("button", { exact: true, name: action }).click();
  await expect(notice).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(notice).toHaveCount(0);
};

/**
 * A published episode is not reviewed again, so while the tenant requires
 * review the changes that would send an approved one back to review are a
 * Tenant admin's. The editor is told so on the episode's edit screen and in
 * the series' bulk credit edit before sending anything, and the tenant admin,
 * like the editor on a draft, sees the screen as it always was. The series' free
 * rules reach its published episodes, so they are held the same way.
 */
test.describe("a published episode while review is required", () => {
  test.beforeAll(async () => {
    applyScenarioSql(EPISODE_REVIEW_SCENARIO);
    await revalidateConsoleTenant(EPISODE_REVIEW_TENANT);
  });

  test("leaves its changes to the tenant admin and tells the editor so", async ({
    browser,
  }) => {
    test.setTimeout(120_000);

    const admin = await signedInPage(browser, EPISODE_REVIEW_ADMIN);
    const editor = await signedInPage(browser, EPISODE_REVIEW_EDITOR);
    const publishedPath = `/series/${EPISODE_REVIEW_CATALOG.seriesPublicId}/episodes/${EPISODE_REVIEW_CATALOG.publishedEpisodePublicId}`;
    const notice = /only a Tenant admin can change its pages, title, price/u;

    await turnReviewOn(admin);

    // The editor finds the changes disabled under a note saying who makes
    // them and how to get them back, and Publishing settings left open.
    await editor.goto(
      adminUrl(publishedPath, WEB_ADMIN_EPISODE_REVIEW_BASE_URL)
    );
    await expect(editor.getByText(notice)).toBeVisible();
    await expect(editor.getByRole("textbox", { name: "Title" })).toBeDisabled();
    await Promise.all(
      [
        "Update price and reading period",
        "Add free reading period",
        "Add campaign price",
      ].map((name) =>
        expect(editor.getByRole("button", { name })).toBeDisabled()
      )
    );
    await expect(
      editor.getByRole("button", { name: "Update publication date and time" })
    ).toBeEnabled();

    // The tenant admin changes them as before.
    await admin.goto(
      adminUrl(publishedPath, WEB_ADMIN_EPISODE_REVIEW_BASE_URL)
    );
    await expect(admin.getByRole("textbox", { name: "Title" })).toBeEnabled();
    await Promise.all(
      [
        "Update price and reading period",
        "Add free reading period",
        "Add campaign price",
      ].map((name) => expect(admin.getByRole("button", { name })).toBeEnabled())
    );
    await expect(admin.getByText(notice)).toHaveCount(0);

    // A draft is the editor's to change.
    await openEpisode(editor);
    await expect(editor.getByRole("textbox", { name: "Title" })).toBeEnabled();
    await expect(editor.getByText(notice)).toHaveCount(0);

    // The series' free-reading rules open published episodes, so they are the
    // tenant admin's too.
    const seriesUrl = adminUrl(
      `/series/${EPISODE_REVIEW_CATALOG.seriesPublicId}`,
      WEB_ADMIN_EPISODE_REVIEW_BASE_URL
    );

    const rules = [
      "Save free-if-you-wait settings",
      "Save free-after settings",
    ];

    await editor.goto(seriesUrl);
    await expect(
      editor.getByText(/only a Tenant admin can change Free if you wait/u)
    ).toBeVisible();
    await Promise.all(
      rules.map((name) =>
        expect(editor.getByRole("button", { name })).toBeDisabled()
      )
    );
    await admin.goto(seriesUrl);
    await Promise.all(
      rules.map((name) =>
        expect(admin.getByRole("button", { name })).toBeEnabled()
      )
    );

    // The bulk credit edit marks the published episode, and holds back a
    // selection that holds it.
    await editor.goto(
      adminUrl(
        `/series/${EPISODE_REVIEW_CATALOG.seriesPublicId}/episodes`,
        WEB_ADMIN_EPISODE_REVIEW_BASE_URL
      )
    );

    // The bulk periods and campaign prices say what they refuse up front.
    await expectBulkRefusalNotice(editor, "Free reading period");
    await expectBulkRefusalNotice(editor, "Campaign price");

    await editor.getByRole("button", { exact: true, name: "Credits" }).click();

    const dialog = editor.getByRole("dialog", {
      name: "Edit credits on selected episodes",
    });

    await dialog
      .getByRole("checkbox", {
        name: `${EPISODE_REVIEW_CATALOG.publishedEpisodeTitle} (${EPISODE_REVIEW_CATALOG.publishedEpisodePublicId}) Published`,
      })
      .click();
    await expect(
      dialog.getByText(
        "The selection includes a published episode, and while the tenant requires review only a Tenant admin can change the credits of a published episode. Leave published episodes out of the selection, or ask a Tenant admin."
      )
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { exact: true, name: "Apply" })
    ).toBeDisabled();

    await Promise.all([admin, editor].map((page) => page.context().close()));
  });
});
