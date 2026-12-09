import type { Page } from "@playwright/test";

/**
 * Stop the browser's wall clock at one instant, so a screen that words a
 * timestamp as how long ago it was photographs the same way every day.
 *
 * A page can read the clock through two different objects, and freezing one
 * does not freeze the other:
 *
 * - `Date`, which `page.clock` replaces. `temporal-polyfill` derives
 *   `Temporal.Now` from `Date.now()`, so a browser that runs the polyfill is
 *   covered by this alone.
 * - `Temporal.Now`, which the engine answers from the host clock directly.
 *   Playwright's clock does not touch it, and the Chromium pinned in
 *   `e2e/browser` already ships `Temporal` — so `temporal-polyfill/global`
 *   steps aside there (`install()` is `NativeTemporal || installImplementation()`)
 *   and this is the source that actually decides the phrase today.
 *
 * Both are set, because which one answers depends on the browser rather than
 * on anything this repository controls.
 *
 * Call it before `page.goto`: the init script has to run ahead of the page's
 * own scripts.
 */
export const freezeClock = async (
  page: Page,
  instant: string
): Promise<void> => {
  await page.clock.setFixedTime(instant);

  await page.addInitScript((iso: string) => {
    // Absent until the polyfill installs its own, further down the page's
    // startup. That one reads `Date.now()`, which is already frozen above.
    if (!("Temporal" in globalThis) || !globalThis.Temporal) {
      return;
    }

    const temporal = globalThis.Temporal;

    const fixed = temporal.Instant.from(iso);
    const systemTimeZoneId = temporal.Now.timeZoneId();

    const zoned = (timeZone?: string) =>
      fixed.toZonedDateTimeISO(timeZone ?? systemTimeZoneId);

    // The whole namespace, not `instant()` alone: a half-frozen `Temporal.Now`
    // would answer one caller with the fixed moment and the next with the real
    // one, which is harder to explain than either.
    Object.defineProperty(temporal, "Now", {
      configurable: true,
      value: {
        instant: () => fixed,
        plainDateISO: (timeZone?: string) => zoned(timeZone).toPlainDate(),
        plainDateTimeISO: (timeZone?: string) =>
          zoned(timeZone).toPlainDateTime(),
        plainTimeISO: (timeZone?: string) => zoned(timeZone).toPlainTime(),
        timeZoneId: () => systemTimeZoneId,
        zonedDateTimeISO: (timeZone?: string) => zoned(timeZone),
      },
      writable: true,
    });
  }, instant);
};

/**
 * What `read` returned, with the instants just before it started and just
 * after it finished.
 *
 * A server dates a page from its own clock at the moment it renders it, which
 * the test cannot see. Putting the navigation and the read of what the page
 * drew inside `read` bounds that moment on both sides, so the test can check
 * the page against every day the bounds span ({@link calendarDaysBetween})
 * rather than against the one day its own clock reads before or after — a
 * different day whenever the run crosses a midnight in between.
 */
export const bracketByClock = async <T>(
  read: () => Promise<T>
): Promise<{
  finished: Temporal.Instant;
  started: Temporal.Instant;
  value: T;
}> => {
  const started = Temporal.Now.instant();
  const value = await read();

  return { finished: Temporal.Now.instant(), started, value };
};

/**
 * The days of `timeZone`'s calendar from `start` to `end`, in order: one, or
 * two when the span crosses that zone's midnight.
 */
export const calendarDaysBetween = (
  timeZone: string,
  start: Temporal.Instant,
  end: Temporal.Instant
): Temporal.PlainDate[] => {
  const last = end.toZonedDateTimeISO(timeZone).toPlainDate();
  const days: Temporal.PlainDate[] = [];

  for (
    let day = start.toZonedDateTimeISO(timeZone).toPlainDate();
    Temporal.PlainDate.compare(day, last) <= 0;
    day = day.add({ days: 1 })
  ) {
    days.push(day);
  }

  return days;
};
