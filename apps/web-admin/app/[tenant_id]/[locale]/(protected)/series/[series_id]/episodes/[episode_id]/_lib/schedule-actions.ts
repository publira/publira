"use server";

import type { Locale } from "@publira/i18n";
import { encodePath, parseInstant, toInstantIsoString } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { tenantDashboardCacheTag } from "#lib/dashboard";
import {
  episodeCacheTag,
  episodesCacheTag,
  updateEpisodePublishSchedule,
} from "#lib/episode";
import type { EpisodeItem } from "#lib/episode";
import { scheduledEpisodeReviewState } from "#lib/episode-review-state";
import { optionalTrimmedString } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import type { EpisodeEditActionState } from "../episode-edit-types";
import {
  hiddenFormFields,
  hiddenParamsSchema,
  readEpisodeTarget,
  toFailure,
} from "./episode-form";

const scheduleFormSchema = async (locale: Locale) => {
  const base = await hiddenParamsSchema(locale);

  return base.extend({
    publishAt: optionalTrimmedString(),
  });
};

const parsePublishAtToRFC3339 = async (
  value: string,
  tenantId: string,
  locale: Locale
): Promise<{ ok: true; iso: string } | ReturnType<typeof toFailure>> => {
  if (!value) {
    return { iso: "", ok: true };
  }

  // The form posts an absolute instant resolved against the zone it was
  // rendered in. A leftover `datetime-local` wall clock (no JS) is still
  // accepted and read in the tenant's current zone.
  const [t, timeZone] = await Promise.all([
    getMessagesFor(locale),
    readTenantTimeZone(tenantId),
  ]);

  if (!timeZone) {
    return toFailure(t("admin.common.time_zone_unavailable.save"));
  }

  const iso = toInstantIsoString(value, timeZone);
  const parsed = parseInstant(iso);

  if (!parsed) {
    return toFailure(t("admin.series.episodes.validation.publish_at_invalid"));
  }

  // A time that has passed is sent as it is: the API publishes a draft or a
  // scheduled episode at once and leaves a published one as it is, so saving
  // the time a published episode went out with changes nothing.
  return { iso, ok: true };
};

/** The flash that says what the save did to the episode's review. */
const scheduleFlash = (before: EpisodeItem, saved: EpisodeItem) => {
  // A published episode keeps the state its last round left, so only a
  // scheduled one counts as standing in review.
  const stateBefore = scheduledEpisodeReviewState(before, true);

  if (
    scheduledEpisodeReviewState(saved, true) !== "in_review" ||
    stateBefore === "in_review"
  ) {
    return "schedule_updated";
  }

  return stateBefore === "approved" ? "review_reopened" : "schedule_submitted";
};

export const updateEpisodeScheduleAction = async (
  _prevState: EpisodeEditActionState,
  formData: FormData
): Promise<EpisodeEditActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await scheduleFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      publishAt: { kind: "value", name: "publish_at" },
    })
  );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const schedule = await parsePublishAtToRFC3339(
    parsed.data.publishAt,
    tenantId,
    locale
  );

  if (!schedule.ok) {
    return schedule;
  }

  const target = await readEpisodeTarget({ ...parsed.data, tenantId }, locale);

  if (!target.ok) {
    return toFailure(target.message);
  }

  const result = await withAdminSessionReauth(() =>
    updateEpisodePublishSchedule(
      {
        episodeId: parsed.data.episodeId,
        publishAt: schedule.iso,
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(tenantDashboardCacheTag(tenantId));
  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, parsed.data.episodeId));

  redirect(
    `${encodePath("series", parsed.data.seriesPublicId, "episodes", parsed.data.episodePublicId)}?${scheduleFlash(target.episode, result.episode)}=1`
  );
};
