"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { tenantDashboardCacheTag } from "#lib/dashboard";
import { episodeCacheTag, episodesCacheTag } from "#lib/episode";
import {
  approveEpisode,
  returnEpisode,
  submitEpisodeForReview,
} from "#lib/episode-review";
import { optionalTrimmedString } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { refusedForm } from "#lib/refused-form";

import type { EpisodeEditActionState } from "../episode-edit-types";
import {
  confirmEpisodeTarget,
  hiddenFormFields,
  hiddenParamsSchema,
  toFailure,
} from "./episode-form";

/**
 * Submits an episode that was returned, or one scheduled before the tenant
 * required review, without moving its time. Saving a time submits it as well,
 * through `updateEpisodeScheduleAction`.
 */
export const submitEpisodeForReviewAction = async (
  _prevState: EpisodeEditActionState,
  formData: FormData
): Promise<EpisodeEditActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await hiddenParamsSchema(locale);

  const parsed = schema.safeParse(toFormDataInput(formData, hiddenFormFields));

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const mismatch = await confirmEpisodeTarget(
    { ...parsed.data, tenantId },
    locale
  );

  if (mismatch) {
    return toFailure(mismatch);
  }

  const result = await withAdminSessionReauth(() =>
    submitEpisodeForReview(
      { episodeId: parsed.data.episodeId, tenantId },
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
    `${encodePath("series", parsed.data.seriesPublicId, "episodes", parsed.data.episodePublicId)}?review_submitted=1`
  );
};

/** What a Tenant admin may write with a decision, as the API bounds it. */
const MAX_EPISODE_REVIEW_COMMENT_LENGTH = 2000;

const reviewDecisionFormSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    hiddenParamsSchema(locale),
  ]);

  return base
    .extend({
      comment: optionalTrimmedString(
        MAX_EPISODE_REVIEW_COMMENT_LENGTH,
        t("admin.series.episodes.review.validation.comment_too_long")
      ),
      decision: z.enum(["approve", "return"], {
        error: t("admin.series.episodes.review.validation.decision_missing"),
      }),
    })
    .refine((value) => value.decision === "approve" || value.comment !== "", {
      error: t("admin.series.episodes.review.validation.comment_required"),
      path: ["comment"],
    });
};

/**
 * Approves the episode's open round or returns it, by the button the Tenant
 * admin pressed. A return says what to fix, so it is refused without a
 * comment beside the field rather than sent for the API to refuse.
 */
export const decideEpisodeReviewAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await reviewDecisionFormSchema(locale);

  const fields = {
    ...hiddenFormFields,
    comment: { kind: "value", name: "comment" },
    decision: { kind: "value", name: "decision" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["episodeId", "episodePublicId", "seriesPublicId", "decision"],
      locale,
    });
  }

  const mismatch = await confirmEpisodeTarget(
    { ...parsed.data, tenantId },
    locale
  );

  if (mismatch) {
    return toFailure(mismatch);
  }

  const { comment, decision, episodeId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    decision === "approve"
      ? approveEpisode({ comment, episodeId, tenantId }, locale)
      : returnEpisode({ comment, episodeId, tenantId }, locale)
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  // An approval whose time has passed publishes the episode, which the
  // storefront learns of from the API; the console's own reads are these.
  updateTag(tenantDashboardCacheTag(tenantId));
  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  redirect(
    `${encodePath("series", parsed.data.seriesPublicId, "episodes", parsed.data.episodePublicId)}?${
      decision === "approve" ? "review_approved" : "review_returned"
    }=1`
  );
};
