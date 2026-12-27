import type { Locale } from "@publira/i18n";
import { parseInstant, toInstantIsoString } from "@publira/utils";

import { getMessagesFor } from "./messages";
import { refusedField } from "./refused-form";
import type { RefusedForm } from "./refused-form";

/**
 * The longest link the API stores, which is what a browser keeps in its
 * address bar.
 */
export const CAMPAIGN_BANNER_LINK_MAX_LENGTH = 2048;

/**
 * The longest alternative text the API stores. The API counts code points and
 * this bound counts UTF-16 units, as `maxLength` does, so a text the form lets
 * through is never one the API refuses.
 */
export const CAMPAIGN_BANNER_ALT_TEXT_MAX_LENGTH = 255;

export type CampaignBannerWindowResult =
  | { ok: true; startsAt: string; endsAt: string }
  /** What the form answers, the refused field's message beside it. */
  | RefusedForm<"ends_at" | "starts_at">;

/**
 * The window a banner form posted, as the two instants the API takes.
 *
 * Each field carries the instant the form resolved in the zone it was rendered
 * in; a leftover wall clock (no JS) is read in `timeZone`. The end has to come
 * after the start. A create also holds the end to the future, as the API does,
 * since a banner nobody can see is more likely a mistyped date than a
 * campaign. An update leaves that to the API, which lets a window the banner
 * already has stay over, so an expired banner can still be unpublished or
 * relinked without being rescheduled. A start already passed is allowed: that
 * is how a banner goes up at once.
 */
export const toCampaignBannerWindow = async (
  input: { startsAt: string; endsAt: string },
  options: { requireFutureEnd: boolean; timeZone: string },
  locale: Locale,
  now: Temporal.Instant = Temporal.Now.instant()
): Promise<CampaignBannerWindowResult> => {
  const t = await getMessagesFor(locale);
  const startsAt = toInstantIsoString(input.startsAt, options.timeZone);
  const start = parseInstant(startsAt);

  if (!start) {
    return refusedField(
      "starts_at",
      t("admin.campaign_banners.validation.starts_at_invalid"),
      locale
    );
  }

  const endsAt = toInstantIsoString(input.endsAt, options.timeZone);
  const end = parseInstant(endsAt);

  if (!end) {
    return refusedField(
      "ends_at",
      t("admin.campaign_banners.validation.ends_at_invalid"),
      locale
    );
  }

  if (
    Temporal.Instant.compare(end, start) <= 0 ||
    (options.requireFutureEnd && Temporal.Instant.compare(end, now) <= 0)
  ) {
    return refusedField(
      "ends_at",
      t("admin.campaign_banners.validation.period_invalid"),
      locale
    );
  }

  return { endsAt, startsAt, ok: true };
};

/** Where a banner stands for a reader of the site at the present moment. */
export type CampaignBannerStatus =
  | "ended"
  | "scheduled"
  | "showing"
  | "unpublished";

/**
 * The banner's standing at `now`. An unpublished banner never shows, whatever
 * its window. The window is half-open, so the banner has ended at the very
 * instant it ends, which is when the next one may begin.
 */
export const campaignBannerStatus = (
  banner: { published: boolean; startsAt: string; endsAt: string },
  now: Temporal.Instant
): CampaignBannerStatus => {
  if (!banner.published) {
    return "unpublished";
  }

  const start = parseInstant(banner.startsAt);
  const end = parseInstant(banner.endsAt);

  if (end && Temporal.Instant.compare(end, now) <= 0) {
    return "ended";
  }

  if (start && Temporal.Instant.compare(start, now) > 0) {
    return "scheduled";
  }

  return "showing";
};
