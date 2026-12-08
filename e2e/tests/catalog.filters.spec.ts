import { expect, test } from "@playwright/test";

import { bracketByClock, calendarDaysBetween } from "../src/clock";
import { SEED_TENANT_TIME_ZONE } from "../src/scenarios/auth";
import { storefrontPath } from "../src/urls";

/**
 * The series `db/seeds/dev/010_catalog.sql` pauses: every tenth-but-five of
 * the hundred it publishes, in title order, so `Seed Series 005` through
 * `Seed Series 095`.
 *
 * Hiatus rather than completed, which the admin publish-flow suite also writes
 * on a series of its own: nothing else in this suite pauses one, so this set is
 * exactly what the filter has to answer with however often the run repeats.
 * `public_id` is `Seed` + `SERS` + the four-digit number with `0` written as
 * `A` (`db/seeds/dev/010_catalog.sql`).
 */
const HIATUS_SERIES_PATHS = [
  "SeedSERSAAA5",
  "SeedSERSAA15",
  "SeedSERSAA25",
  "SeedSERSAA35",
  "SeedSERSAA45",
  "SeedSERSAA55",
  "SeedSERSAA65",
  "SeedSERSAA75",
  "SeedSERSAA85",
  "SeedSERSAA95",
].map((publicId) => storefrontPath(`/series/${publicId}`));

/**
 * The first genre of `db/seeds/dev/010_catalog.sql`, which deals one genre per
 * series round-robin in title order: `Seed Series 001` carries Fantasy and
 * `Seed Series 002` carries Romance.
 */
const SEED_GENRE = {
  name: "Fantasy",
  publicId: "SeedGENRAAA1",
  seriesPublicId: "SeedSERSAAA1",
} as const;

/** Carries the next genre round, so a Fantasy page must not show it. */
const OTHER_GENRE_SERIES_PUBLIC_ID = "SeedSERSAAA2";

/**
 * The fourth tag of `db/seeds/dev/010_catalog.sql` in slug order, which deals
 * one tag per series the same way: `Seed Series 004` carries it and
 * `Seed Series 001` carries the first tag instead.
 *
 * A tag is addressed by its slug rather than a public ID, and the name beside
 * it on the page is what says the slug was resolved back to a tag.
 */
const SEED_TAG = {
  name: "Time travel",
  seriesPublicId: "SeedSERSAAA4",
  slug: "time-travel",
} as const;

/** Carries the first tag round, so a Time travel page must not show it. */
const OTHER_TAG_SERIES_PUBLIC_ID = "SeedSERSAAA1";

/** The first tag round in slug order, which `Seed Series 001` carries. */
const SEED_TAG_OF_FIRST_SERIES = "Found family";

/**
 * `Seed Series 001`, as `db/seeds/dev/010_catalog.sql` classifies it: running,
 * expecting an episode every Monday, carrying the first genre and the first
 * tag of each round.
 */
const SCHEDULED_SERIES = {
  publicId: "SeedSERSAAA1",
  schedule: "Updates on Monday",
  status: "Ongoing",
} as const;

/** `Seed Series 009`, of the round the seed gives two days a week. */
const TWICE_WEEKLY_SERIES = {
  publicId: "SeedSERSAAA9",
  schedule: "Updates on Friday and Saturday",
} as const;

/**
 * `Seed Series 098`, of the round the seed puts on Sunday.
 *
 * That round holds ten series and the module shows six of them, most recently
 * updated first — which is this one, because the seed publishes the later
 * series last.
 */
const SUNDAY_SERIES_PUBLIC_ID = "SeedSERSAA98";

/**
 * How long after the tenant's midnight the weekday module may still open on
 * the day before: the module's cached entry is dropped by the
 * `roll-tenant-day` batch, which runs once a minute, and the storefront reads
 * it again on the next request after that.
 */
const TENANT_DAY_ROLL_DELAY = Temporal.Duration.from({ minutes: 5 });

/** The short weekday name `day` has, as the weekday module's tabs write it. */
const weekdayName = (day: Temporal.PlainDate): string =>
  day.toLocaleString("en", { weekday: "short" });

/**
 * The covers of a series list. `:not([href*="/episodes/"])`: the route the
 * reader came from stays mounted while the next one streams in, and its
 * episode links share the prefix.
 */
const seriesCards = (path = "/series/") =>
  `a[href^="${storefrontPath(path)}"]:not([href*="/episodes/"])`;

/**
 * Narrowing and ordering the public catalogue, which the storefront keeps in
 * the query string so every state of a list is a URL a reader can share.
 */
