import { readFile } from "node:fs/promises";

import type { Download, Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import {
  createLabelViaUi,
  selectComboboxOption,
  selectOption,
  signInAsAdmin,
  signInAsSeedAdmin,
} from "../src/admin";
import { bracketByClock, calendarDaysBetween } from "../src/clock";
import { applyScenarioSql, deleteLabelsByPublicIds } from "../src/db";
import { fillField } from "../src/forms";
import {
  ADMIN_REPORTING_SCENARIO,
  BOUNDARY_AUDIT,
  REPORTING_AUDIT,
  REPORTING_READ_THROUGH,
} from "../src/scenarios/admin-reporting";
import {
  AUTH_E2E_SCENARIO,
  SCENARIO_AUTH_EDITOR,
  SEED_TENANT_TIME_ZONE,
} from "../src/scenarios/auth";
import {
  BOUNDARY_ADMIN,
  MULTI_TENANT_SCENARIO,
  OTHER_TENANT,
  SEED_TENANT,
} from "../src/scenarios/multi-tenant";
import { SEED_ADMIN } from "../src/scenarios/seed-users";
import { LOADING_PLACEHOLDER } from "../src/screenshots";
import { uniqueSuffix } from "../src/unique-suffix";
import {
  adminUrl,
  WEB_ADMIN_BASE_URL,
  WEB_ADMIN_OTHER_TENANT_BASE_URL,
} from "../src/urls";

/** Keep in sync with `pageSize` in the web-admin audit log page. */
const AUDIT_PAGE_SIZE = 20;

/** Keep in sync with `DEFAULT_PAGE_SIZE` in `apps/web-admin/lib/cursor-page.ts`. */
const READ_THROUGH_PAGE_SIZE = 20;

/**
 * How many of the tenant's days the read-through report covers, ending
 * yesterday. Keep in sync with `readThroughWindowDays` in
 * `server/api/adminapi/engagement_handlers.go`.
 */
const READ_THROUGH_WINDOW_DAYS = 28;

const auditLogsUrl = (params: Record<string, string> = {}): string => {
  const query = new URLSearchParams(params).toString();

  return adminUrl(query ? `/audit-logs?${query}` : "/audit-logs");
};

/** Every entry row of the audit table: the ones with an outcome badge. */
const auditEntryRows = (page: Page): Locator =>
  page.getByRole("row").filter({ hasText: /Success|Failure/u });

/** The target of a row this suite seeded, after the slash it is written behind. */
const AUDIT_TARGET_PATTERN = new RegExp(
  `/ (rpt-audit-\\d{3}|${SCENARIO_AUTH_EDITOR.publicId})`,
  "u"
);

/** Rows of the audit table that carry one of this suite's target ids. */
const auditRows = (
  page: Page,
  target: RegExp | string = AUDIT_TARGET_PATTERN
): Locator => page.getByRole("row").filter({ hasText: target });

const auditRow = (page: Page, targetId: string): Locator =>
  page.getByRole("row").filter({ hasText: targetId });

/** Target ids of the listed audit rows, in table order. */
const auditTargetIds = async (page: Page): Promise<string[]> => {
  const texts = await auditRows(page).allTextContents();

  return texts.map((text) => text.match(AUDIT_TARGET_PATTERN)?.[1] ?? "");
};

/**
 * The whole text of the listed audit rows, in table order. A row is mounted
 * before its action and target type, which each stream in behind a skeleton,
 * so the rows are read only once none of them shows one.
 */
const auditRowTexts = async (page: Page): Promise<string[]> => {
  const rows = auditRows(page);
  await expect(rows.locator(LOADING_PLACEHOLDER)).toHaveCount(0);

  return rows.allTextContents();
};

const auditFilterForm = (page: Page) => ({
  action: page.getByRole("combobox", { name: "Action" }),
  actor: page.getByRole("combobox", { name: "Actor" }),
  apply: page.getByRole("button", { name: "Apply" }),
  from: page.getByLabel("From", { exact: true }),
  to: page.getByLabel("To", { exact: true }),
});

/** The audit list's page links. They render only where a page exists. */
const auditPageLink = (page: Page, label: "Next" | "Previous"): Locator =>
  page.getByRole("link", { exact: true, name: label });

/**
 * Follow an audit page link and wait for the rows to catch up with the URL.
 * The list renders behind Suspense, so the URL changes while the previous
 * page's rows are still mounted, and then no row at all is mounted while the
 * next page streams in. Rows being back with a different leading target id is
 * what proves the move landed: every page of this suite's range starts on a
 * different one.
 */
const moveAuditPage = async (
  page: Page,
  label: "Next" | "Previous"
): Promise<void> => {
  const fromUrl = page.url();
  const fromIds = await auditTargetIds(page);
  const fromLeadingId = fromIds[0] ?? "";

  await auditPageLink(page, label).click();

  await page.waitForURL((url) => url.toString() !== fromUrl);
  await expect
    .poll(async () => {
      const ids = await auditTargetIds(page);

      return ids.length > 0 && ids[0] !== fromLeadingId;
    })
    .toBe(true);
};

/** Clicks **Download CSV** and waits for the file it saves. */
const downloadAuditCsv = async (page: Page): Promise<Download> => {
  const downloading = page.waitForEvent("download");
  await page.getByRole("link", { exact: true, name: "Download CSV" }).click();

  return downloading;
};

/** A downloaded CSV's header and body rows, split on its CRLF endings. */
const csvRows = async (download: Download): Promise<string[]> => {
  const csv = await readFile(await download.path(), "utf-8");

  return csv.split("\r\n").filter((row) => row !== "");
};

/** The read-through table's row for one episode, by its title cell. */
const readThroughRow = (page: Page, episodeTitle: string): Locator =>
  page.getByRole("row").filter({
    has: page.getByRole("cell", { exact: true, name: episodeTitle }),
  });

/** Every episode row of the read-through table: the ones with a rate cell. */
const readThroughRows = (page: Page): Locator =>
  page.getByRole("row").filter({ hasText: /\d\.\d%$/u });

const readThroughPagination = (page: Page): Locator =>
  page.getByRole("navigation", { name: "Read-through pages" });

/**
 * The figure beside one label of the summary line.
 *
 * The figures are a description list — a label and its number on one baseline —
 * so the value is the `<dd>` that follows the `<dt>` carrying the label.
 */
const summaryValue = (page: Page, label: string): Locator =>
  page
    .locator("dt")
    .filter({ hasText: new RegExp(`^${label}$`, "u") })
    .locator("xpath=following-sibling::dd[1]");

const expectReadThroughRow = async (
  row: Locator,
  expected: {
    completeCount: number;
    memberViewCount: number;
    rate: string;
  }
): Promise<void> => {
  const cells = row.getByRole("cell");
  await expect(cells.nth(2)).toHaveText(String(expected.completeCount));
  await expect(cells.nth(3)).toHaveText(String(expected.memberViewCount));
  await expect(cells.nth(4)).toHaveText(expected.rate);
};

/**
 * The period the report names on `today`: the window's days in the tenant's
 * own time zone, worded the way the summary card formats a plain date in
 * English. The card names that zone too.
 */
const periodText = (timeZone: string, today: Temporal.PlainDate): string => {
  const end = today.subtract({ days: 1 });

  const start = end.subtract({ days: READ_THROUGH_WINDOW_DAYS - 1 });

  const formatter = new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: "UTC",
  });

  const format = (date: Temporal.PlainDate): string =>
    formatter.format(date.toZonedDateTime("UTC").epochMilliseconds);

  return `${format(start)} - ${format(end)}, counted in calendar days in the tenant's time zone (${timeZone}).`;
};

