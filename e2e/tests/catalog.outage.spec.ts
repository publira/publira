import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import { SEED_TENANT_ID } from "../src/scenarios/auth";
import { startServer, stopServer } from "../src/server";
import {
  PUBLIC_API_BASE_URL,
  storefrontPath,
  uncachedPublicId,
  uncachedTenantBaseUrl,
} from "../src/urls";

/**
 * A series id no run has ever requested, so no `"use cache"` entry can answer
 * it and the render has to reach the API. Unique per run because the recovery
 * test below then resolves it to "missing", which **is** a cacheable answer —
 * reusing a fixed id would make the outage assertion pass only on a cold stack.
 */
const uncachedSeriesId = uncachedPublicId();

/** The row id a series list cursor ends in, once decoded. */
const CURSOR_ROW_ID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u;

/**
 * The series list at a cursor no run has ever requested, for the reason
 * {@link uncachedSeriesId} is unique, that a healthy API answers with rows.
 *
 * The cursor is the one the API issues for the second page with the boundary
 * row's id replaced: the id only breaks a tie between rows published at the
 * same time, so any id is a place in the list. It is read from the
 * API rather than from the list page, which would fill the storefront's cache.
 */
const uncachedSeriesListPath = async (): Promise<string> => {
  const response = await fetch(
    `${PUBLIC_API_BASE_URL}/publira.v1.CatalogService/ListPublishedSeries`,
    {
      body: JSON.stringify({
        limit: 24,
        surface: "CLIENT_SURFACE_WEB",
        tenant: { tenantId: SEED_TENANT_ID },
      }),
      headers: { "content-type": "application/json" },
      method: "POST",
    }
  );

  expect(response.ok, await response.clone().text()).toBe(true);

  // SAFETY: the JSON the Connect handler for
  // CatalogService.ListPublishedSeries returns.
  const { nextToken = "" } = (await response.json()) as { nextToken?: string };
  const cursor = Buffer.from(nextToken, "base64url").toString();
  expect(cursor).toMatch(CURSOR_ROW_ID);

  const token = Buffer.from(
    cursor.replace(CURSOR_ROW_ID, randomUUID())
  ).toString("base64url");

  return storefrontPath(`/series?token=${token}`);
};

/**
 * Public API outage. Tenant resolution is the first backend call every request
 * makes, so it is where an unreachable API has to degrade predictably: 503 with
 * `Retry-After`, never a tenant mix-up and never a hang.
 *
 * Each navigation uses a Host that has never been resolved before, so
 * web-storefront's in-process tenant cache cannot answer it.
 */
