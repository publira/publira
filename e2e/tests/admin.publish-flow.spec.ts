import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  addEpisodePageViaUi,
  createEpisodeViaUi,
  createSeriesViaUi,
  episodeFormFields,
  fillPublishAt,
  formMessage,
  selectOption,
  seriesFormFields,
  signInAsSeedAdmin,
  weekdayCheckbox,
} from "../src/admin";
import { applyScenarioSql, deleteSeriesByPublicIds } from "../src/db";
import { fillField } from "../src/forms";
import {
  nudgeScheduledEpisodeReady,
  waitUntilEpisodePublishedInDb,
} from "../src/publish";
import {
  publishedAtOneHourAgo,
  scheduleAtFiveMinutesFromNow,
  SEED_TENANT_TIME_ZONE,
} from "../src/scenarios/admin-publish";
import {
  MULTI_TENANT_SCENARIO,
  OTHER_TENANT,
} from "../src/scenarios/multi-tenant";
import { uniqueSuffix } from "../src/unique-suffix";
import { adminUrl, storefrontUrl } from "../src/urls";

/**
 * The line under the episode's heading states one time, the publication. A
 * published listing still holds the time it was scheduled for beside it.
 */
const expectOnePublicationTime = async (page: Page): Promise<void> => {
  const dates = page
    .getByRole("main")
    .locator("header")
    .filter({ has: page.getByRole("heading", { level: 1 }) })
    .getByText(/\d{4}, \d{1,2}:\d{2}/u);

  await expect(dates).toHaveText([/^Published /u]);
};

/** How web-storefront writes the time a next episode is scheduled for. */
const scheduledTimeText = (instant: Temporal.Instant): string =>
  new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    timeZone: SEED_TENANT_TIME_ZONE,
    weekday: "short",
  }).format(instant.epochMilliseconds);

/**
 * Admin → admin API → public API → web-storefront publish flow.
 *
 * Login is a prerequisite helper (auth coverage is `admin.auth.spec.ts`). Each test uses a
 * unique title so runs do not depend on leftover rows from a previous suite.
 * Series created during the suite are deleted in `afterEach` so `pnpm test:e2e`
 * against a long-lived stack does not accumulate rows.
 */