/**
 * Open the read-through report as `signIn` does and check the period it names.
 * The server words that period from its own today when it renders the page,
 * so any day the render could have fallen on is accepted.
 */
const expectReportPeriod = async (
  page: Page,
  timeZone: string,
  signIn: () => Promise<void>
): Promise<void> => {
  const { finished, started } = await bracketByClock(async () => {
    await signIn();
    await expect(
      page.getByText(/counted in calendar days in the tenant's time zone/u)
    ).toBeVisible();
  });

  const [first, ...rest] = calendarDaysBetween(timeZone, started, finished);
  let named = page.getByText(periodText(timeZone, first));

  for (const day of rest) {
    named = named.or(page.getByText(periodText(timeZone, day)));
  }

  await expect(named).toBeVisible();
};

/**
 * The two read-only screens a tenant admin consults: the audit log under
 * `/audit-logs` and the read-through report under `/analytics/episodes`. Both are
 * driven by `searchParams`, which is where a bad URL has to degrade to the
 * default view instead of failing.
 *
 * The rows the assertions count come from `120_admin_reporting.sql`, which
 * pins the audit entries to January 2026 and the read-through aggregates to
 * the report's window, so the parallel specs can write to the same tenant
 * without moving a number here.
 */
test.describe("admin reporting screens", () => {
  /** Label public_ids created by the current test; drained by afterEach. */
  let createdLabelIds: string[] = [];

  test.beforeAll(() => {
    applyScenarioSql(MULTI_TENANT_SCENARIO);
    // A second member of the seed tenant's staff, for the actor filter to
    // offer beside the one it is narrowed to, and the actor of the entries
    // that failed.
    applyScenarioSql(AUTH_E2E_SCENARIO);
    applyScenarioSql(ADMIN_REPORTING_SCENARIO);
  });

  test.beforeEach(() => {
    createdLabelIds = [];
  });

  test.afterEach(() => {
    deleteLabelsByPublicIds(createdLabelIds);
    createdLabelIds = [];
  });

  test("the audit log lists the tenant's entries, and an action taken in the console joins them", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/audit-logs");
    await expect(
      page.getByRole("heading", { name: "Audit log" })
    ).toBeVisible();

    // Newest first: the seeded January entries sit behind the development
    // seed's, so the first page is full without any of them on it.
    await expect(auditEntryRows(page)).toHaveCount(AUDIT_PAGE_SIZE);
    await expect(auditPageLink(page, "Next")).toBeVisible();
    await expect(auditPageLink(page, "Previous")).toHaveCount(0);

    // A label created through the console is what the next read shows.
    const labelPublicId = await createLabelViaUi(
      page,
      `E2E Audit Label ${uniqueSuffix()}`
    );

    createdLabelIds.push(labelPublicId);

    // The audit row is written by an asynchronous recorder behind the API, so
    // the read polls rather than assuming it landed with the response.
    await expect(async () => {
      await page.goto(auditLogsUrl({ action: "label_created" }));
      await expect(auditRow(page, labelPublicId)).toBeVisible({
        timeout: 5000,
      });
    }).toPass({ timeout: 30_000 });

    const row = auditRow(page, labelPublicId);
    await expect(row).toContainText("Label created");
    await expect(row).toContainText(SEED_ADMIN.name);
    await expect(row).toContainText("Success");
  });

  test("filters narrow the list and survive a reload through the URL", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/audit-logs");
    const form = auditFilterForm(page);

    // A calendar day inside the seeded range, through the form.
    await fillField(form.from, REPORTING_AUDIT.singleDay);
    await fillField(form.to, REPORTING_AUDIT.singleDay);
    await form.apply.click();
    await page.waitForURL(/[?&]from=2026-01-10/u);

    await expect(auditRows(page)).toHaveCount(
      REPORTING_AUDIT.singleDayTargetIds.length
    );
    await expect(auditTargetIds(page)).resolves.toEqual([
      ...REPORTING_AUDIT.singleDayTargetIds,
    ]);

    // Narrowed again by action.
    await selectOption(page, form.action, "Label updated");
    await form.apply.click();
    await page.waitForURL(/[?&]action=label_updated/u);

    await expect(auditRows(page)).toHaveCount(1);
    await expect(
      auditRow(page, REPORTING_AUDIT.singleDayLabelUpdatedTargetId)
    ).toContainText("Label updated");

    // The URL is the filter state: a reload shows the same narrowed list with
    // the form still holding what was applied.
    await page.reload();
    await expect(auditRows(page)).toHaveCount(1);
    await expect(
      auditRow(page, REPORTING_AUDIT.singleDayLabelUpdatedTargetId)
    ).toBeVisible();
    await expect(form.from).toHaveValue(REPORTING_AUDIT.singleDay);
    await expect(form.to).toHaveValue(REPORTING_AUDIT.singleDay);
    await expect(form.action).toHaveText("Label updated");

    // The actor filter, picked from the combobox: the same day without the
    // one entry the editor made on it.
    await page.goto(
      auditLogsUrl({
        from: REPORTING_AUDIT.singleDay,
        to: REPORTING_AUDIT.singleDay,
      })
    );
    await expect(auditRows(page)).toHaveCount(
      REPORTING_AUDIT.singleDayTargetIds.length
    );
    await selectComboboxOption(
      page,
      form.actor,
      `${SEED_ADMIN.name} (${SEED_ADMIN.publicId})`,
      SEED_ADMIN.publicId
    );
    await form.apply.click();
    // The address names the actor by key, with the public ID beside it.
    await page.waitForURL(
      new RegExp(
        `[?&]actor=[\\da-f-]{36}&actor_public_id=${SEED_ADMIN.publicId}`,
        "u"
      )
    );

    await expect(auditRows(page)).toHaveCount(
      REPORTING_AUDIT.singleDayAdminTargetIds.length
    );
    await expect(auditTargetIds(page)).resolves.toEqual([
      ...REPORTING_AUDIT.singleDayAdminTargetIds,
    ]);

    // With an actor applied, the combobox still finds the other members, and
    // picking one replaces the applied actor rather than needing a reset.
    await selectComboboxOption(
      page,
      form.actor,
      `Auth E2E Editor (${SCENARIO_AUTH_EDITOR.publicId})`,
      SCENARIO_AUTH_EDITOR.email
    );
    await form.apply.click();
    await page.waitForURL(
      /[?&]actor=[\da-f-]{36}&actor_public_id=ScenEDTRAAA1/u
    );
    await expect(
      page.getByText(`Auth E2E Editor (${SCENARIO_AUTH_EDITOR.publicId})`, {
        exact: true,
      })
    ).toBeVisible();

    await expect(auditTargetIds(page)).resolves.toEqual([
      SCENARIO_AUTH_EDITOR.publicId,
    ]);

    // A public_id in the URL filters without the combobox, here over the whole
    // range: the entries the editor made are the ones that failed.
    await page.goto(
      auditLogsUrl({
        actor: SCENARIO_AUTH_EDITOR.publicId,
        from: REPORTING_AUDIT.from,
        to: REPORTING_AUDIT.to,
      })
    );
    await expect(auditEntryRows(page)).toHaveCount(REPORTING_AUDIT.editorCount);
    await expect(
      auditRows(page).filter({
        hasText: `${SCENARIO_AUTH_EDITOR.publicId} / Editor`,
      })
    ).toHaveCount(REPORTING_AUDIT.editorCount);
    await expect(auditRows(page).filter({ hasText: "Failure" })).toHaveCount(
      REPORTING_AUDIT.editorCount
    );
  });

  test("filters by a new episode publication action", async ({
    page,
  }, testInfo) => {
    await signInAsSeedAdmin(page, "/audit-logs");
    // The seeded range holds no publication, whereas the days the suite runs on
    // hold one for every episode another spec has published in this tenant.
    await page.goto(
      auditLogsUrl({ from: REPORTING_AUDIT.from, to: REPORTING_AUDIT.to })
    );
    await expect(auditRows(page)).toHaveCount(AUDIT_PAGE_SIZE);
    const form = auditFilterForm(page);

    await selectOption(page, form.action, "Episode published");
    await form.apply.click();
    await page.waitForURL(/[?&]action=episode_published/u);

    await expect(form.action).toHaveText("Episode published");
    await expect(form.from).toHaveValue(REPORTING_AUDIT.from);
    await expect(form.to).toHaveValue(REPORTING_AUDIT.to);
    await expect(
      page.getByText(
        "No entry matches these filters. Widen them, or reset the filters."
      )
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("episode-published-audit-filter.png"),
      fullPage: true,
    });
  });

  test("Reset clears every filter instead of resubmitting it", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/audit-logs");
    await page.goto(
      auditLogsUrl({
        action: "label_updated",
        actor: SEED_ADMIN.publicId,
        from: REPORTING_AUDIT.from,
        to: REPORTING_AUDIT.to,
      })
    );

    const form = auditFilterForm(page);
    const actorChipRemove = page.getByRole("button", { name: "Remove actor" });
    await expect(form.action).toHaveText("Label updated");
    await expect(actorChipRemove).toBeVisible();

    // Reset is a link rather than a submit button. A GET form serializes its
    // fields into the query of whatever it submits to, so a button would
    // navigate back to the very filters the operator is dropping.
    await page.getByRole("link", { exact: true, name: "Reset" }).click();

    await expect(page).toHaveURL(auditLogsUrl());
    await expect(form.from).toHaveValue("");
    await expect(form.to).toHaveValue("");
    await expect(form.action).toHaveText("All");
    // The actor goes through the chip rather than the combobox input, which
    // holds the search text and is empty either way.
    await expect(actorChipRemove).toHaveCount(0);
    // A full page with no `Previous` link is the first page of the unfiltered
    // list: the seeded January entries sit behind the development seed's, so
    // none of them is on it.
    await expect(auditEntryRows(page)).toHaveCount(AUDIT_PAGE_SIZE);
    await expect(auditPageLink(page, "Previous")).toHaveCount(0);
  });

  test("a malformed filter value in the URL falls back to the default view", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/audit-logs");

    // An action not of the shape the server records, a day February does not
    // have, and a string that is not a date at all. `search-params.ts` maps
    // each to the "no filter" value, so the screen renders its first page
    // instead of an error.
    await page.goto(
      auditLogsUrl({
        action: "Drop everything",
        from: "2026-02-30",
        to: "yesterday",
      })
    );

    await expect(auditEntryRows(page)).toHaveCount(AUDIT_PAGE_SIZE);
    await expect(page.getByText("One of the filters is not valid")).toHaveCount(
      0
    );
    await expect(page.getByText("Could not display the audit log")).toHaveCount(
      0
    );

    const form = auditFilterForm(page);
    await expect(form.action).toHaveText("All");
    await expect(form.from).toHaveValue("");
    await expect(form.to).toHaveValue("");

    // The same key repeated with conflicting values is ambiguous rather than
    // a list, and falls back the same way.
    await page.goto(
      adminUrl(
        `/audit-logs?from=${REPORTING_AUDIT.from}&from=${REPORTING_AUDIT.to}&to=${REPORTING_AUDIT.to}`
      )
    );
    await expect(form.from).toHaveValue("");
    await expect(form.to).toHaveValue(REPORTING_AUDIT.to);
  });

  test("the audit log never shows another tenant's entries", async ({
    page,
  }) => {
    const januaryRange = { from: "2026-01-01", to: "2026-01-31" };

    // The seed tenant's console: its own entries, none of the Boundary
    // Tenant's, and no way to reach them by naming their actor.
    await signInAsSeedAdmin(page, "/audit-logs");
    await page.goto(auditLogsUrl(januaryRange));
    await expect(auditRows(page)).toHaveCount(AUDIT_PAGE_SIZE);
    await expect(auditRows(page, BOUNDARY_AUDIT.targetIdPrefix)).toHaveCount(0);

    await page.goto(
      auditLogsUrl({ ...januaryRange, actor: BOUNDARY_ADMIN.publicId })
    );
    await expect(
      page.getByText(
        "No entry matches these filters. Widen them, or reset the filters."
      )
    ).toBeVisible();
    await expect(auditRows(page, BOUNDARY_AUDIT.targetIdPrefix)).toHaveCount(0);

    // The Boundary Tenant's own console: the other way round.
    await signInAsAdmin(
      page,
      BOUNDARY_ADMIN,
      "/audit-logs",
      WEB_ADMIN_OTHER_TENANT_BASE_URL
    );
    await page.goto(
      `${WEB_ADMIN_OTHER_TENANT_BASE_URL}/audit-logs?${new URLSearchParams(januaryRange).toString()}`
    );
    await expect(auditRows(page, BOUNDARY_AUDIT.targetIdPrefix)).toHaveCount(
      BOUNDARY_AUDIT.count
    );
    await expect(auditRows(page)).toHaveCount(0);
    await expect(
      auditRow(page, `${BOUNDARY_AUDIT.targetIdPrefix}001`)
    ).toContainText(BOUNDARY_ADMIN.name);
  });

  test("the audit log pages through with a cursor", async ({ page }) => {
    await signInAsSeedAdmin(page, "/audit-logs");
    await page.goto(
      auditLogsUrl({ from: REPORTING_AUDIT.from, to: REPORTING_AUDIT.to })
    );

    await expect(auditRows(page)).toHaveCount(AUDIT_PAGE_SIZE);
    await expect(auditPageLink(page, "Previous")).toHaveCount(0);
    // Whole rows rather than targets: the editor's entries share one, while no
    // two entries were made at the same minute.
    const firstPage = await auditRowTexts(page);
    expect(firstPage[0]).toContain(REPORTING_AUDIT.newestTargetId);

    await moveAuditPage(page, "Next");
    // The filters ride along with the cursor.
    await expect(page).toHaveURL(/[?&]token=/u);
    await expect(page).toHaveURL(/[?&]from=2026-01-05/u);
    await expect(auditRows(page)).toHaveCount(AUDIT_PAGE_SIZE);
    const secondPage = await auditRowTexts(page);
    expect(secondPage.filter((row) => firstPage.includes(row))).toEqual([]);

    await moveAuditPage(page, "Next");
    await expect(auditRows(page)).toHaveCount(
      REPORTING_AUDIT.count - 2 * AUDIT_PAGE_SIZE
    );
    const lastPage = await auditRowTexts(page);
    expect(lastPage.at(-1)).toContain(REPORTING_AUDIT.oldestTargetId);
    expect(lastPage.filter((row) => secondPage.includes(row))).toEqual([]);
    await expect(auditPageLink(page, "Next")).toHaveCount(0);

    // Every seeded entry was reachable across the three pages.
    expect(new Set([...firstPage, ...secondPage, ...lastPage]).size).toBe(
      REPORTING_AUDIT.count
    );

    // `Previous` walks back to the same rows, not to a shifted window.
    await moveAuditPage(page, "Previous");
    await expect(auditRows(page)).toHaveText(secondPage);

    await moveAuditPage(page, "Previous");
    await expect(auditRows(page)).toHaveText(firstPage);
    await expect(auditPageLink(page, "Previous")).toHaveCount(0);
  });

  test("Download CSV saves the period and filters shown, and the download joins the log", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/audit-logs");
    await page.goto(
      auditLogsUrl({
        action: "label_updated",
        from: REPORTING_AUDIT.from,
        to: REPORTING_AUDIT.to,
      })
    );
    await expect(auditRows(page)).toHaveCount(
      REPORTING_AUDIT.labelUpdatedCount
    );
    const listed = await auditTargetIds(page);

    const download = await downloadAuditCsv(page);
    expect(download.suggestedFilename()).toBe(
      `audit-log-${SEED_TENANT.publicId}-${REPORTING_AUDIT.from}--${REPORTING_AUDIT.to}.csv`
    );
    const [header, ...rows] = await csvRows(download);
    expect(header).toBe(
      "\uFEFFtime,actor_public_id,actor_name,actor_role,action,outcome,reason,target_type,target_id,client_ip"
    );
    // The same entries the list shows, oldest first rather than newest.
    const columns = rows.map((row) => row.split(","));
    expect(columns.map((cells) => cells[8])).toEqual(listed.toReversed());
    expect(new Set(columns.map((cells) => cells[4]))).toEqual(
      new Set(["label_updated"])
    );

    // The download is an entry of the log itself, written by the same
    // asynchronous recorder as every other one, so the read polls.
    const period = `${REPORTING_AUDIT.from}/${REPORTING_AUDIT.to}`;
    await expect(async () => {
      await page.goto(auditLogsUrl({ action: "audit_log_exported" }));
      await expect(auditRow(page, period).first()).toBeVisible({
        timeout: 5000,
      });
    }).toPass({ timeout: 30_000 });
    const row = auditRow(page, period).first();
    await expect(row).toContainText("Audit log CSV downloaded");
    await expect(row).toContainText(SEED_ADMIN.name);
    await expect(row).toContainText("Success");
  });

  test("Download CSV is offered only for a period one file can cover", async ({
    page,
  }) => {
    const downloadLink = page.getByRole("link", {
      exact: true,
      name: "Download CSV",
    });

    // The unfiltered list: the 366 days ending today in the tenant's zone.
    // Today is the server's when it rendered the page, so the end is read off
    // the link and checked against the days the render could have fallen on.
    const {
      finished,
      started,
      value: href,
    } = await bracketByClock(async () => {
      await signInAsSeedAdmin(page, "/audit-logs");
      await expect(downloadLink).toHaveAttribute("href", /[?&]to=/u);

      return (await downloadLink.getAttribute("href")) ?? "";
    });

    const to = new URL(href, WEB_ADMIN_BASE_URL).searchParams.get("to") ?? "";
    expect(
      calendarDaysBetween(SEED_TENANT_TIME_ZONE, started, finished).map(String)
    ).toContain(to);
    const today = Temporal.PlainDate.from(to);
    expect(href).toBe(
      `/api/v1/audit-logs/csv?${new URLSearchParams({
        from: today.subtract({ days: 365 }).toString(),
        to: today.toString(),
      })}`
    );

    // A period longer than one file offers no download, and neither does a
    // reversed one.
    const periodNote = page.getByText("Download CSV covers at most 366 days");
    await page.goto(auditLogsUrl({ from: "2025-01-01", to: "2026-01-02" }));
    await expect(periodNote).toBeVisible();
    await expect(downloadLink).toHaveCount(0);

    await page.goto(
      auditLogsUrl({ from: REPORTING_AUDIT.to, to: REPORTING_AUDIT.from })
    );
    await expect(periodNote).toBeVisible();
    await expect(downloadLink).toHaveCount(0);
  });

  test("the read-through report shows the figures for its period", async ({
    page,
  }) => {
    // The period is the tenant's 28 days ending yesterday. What lies outside it —
    // a row dated tomorrow, a row dated 40 days back, both with figures that
    // would swamp these — is not in the totals, and neither is the Boundary
    // Tenant's episode.
    await expectReportPeriod(page, SEED_TENANT_TIME_ZONE, () =>
      signInAsSeedAdmin(page, "/analytics/episodes")
    );
    await expect(
      page.getByRole("heading", { name: "Read-through" }).first()
    ).toBeVisible();
    await expect(summaryValue(page, "Completions")).toHaveText(
      String(REPORTING_READ_THROUGH.totalCompleteCount)
    );
    await expect(summaryValue(page, "Member views")).toHaveText(
      REPORTING_READ_THROUGH.totalMemberViewCount.toLocaleString("en")
    );
    await expect(summaryValue(page, "Read-through rate")).toHaveText(
      REPORTING_READ_THROUGH.totalRate
    );
    await expect(
      readThroughRow(page, REPORTING_READ_THROUGH.boundaryEpisodeTitle)
    ).toHaveCount(0);

    // Highest completions first, and an episode's row sums its days.
    const { first, last } = REPORTING_READ_THROUGH.firstPage;
    await expect(readThroughRows(page)).toHaveCount(READ_THROUGH_PAGE_SIZE);
    await expect(readThroughRows(page).first()).toContainText(
      first.seriesTitle
    );
    await expect(readThroughRows(page).first()).toContainText(
      first.episodeTitle
    );
    await expectReadThroughRow(readThroughRow(page, first.episodeTitle), first);
    await expectReadThroughRow(readThroughRow(page, last.episodeTitle), last);

    const { fullyRead } = REPORTING_READ_THROUGH;
    await expectReadThroughRow(
      readThroughRow(page, fullyRead.episodeTitle),
      fullyRead
    );
  });

  test("the read-through report counts the days of a tenant off UTC", async ({
    page,
  }) => {
    // The Boundary Tenant is on Asia/Tokyo, so for nine hours of every UTC day
    // its yesterday is the server's today. Its window is its own 28 days, and
    // its one episode's row, dated two of its days back, falls inside them.
    await expectReportPeriod(page, OTHER_TENANT.timeZone, () =>
      signInAsAdmin(
        page,
        BOUNDARY_ADMIN,
        "/analytics/episodes",
        WEB_ADMIN_OTHER_TENANT_BASE_URL
      )
    );
    await expect(summaryValue(page, "Completions")).toHaveText(
      String(REPORTING_READ_THROUGH.boundaryCompleteCount)
    );
    await expect(
      readThroughRow(page, REPORTING_READ_THROUGH.boundaryEpisodeTitle)
    ).toHaveCount(1);
  });

  test("the read-through report pages through with a cursor", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/analytics/episodes");
    const { firstPage, secondPage } = REPORTING_READ_THROUGH;

    await expect(readThroughRows(page)).toHaveCount(READ_THROUGH_PAGE_SIZE);
    await expect(
      readThroughPagination(page).getByRole("link", { name: "Previous" })
    ).toHaveCount(0);

    await readThroughPagination(page)
      .getByRole("link", { name: "Next" })
      .click();
    await expect(page).toHaveURL(/\?token=/u);
    await expect(
      readThroughRow(page, secondPage.first.episodeTitle)
    ).toBeVisible();
    await expect(readThroughRows(page)).toHaveCount(secondPage.count);
    await expect(readThroughRow(page, firstPage.last.episodeTitle)).toHaveCount(
      0
    );
    await expectReadThroughRow(
      readThroughRow(page, secondPage.first.episodeTitle),
      secondPage.first
    );
    await expectReadThroughRow(
      readThroughRow(page, secondPage.last.episodeTitle),
      secondPage.last
    );
    await expect(
      readThroughPagination(page).getByRole("link", { name: "Next" })
    ).toHaveCount(0);

    // The totals are the period's, not the page's.
    await expect(summaryValue(page, "Completions")).toHaveText(
      String(REPORTING_READ_THROUGH.totalCompleteCount)
    );

    await readThroughPagination(page)
      .getByRole("link", { name: "Previous" })
      .click();
    await expect(
      readThroughRow(page, firstPage.first.episodeTitle)
    ).toBeVisible();
    await expect(readThroughRows(page)).toHaveCount(READ_THROUGH_PAGE_SIZE);
    await expect(
      readThroughRow(page, secondPage.first.episodeTitle)
    ).toHaveCount(0);
  });
});