test.describe("web-storefront public API outage", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(() => {
    stopServer();
  });

  test.afterAll(() => {
    startServer();
  });

  test("answers 503 with Retry-After while the tenant cannot be resolved", async ({
    page,
  }) => {
    const response = await page.goto(
      `${uncachedTenantBaseUrl()}${storefrontPath("/")}`
    );

    expect(response?.status(), await page.content()).toBe(503);
    expect(response?.headers()["retry-after"]).toBe("30");
  });

  /**
   * A cached read reports failure as a value and drops its own cache entry,
   * because a `"use cache"` fill that throws fails the whole request with a
   * bare 500. The page renders `SectionError` (a section inside `<Suspense>`)
   * or `PageLoadError` (a detail route, where that read is the whole page). A
   * missing record renders the not-found UI with the status
   * `catalog.not-found.spec.ts` asserts.
   *
   * Outage **and** recovery live in one test on purpose: "the failure was not
   * cached" is only a claim about a URL this test itself failed a moment ago,
   * so splitting them would let the recovery half pass without ever having
   * seen a failure.
   *
   * Unlike its neighbours this one navigates the default Host, and that is
   * load-bearing: `stopServer()` breaks tenant resolution too, and `proxy`
   * answers 503 for a Host it cannot resolve — which would end the request
   * before any section renders. The default Host survives only because an
   * earlier navigation resolved it into the `createTenantIdResolver` LRU
   * (`max: 500`, `ttl: 300_000`), so the outage reaches the catalog read and
   * nothing else. The first navigation below happens while the API is still up
   * for exactly that reason: it asserts the tenant resolves rather than
   * relying on another spec having warmed the cache first.
   */
  test("a failed fetch renders the fallback and is not cached once recovered", async ({
    page,
  }) => {
    // Tenant resolution must be the thing that still works, so warm it against
    // a healthy API and assert it before the outage starts. A URL that matches
    // no published page and no route is still resolved to the tenant by
    // `proxy` before it answers "not found", and fills no catalog cache entry,
    // which is what keeps the reads below cold. It renders no site chrome
    // either, so the chrome below answers from whatever the run cached before
    // or degrades to the tenant's defaults — and both have to keep its links.
    startServer();
    const warmup = await page.goto(storefrontPath("/no-such-page-in-any-spec"));
    expect(warmup?.status(), await page.content()).toBe(404);
    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();

    const seriesListPath = await uncachedSeriesListPath();

    try {
      stopServer();

      const response = await page.goto(
        storefrontPath(`/series/${uncachedSeriesId}`)
      );

      expect(response?.status(), await page.content()).toBe(200);
      await expect(
        page.getByRole("link", { exact: true, name: "Labels" })
      ).toBeVisible();
      // `getByRole("alert")` also matches Next.js's route announcer, so assert
      // the failure display by its own copy and its retry affordance.
      await expect(page.getByText("Could not show this page")).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Try again" })
      ).toBeVisible();

      // A list page degrades per section instead: the page heading and the site
      // chrome stay, and only the section that could not load is replaced.
      await page.goto(seriesListPath);
      await expect(
        page.getByRole("heading", { level: 1, name: "Series" })
      ).toBeVisible();
      await expect(
        page.getByText("Could not show the series list")
      ).toBeVisible();

      // The announcement inbox reads under `"use cache: private"`, so its
      // failure has to be classified before it crosses that boundary: past it,
      // this production build has stripped the `Code`, and the section would
      // fall through to its error boundary — the one with a "Try again"
      // button — instead of the message the read already built.
      await page.goto(storefrontPath("/announcements"));
      await expect(
        page.getByRole("heading", { level: 1, name: "Announcements" })
      ).toBeVisible();

      const inbox = page
        .locator("section")
        .filter({ hasText: "Could not display the announcements" });

      await expect(
        inbox.getByText(
          "Could not connect to the server. Please try again later."
        )
      ).toBeVisible();
      await expect(
        inbox.getByRole("button", { name: "Try again" })
      ).toHaveCount(0);
    } finally {
      // Restore the API even if an assertion above threw, so the rest of the
      // suite does not inherit the outage.
      startServer();
    }

    // Same URL, no revalidation and no wait: the failure just rendered must not
    // have been stored, so the next request shows the real answer — which for
    // this id is "not found", not the failure display.
    await page.goto(storefrontPath(`/series/${uncachedSeriesId}`));
    await expect(
      page.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeVisible();
    await expect(page.getByText("Could not show this page")).toHaveCount(0);

    // "Previous page" is offered only by a list that was read at the cursor, so
    // it tells the real answer from both the failure and the first page.
    await page.goto(seriesListPath);
    await expect(
      page
        .getByRole("navigation", { name: "Series list pagination" })
        .getByRole("link", { name: "Previous page" })
    ).toBeVisible();
    await expect(page.getByText("Could not show the series list")).toHaveCount(
      0
    );

    await page.goto(storefrontPath("/announcements"));
    // Rows only when another suite of this run has sent some: the seed has none.
    await expect(
      page
        .locator("article h3")
        .first()
        .or(page.getByText("There are no announcements to show."))
    ).toBeVisible();
    await expect(
      page.getByText("Could not display the announcements")
    ).toHaveCount(0);
  });

  test("the same paths answer normally after recovery", async ({ page }) => {
    startServer();

    // Another never-resolved Host: 503 → 404 means tenant resolution reached
    // the API again and got a definitive answer, not a cached one.
    const resolved = await page.goto(
      `${uncachedTenantBaseUrl()}${storefrontPath("/")}`
    );

    expect(resolved?.status(), await page.content()).toBe(404);

    const response = await page.goto(storefrontPath("/"));
    expect(response?.status(), await page.content()).toBe(200);
    await expect(
      page.getByRole("heading", { level: 2, name: "New episodes" })
    ).toBeVisible();
  });
});