test.describe("admin publish flow", () => {
  /** Series public_ids created in the current test; drained by afterEach. */
  let createdSeriesIds: string[] = [];

  test.beforeEach(async ({ page }) => {
    createdSeriesIds = [];
    await signInAsSeedAdmin(page);
  });

  test.afterEach(() => {
    deleteSeriesByPublicIds(createdSeriesIds);
    createdSeriesIds = [];
  });

  const trackSeries = (publicId: string): string => {
    createdSeriesIds.push(publicId);

    return publicId;
  };

  test("creates a draft series and shows the edit back in the console", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const title = `E2E Draft Series ${suffix}`;
    const synopsis = `Draft synopsis ${suffix}`;

    const seriesId = trackSeries(
      await createSeriesViaUi(page, { synopsis, title })
    );

    await expect(page).toHaveURL(new RegExp(`/series/${seriesId}`, "u"));
    const fields = seriesFormFields(page);
    await expect(fields.title).toHaveValue(title);
    await expect(fields.synopsis).toHaveValue(synopsis);
    // Draft: published_at left empty.
    await expect(fields.publishedAt).toHaveValue("");

    const editedTitle = `${title} (edited)`;
    const editedSynopsis = `${synopsis} (edited)`;
    await fillField(fields.title, editedTitle);
    await fillField(fields.synopsis, editedSynopsis);
    await page.getByRole("button", { name: "Update series" }).click();
    // The toast is what says the Action finished. The field values cannot say
    // it — `fill` already put them there, so asserting on them passes while the
    // request is still in flight, and the navigation below would then cancel
    // the save it is meant to read back. FlashToast strips `?updated=1` via a
    // client replace, so the URL cannot say it either.
    await expect(page.getByText("Series updated.")).toBeVisible({
      timeout: 30_000,
    });
    await expect(fields.title).toHaveValue(editedTitle);
    await expect(fields.synopsis).toHaveValue(editedSynopsis);

    // List row reflects the save. The console's own link, not `page.goto`: the
    // list is a `"use cache: private"` read, held in the browser and dropped by
    // a reload, so `page.goto` would read it fresh whatever the Action did.
    // An editor walks back through the sidebar instead, onto whatever entry the
    // router already holds — which is what the Action has to clear.
    await page.getByRole("link", { exact: true, name: "Series" }).click();
    await page.waitForURL((url) => url.pathname === "/series");
    await expect(page.getByText(editedTitle)).toBeVisible();
    // Exact match: the synopsis cell can also contain the word "Draft".
    await expect(
      page
        .locator("tr", { hasText: editedTitle })
        .getByText("Draft", { exact: true })
    ).toBeVisible();
  });

  test("classifies a series and reads the classification back on the form and the list", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const title = `E2E Classified Series ${suffix}`;
    const tagName = `e2e-tag-${suffix}`;

    const seriesId = trackSeries(
      await createSeriesViaUi(page, {
        synopsis: `Classified synopsis ${suffix}`,
        tagName,
        title,
      })
    );

    const fields = seriesFormFields(page);
    await expect(page).toHaveURL(new RegExp(`/series/${seriesId}`, "u"));
    // The tag written on the create form survives the save that redirected
    // here, which is what says `CreateSeries` carried it.
    await expect(
      page.getByRole("listitem").filter({ hasText: tagName })
    ).toBeVisible();

    await selectOption(page, fields.statusSelect, "Completed");
    await selectOption(page, fields.ageRatingSelect, "R15");
    await weekdayCheckbox(page, "Fri").click();

    await page.getByRole("button", { name: "Update series" }).click();
    await expect(page.getByText("Series updated.")).toBeVisible({
      timeout: 30_000,
    });

    // Read back from the API rather than from the controls the click left
    // behind: a reload is what proves the save reached the listing row.
    await page.reload();
    const savedFields = seriesFormFields(page);
    await expect(savedFields.statusSelect).toContainText("Completed");
    await expect(savedFields.ageRatingSelect).toContainText("R15");
    await expect(weekdayCheckbox(page, "Fri")).toBeChecked();
    await expect(
      page.getByRole("listitem").filter({ hasText: tagName })
    ).toBeVisible();

    await page.getByRole("link", { exact: true, name: "Series" }).click();
    await page.waitForURL((url) => url.pathname === "/series");
    const row = page.locator("tr", { hasText: title });
    await expect(row.getByText("Completed", { exact: true })).toBeVisible();
    await expect(row.getByText("R15", { exact: true })).toBeVisible();

    // List filters travel in the URL, so a cursor page remains on the same
    // narrowed list and a reload can reproduce the editor's view.
    await selectOption(
      page,
      page.getByRole("combobox", { name: "Serialization status" }),
      "Completed"
    );
    await selectOption(
      page,
      page.getByRole("combobox", { name: "Age rating" }),
      "R15"
    );
    await page.getByRole("button", { name: "Apply" }).click();
    await page.waitForURL(
      /\/series\?q=&status=completed&age_rating=r15&label_id=$/u
    );
    await expect(page.locator("tr", { hasText: title })).toBeVisible();

    await page.getByRole("link", { name: "Reset" }).click();
    await page.waitForURL((url) => url.pathname === "/series" && !url.search);
  });

  // `comment_mode` is a tenant-wide setting, and a series may state one of its
  // own instead. The form offers the tenant's setting as an option of its own,
  // naming what that setting currently is, so the choice is made from the form
  // rather than from the settings screen.
  test("states a comment mode of its own and reads it back on the form", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const title = `E2E Comment Mode Series ${suffix}`;

    const seriesId = trackSeries(
      await createSeriesViaUi(page, {
        synopsis: `Comment mode synopsis ${suffix}`,
        title,
      })
    );

    await expect(page).toHaveURL(new RegExp(`/series/${seriesId}`, "u"));
    const fields = seriesFormFields(page);
    // A new series states no mode of its own. The seed tenant has never opened
    // its comment settings, so what it follows is "do not accept comments".
    await expect(fields.commentModeSelect).toHaveText(
      "Follow the tenant setting (Do not accept comments)"
    );

    await selectOption(
      page,
      fields.commentModeSelect,
      "Publish after approval"
    );
    await page.getByRole("button", { name: "Update series" }).click();
    await expect(page.getByText("Series updated.")).toBeVisible({
      timeout: 30_000,
    });

    // Read back from the API rather than from the control the click left
    // behind: a reload is what proves the save reached the listing row.
    await page.reload();
    await expect(seriesFormFields(page).commentModeSelect).toHaveText(
      "Publish after approval"
    );
  });

  test("publishing a series makes it visible on the same tenant's web-storefront", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const title = `E2E Published Series ${suffix}`;
    const synopsis = `Published synopsis ${suffix}`;

    // Past wall clock → immediate publish on create.
    const seriesId = trackSeries(
      await createSeriesViaUi(page, {
        publishedAt: publishedAtOneHourAgo(),
        synopsis,
        title,
      })
    );

    const fields = seriesFormFields(page);
    await expect(fields.title).toHaveValue(title);
    await expect(fields.publishedAt).not.toHaveValue("");

    // Brand-new public_id: first storefront request misses cache and hits
    // public API.
    const response = await page.goto(storefrontUrl(`/series/${seriesId}`));
    expect(response?.status(), await page.content()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: title })
    ).toBeVisible();
    await expect(page.getByText(synopsis)).toBeVisible();
  });

  test("finds a series by its title or ID, and opens the right one of two with the same title", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const title = `E2E Same Title ${suffix}`;

    const firstId = trackSeries(
      await createSeriesViaUi(page, { synopsis: `First ${suffix}`, title })
    );

    const secondId = trackSeries(
      await createSeriesViaUi(page, { synopsis: `Second ${suffix}`, title })
    );

    await page.goto(adminUrl("/series"));
    const search = page.getByRole("searchbox", { name: "Title or ID" });
    await fillField(search, suffix.toUpperCase());
    await search.press("Enter");

    const rows = page.getByRole("row").filter({ hasText: title });
    await expect(rows).toHaveCount(2);

    await rows
      .filter({ hasText: firstId })
      .getByRole("link", { name: "Episodes" })
      .click();
    await page.waitForURL(
      (url) => url.pathname === `/series/${firstId}/episodes`
    );

    await page.goto(adminUrl("/series"));
    await fillField(search, secondId);
    await search.press("Enter");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(secondId);

    await fillField(search, `Missing ${suffix}`);
    await search.press("Enter");
    await expect(
      page.getByText("No series match these filters.")
    ).toBeVisible();
  });

  test("enters episodes of one series in a row, each on a form of its own", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();

    const seriesId = trackSeries(
      await createSeriesViaUi(page, {
        synopsis: `Consecutive ${suffix}`,
        title: `E2E Consecutive Parent ${suffix}`,
      })
    );

    await page.goto(adminUrl(`/series/${seriesId}/episodes/new`));
    const fields = episodeFormFields(page);

    const createAndAddAnother = page.getByRole("button", {
      name: "Create and add another",
    });

    const expectFreshForm = async () => {
      await expect(fields.title).toHaveValue("");
      await expect(fields.price).toHaveValue("0");
      await expect(fields.publishAt).toHaveValue("");
    };

    await fillField(fields.title, `Episode 1 ${suffix}`);
    await fillField(fields.price, "120");
    await fillPublishAt(page, scheduleAtFiveMinutesFromNow());
    await createAndAddAnother.click();
    await expect(page.getByText("Episode created.")).toBeVisible();
    await expectFreshForm();

    // A refused save leaves the editor on the episode being entered.
    await fillField(fields.title, `Episode 2 ${suffix}`);
    await fillField(fields.price, "120");
    await fillField(fields.rentalPrice, "150");
    await createAndAddAnother.click();
    await expect(
      formMessage(page).filter({
        hasText: "Rental price must be lower than the price.",
      })
    ).toBeVisible();
    await expect(fields.title).toHaveValue(`Episode 2 ${suffix}`);

    await fillField(fields.rentalPrice, "");
    await createAndAddAnother.click();
    await expectFreshForm();
    await expect(formMessage(page)).toHaveCount(0);

    await fillField(fields.title, `Episode 3 ${suffix}`);
    await fillField(fields.price, "120");
    await page.getByRole("button", { name: "Create episode" }).click();
    await page.waitForURL((url) => !url.pathname.endsWith("/new"));

    // Through the router rather than `page.goto`, which would load the form
    // anew whatever the router keeps of the one just submitted.
    await page.getByRole("link", { name: "Create another episode" }).click();
    await page.waitForURL((url) => url.pathname.endsWith("/episodes/new"));
    await expectFreshForm();

    await page.getByRole("link", { name: "Back to list" }).click();
    await page.waitForURL(
      (url) => url.pathname === `/series/${seriesId}/episodes`
    );
    await expect(page.getByRole("button", { name: /^Reorder /u })).toHaveCount(
      3
    );

    await page.getByRole("link", { exact: true, name: "Create" }).click();
    await page.waitForURL((url) => url.pathname.endsWith("/episodes/new"));
    await expectFreshForm();
  });

  test("submits and schedules an episode, and it reaches web-storefront once published", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const seriesTitle = `E2E Episode Parent ${suffix}`;
    const episodeTitle = `E2E Episode ${suffix}`;

    const seriesId = trackSeries(
      await createSeriesViaUi(page, {
        publishedAt: publishedAtOneHourAgo(),
        synopsis: `Parent series ${suffix}`,
        title: seriesTitle,
      })
    );

    // Schedule far enough ahead for minute-precision datetime-local and slow
    // CI. Nudge scheduled_at into the past after create so the worker fires
    // without waiting out the wall clock.
    const episodeId = await createEpisodeViaUi(page, {
      publishAt: scheduleAtFiveMinutesFromNow(),
      seriesPublicId: seriesId,
      title: episodeTitle,
    });

    await addEpisodePageViaUi(page, seriesId, episodeId);

    // Admin list shows the scheduled listing before the worker runs. The row
    // is addressed by its drag handle: the title is also on the row itself, so
    // the text alone matches twice.
    await page.goto(adminUrl(`/series/${seriesId}/episodes`));
    await expect(
      page.getByRole("button", { exact: true, name: `Reorder ${episodeTitle}` })
    ).toBeVisible();
    await expect(page.getByText(/Status: Scheduled/u)).toBeVisible();

    // Do not fetch the storefront URL while the episode is still scheduled:
    // web-storefront would cache the 404 under `"use cache"` and keep missing
    // after publish.
    nudgeScheduledEpisodeReady(episodeId);
    await waitUntilEpisodePublishedInDb(episodeId);

    // First storefront request after DB publish — never seen this public_id
    // before.
    const episodeResponse = await page.goto(
      storefrontUrl(`/series/${seriesId}/episodes/${episodeId}`)
    );

    expect(episodeResponse?.status(), await page.content()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: episodeTitle })
    ).toBeVisible();
    await expectOnePublicationTime(page);

    // Parent series detail also lists the published episode. Another spec's
    // top page can fill this entry before the publication, and the worker's
    // drop reaches web-storefront through the Outbox and only marks it stale.
    await expect(async () => {
      await page.goto(storefrontUrl(`/series/${seriesId}`));
      await expect(page.getByText(episodeTitle)).toBeVisible({ timeout: 5000 });
    }).toPass({ timeout: 30_000 });
  });

  test("schedules an episode created with a time that has passed until its first page is added, and web-storefront lists it then", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const seriesTitle = `E2E Publish Now Parent ${suffix}`;
    const episodeTitle = `E2E Publish Now ${suffix}`;

    const seriesId = trackSeries(
      await createSeriesViaUi(page, {
        publishedAt: publishedAtOneHourAgo(),
        synopsis: `Parent series ${suffix}`,
        title: seriesTitle,
      })
    );

    // A new episode has no pages, so the time that has passed schedules it
    // rather than publishing it.
    const episodeId = await createEpisodeViaUi(page, {
      publishAt: publishedAtOneHourAgo(),
      seriesPublicId: seriesId,
      title: episodeTitle,
    });

    await page.goto(adminUrl(`/series/${seriesId}/episodes`));
    await expect(page.getByText(/Status: Scheduled/u)).toBeVisible();

    // Nothing nudges the schedule here: its time has passed already, and the
    // worker publishes it at the first pass after the page is added. Do not
    // fetch the storefront URL before then, or web-storefront caches the 404.
    await addEpisodePageViaUi(page, seriesId, episodeId);
    await waitUntilEpisodePublishedInDb(episodeId);

    const episodeResponse = await page.goto(
      storefrontUrl(`/series/${seriesId}/episodes/${episodeId}`)
    );

    expect(episodeResponse?.status(), await page.content()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: episodeTitle })
    ).toBeVisible();
    await expectOnePublicationTime(page);

    // The worker's drop reaches web-storefront through the Outbox and only
    // marks the entry stale.
    await expect(async () => {
      await page.goto(storefrontUrl(`/series/${seriesId}`));
      await expect(page.getByText(episodeTitle)).toBeVisible({ timeout: 5000 });
    }).toPass({ timeout: 30_000 });
  });

  test("publishes a draft from its edit screen with a time that has passed, and saves that time again without failing", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();
    const seriesTitle = `E2E Publish From Edit Parent ${suffix}`;
    const episodeTitle = `E2E Publish From Edit ${suffix}`;

    const seriesId = trackSeries(
      await createSeriesViaUi(page, {
        publishedAt: publishedAtOneHourAgo(),
        synopsis: `Parent series ${suffix}`,
        title: seriesTitle,
      })
    );

    const episodeId = await createEpisodeViaUi(page, {
      seriesPublicId: seriesId,
      title: episodeTitle,
    });

    await addEpisodePageViaUi(page, seriesId, episodeId);

    const editUrl = adminUrl(`/series/${seriesId}/episodes/${episodeId}`);

    const save = page.getByRole("button", {
      name: "Update publication date and time",
    });

    const saved = page.getByText("Publication date and time updated.");

    // Nothing nudges the schedule here: the save itself publishes, so the
    // worker's publication pass has no part in what the storefront shows.
    await page.goto(editUrl);
    await fillPublishAt(page, publishedAtOneHourAgo());
    await save.click();
    await expect(saved).toBeVisible();

    await page.goto(adminUrl(`/series/${seriesId}/episodes`));
    await expect(page.getByText(/Status: Published/u)).toBeVisible();

    const episodeResponse = await page.goto(
      storefrontUrl(`/series/${seriesId}/episodes/${episodeId}`)
    );

    expect(episodeResponse?.status(), await page.content()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 1, name: episodeTitle })
    ).toBeVisible();

    // The section opens on the time the episode went out, which has passed by
    // now; saving it as it is leaves the episode published.
    await page.goto(editUrl);
    await expect(episodeFormFields(page).publishAt).not.toHaveValue("");
    await save.click();
    await expect(saved).toBeVisible();

    await page.goto(adminUrl(`/series/${seriesId}/episodes`));
    await expect(page.getByText(/Status: Published/u)).toBeVisible();
  });

  test("web-storefront shows when the next episode is scheduled, and follows the schedule as it moves", async ({
    page,
  }) => {
    const suffix = uniqueSuffix();

    const seriesId = trackSeries(
      await createSeriesViaUi(page, {
        publishedAt: publishedAtOneHourAgo(),
        synopsis: `Parent series ${suffix}`,
        title: `E2E Next Episode Parent ${suffix}`,
      })
    );

    const latestId = await createEpisodeViaUi(page, {
      publishAt: publishedAtOneHourAgo(),
      seriesPublicId: seriesId,
      title: `E2E Latest Episode ${suffix}`,
    });

    await addEpisodePageViaUi(page, seriesId, latestId);
    await waitUntilEpisodePublishedInDb(latestId);

    const firstTime = Temporal.Now.instant().add({ hours: 72 });
    const movedTime = firstTime.add({ hours: 49 });

    const nextId = await createEpisodeViaUi(page, {
      publishAt: firstTime,
      seriesPublicId: seriesId,
      title: `E2E Next Episode ${suffix}`,
    });

    await addEpisodePageViaUi(page, seriesId, nextId);

    // Each save drops the pages web-storefront holds through the Outbox, which
    // only marks them stale, so a page is opened until it shows the new time.
    const expectNextEpisodeAt = async (instant: Temporal.Instant) => {
      const time = scheduledTimeText(instant);

      await expect(async () => {
        await page.goto(storefrontUrl(`/series/${seriesId}`));
        await expect(page.getByText(`Next episode on ${time}`)).toBeVisible({
          timeout: 5000,
        });
      }).toPass({ timeout: 30_000 });

      await expect(async () => {
        await page.goto(
          storefrontUrl(`/series/${seriesId}/episodes/${latestId}`)
        );
        await expect(
          page.getByText(`The next episode is scheduled for ${time}.`)
        ).toBeVisible({ timeout: 5000 });
      }).toPass({ timeout: 30_000 });
    };

    await expectNextEpisodeAt(firstTime);

    await page.goto(adminUrl(`/series/${seriesId}/episodes/${nextId}`));
    await fillPublishAt(page, movedTime);
    await page
      .getByRole("button", { name: "Update publication date and time" })
      .click();
    await expect(
      page.getByText("Publication date and time updated.")
    ).toBeVisible();

    await expectNextEpisodeAt(movedTime);
  });

  test("a missing required field shows an error", async ({ page }) => {
    await page.goto(adminUrl("/series/new"));
    const fields = seriesFormFields(page);
    await fillField(fields.title, `E2E Invalid ${uniqueSuffix()}`);
    await fillField(fields.synopsis, "Synopsis only, nothing else filled in");
    // Intentionally skip label selection.
    await page.getByRole("button", { name: "Create series" }).click();

    await expect(fields.labelCombobox).toHaveAccessibleDescription(
      /A label is required/u
    );
    await expect(page).toHaveURL(/\/series\/new/u);
  });

  test("another tenant's series is not found in the edit screen", async ({
    page,
  }) => {
    applyScenarioSql(MULTI_TENANT_SCENARIO);

    const response = await page.goto(
      adminUrl(`/series/${OTHER_TENANT.publishedSeries.publicId}`)
    );

    // Cache Components commits the shell with 200. The resource itself is
    // either the console not-found page or an inline load error — never the
    // foreign series body (see (protected)/not-found.tsx and getSeries).
    expect(response?.status(), await page.content()).toBe(200);
    await expect(
      page.getByText(/Page not found|The series could not be found/u)
    ).toBeVisible();
    await expect(
      page.getByText(OTHER_TENANT.publishedSeries.title)
    ).toHaveCount(0);
    await expect(seriesFormFields(page).title).toHaveCount(0);
  });
});
