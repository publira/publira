import { findPeriodProblem, MAX_PERIOD_DAYS } from "#lib/period-problem";
import type { PeriodProblem } from "#lib/period-problem";

/** Inclusive calendar days (`YYYY-MM-DD`) of the tenant. */
export interface ReconciliationPeriod {
  endDate: string;
  startDate: string;
}

/**
 * The period the form starts at: the last whole calendar month before
 * `today`, which is the period a publisher closes its accounts over and the
 * one a provider's monthly report covers.
 */
export const previousMonth = (
  today: Temporal.PlainDate
): ReconciliationPeriod => {
  const firstOfMonth = today.with({ day: 1 });

  return {
    endDate: firstOfMonth.subtract({ days: 1 }).toString(),
    startDate: firstOfMonth.subtract({ months: 1 }).toString(),
  };
};

/**
 * What keeps a period from being reconciled before it is sent, or `null` for
 * one the API may still take. Whether it ends by today depends on the time
 * zone the API reads it in, so that is the API's to refuse.
 */
export const reconciliationPeriodProblem = ({
  endDate,
  startDate,
}: ReconciliationPeriod): PeriodProblem | null =>
  findPeriodProblem(
    {
      end: Temporal.PlainDate.from(endDate),
      start: Temporal.PlainDate.from(startDate),
    },
    MAX_PERIOD_DAYS
  );
