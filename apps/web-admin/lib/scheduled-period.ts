import type { Locale } from "@publira/i18n";
import { parseInstant, toInstantIsoString } from "@publira/utils";

import { getMessagesFor } from "./messages";
import { refusedField } from "./refused-form";
import type { RefusedForm } from "./refused-form";

export type ScheduledPeriodResult =
  | { ok: true; startsAt: string; endsAt: string }
  /** What the form answers: beside the field, unless the zone is what is missing. */
  | RefusedForm<"ends_at" | "starts_at">
  | { ok: false; message: string };

/**
 * The period a schedule form posted, as the two instants the API takes.
 *
 * Each field carries the instant the form resolved in the zone it was rendered
 * in; a leftover wall clock (no JS) is read in `timeZone`. A `timeZone` of
 * `null`, a tenant read that failed, refuses the period rather than read it
 * in a stand-in zone. The checks are the
 * server's own — an end after the start and still ahead — made here as well
 * so the editor is answered next to the form rather than by a refused RPC. A
 * start already passed is allowed: that is how a period is made to start now.
 */
export const toScheduledPeriod = async (
  input: { startsAt: string; endsAt: string },
  timeZone: string | null,
  locale: Locale,
  now: Temporal.Instant = Temporal.Now.instant()
): Promise<ScheduledPeriodResult> => {
  const t = await getMessagesFor(locale);

  if (!timeZone) {
    return { message: t("admin.common.time_zone_unavailable.save"), ok: false };
  }

  const startsAt = toInstantIsoString(input.startsAt, timeZone);
  const start = parseInstant(startsAt);

  if (!start) {
    return refusedField(
      "starts_at",
      t("admin.series.episodes.period.validation.starts_at_invalid"),
      locale
    );
  }

  const endsAt = toInstantIsoString(input.endsAt, timeZone);
  const end = parseInstant(endsAt);

  if (!end) {
    return refusedField(
      "ends_at",
      t("admin.series.episodes.period.validation.ends_at_invalid"),
      locale
    );
  }

  if (
    Temporal.Instant.compare(end, start) <= 0 ||
    Temporal.Instant.compare(end, now) <= 0
  ) {
    return refusedField(
      "ends_at",
      t("admin.series.episodes.period.validation.invalid"),
      locale
    );
  }

  return { endsAt, startsAt, ok: true };
};

/** Where a scheduled period stands against the present moment. */
export type ScheduledPeriodStatus = "ended" | "open" | "scheduled";

/**
 * The period's standing at `now`: a free reading period's, or a campaign
 * price's. The period is half-open, so it has ended at the very instant it
 * ends, which is when the next one may begin.
 */
export const scheduledPeriodStatus = (
  period: { startsAt: string; endsAt: string },
  now: Temporal.Instant
): ScheduledPeriodStatus => {
  const start = parseInstant(period.startsAt);
  const end = parseInstant(period.endsAt);

  if (end && Temporal.Instant.compare(end, now) <= 0) {
    return "ended";
  }

  if (start && Temporal.Instant.compare(start, now) > 0) {
    return "scheduled";
  }

  return "open";
};
