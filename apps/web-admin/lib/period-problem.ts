/** The longest period the API takes, wherever it bounds one to a length. */
export const MAX_PERIOD_DAYS = 366;

export type PeriodProblem = "reversed" | "too_long";

/**
 * What keeps the days from `start` to `end`, both inclusive, from being a
 * period of at most `maxDays`, or `null` when they are one.
 */
export const findPeriodProblem = (
  { end, start }: { end: Temporal.PlainDate; start: Temporal.PlainDate },
  maxDays: number
): PeriodProblem | null => {
  if (Temporal.PlainDate.compare(start, end) > 0) {
    return "reversed";
  }

  return start.until(end, { largestUnit: "days" }).days + 1 > maxDays
    ? "too_long"
    : null;
};