test.describe("web-storefront catalog filters", () => {
  test("the series list narrows to one serialization status and sorts by title", async ({
    page,
  }) => {
    const response = await page.goto(storefrontPath("/series"));
    expect(response?.status(), await page.content()).toBe(200);

    const cards = page.locator(seriesCards());
    // The unnarrowed list fills a page, which is what the filter narrows.
    await expect(cards).toHaveCount(24);

    await page.getByLabel("Status").selectOption("hiatus");
    await page.getByLabel("Sort").selectOption("title");
    await page.getByRole("button", { name: "Apply" }).click();

    await expect(page).toHaveURL(/[?&]order=title/u);
    await expect(page).toHaveURL(/[?&]status=hiatus/u);

    // Exactly the paused series, in title order: the filter and the sort are
    // the server's, and both are read back off the page rather than trusted.
    await expect(cards).toHaveCount(HIATUS_SERIES_PATHS.length);
    await expect(
      cards.evaluateAll((links) =>
        links.map((link) => link.getAttribute("href"))
      )
    ).resolves.toEqual(HIATUS_SERIES_PATHS);

    // Reset drops the query rather than resubmitting the fields, so the reader
    // lands back on the whole catalogue.
    await page.getByRole("link", { name: "Reset" }).click();
    await expect(page).toHaveURL(storefrontPath("/series"));
    await expect(cards).toHaveCount(24);
  });

  test("a genre chip leads to that genre's series", async ({ page }) => {
    const response = await page.goto(storefrontPath("/genres"));
    expect(response?.status(), await page.content()).toBe(200);

    await expect(
      page.getByRole("heading", { level: 1, name: "Genres" })
    ).toBeVisible();

    await page
      .getByRole("link", { exact: false, name: SEED_GENRE.name })
      .first()
      .click();

    await expect(page).toHaveURL(
      storefrontPath(`/genres/${SEED_GENRE.publicId}`)
    );
    await expect(
      page.getByRole("heading", { level: 1, name: SEED_GENRE.name })
    ).toBeVisible();

    // The genre is the page rather than a field, so what it shows is the
    // assertion: a series that carries it, and not the one that carries the
    // next genre in the seed's round-robin.
    const carried = storefrontPath(`/series/${SEED_GENRE.seriesPublicId}`);

    const notCarried = storefrontPath(
      `/series/${OTHER_GENRE_SERIES_PUBLIC_ID}`
    );

    await expect(page.locator(`a[href="${carried}"]`)).toBeVisible();
    await expect(page.locator(`a[href="${notCarried}"]`)).toHaveCount(0);
  });

  test("a tag slug names the series that carry it", async ({ page }) => {
    // Title order rather than the newest: the seed deals this tag to more
    // series than one page holds, and the one this asserts on is only in a
    // known place when the sort is.
    const response = await page.goto(
      storefrontPath(`/tags/${SEED_TAG.slug}?order=title`)
    );

    expect(response?.status(), await page.content()).toBe(200);

    // The heading is the tag's name rather than the slug in the URL, which is
    // what says the slug was resolved back to a tag.
    await expect(
      page.getByRole("heading", { level: 1, name: SEED_TAG.name })
    ).toBeVisible();

    const carried = storefrontPath(`/series/${SEED_TAG.seriesPublicId}`);
    const notCarried = storefrontPath(`/series/${OTHER_TAG_SERIES_PUBLIC_ID}`);
    await expect(page.locator(`a[href="${carried}"]`)).toBeVisible();
    await expect(page.locator(`a[href="${notCarried}"]`)).toHaveCount(0);
  });

  test("the home page opens the genres it lists", async ({ page }) => {
    await page.goto(storefrontPath("/"));

    const genres = page.getByRole("region", { name: "Browse by genre" });
    await expect(
      genres.getByRole("link", { name: SEED_GENRE.name })
    ).toBeVisible();

    await genres.getByRole("link", { name: "View all" }).click();
    await expect(page).toHaveURL(storefrontPath("/genres"));
  });

  test("a series page states its classification and steps into a genre", async ({
    page,
  }) => {
    const response = await page.goto(
      storefrontPath(`/series/${SCHEDULED_SERIES.publicId}`)
    );

    expect(response?.status(), await page.content()).toBe(200);

    await expect(page.getByText(SCHEDULED_SERIES.status)).toBeVisible();
    await expect(page.getByText(SCHEDULED_SERIES.schedule)).toBeVisible();
    await expect(
      page.getByRole("link", { name: SEED_TAG_OF_FIRST_SERIES })
    ).toBeVisible();

    await page.getByRole("link", { name: SEED_GENRE.name }).click();
    await expect(page).toHaveURL(
      storefrontPath(`/genres/${SEED_GENRE.publicId}`)
    );
  });

  /**
   * One round of the seed keeps two weekdays, and it is the only one where the
   * schedule is worded as a list of days rather than as a single name.
   */
  test("a series expecting two episodes a week names both days", async ({
    page,
  }) => {
    await page.goto(storefrontPath(`/series/${TWICE_WEEKLY_SERIES.publicId}`));

    await expect(page.getByText(TWICE_WEEKLY_SERIES.schedule)).toBeVisible();
  });

  test("the home page opens the weekday module on the tenant's own day", async ({
    page,
  }) => {
    const schedule = page.getByRole("region", { name: "Browse by weekday" });

    // The day it is in the tenant's own time zone, which is what the module
    // follows rather than the reader's clock or the server's. That day is the
    // one it was when the page was drawn, or, just past the tenant's midnight,
    // the one before until the module's entry is rolled over, so the tab is
    // checked against every day those moments span.
    const { finished, started } = await bracketByClock(async () => {
      await page.goto(storefrontPath("/"));
      await expect(schedule.getByRole("tab", { selected: true })).toBeVisible();
    });

    const days = calendarDaysBetween(
      SEED_TENANT_TIME_ZONE,
      started.subtract(TENANT_DAY_ROLL_DELAY),
      finished
    );

    await expect(
      schedule.getByRole("tab", { selected: true })
    ).toHaveAccessibleName(
      new RegExp(`^(?:${days.map(weekdayName).join("|")})$`, "u")
    );

    // A day is a tab rather than a link, so what it switches is the shelf
    // under it: Sunday holds the series the seed deals that day and not the
    // one it deals to Monday.
    await schedule.getByRole("tab", { name: "Sun" }).click();
    const panel = schedule.getByRole("tabpanel");
    const onSunday = storefrontPath(`/series/${SUNDAY_SERIES_PUBLIC_ID}`);
    const onMonday = storefrontPath(`/series/${SCHEDULED_SERIES.publicId}`);
    await expect(panel.locator(`a[href="${onSunday}"]`)).toBeVisible();
    await expect(panel.locator(`a[href="${onMonday}"]`)).toHaveCount(0);
  });
});
