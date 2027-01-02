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
import { episodeCacheTag, episodesCacheTag } from "#lib/episode";
import {
  createEpisodeFreeWindow,
  deleteEpisodeFreeWindow,
  episodeFreeWindowsCacheTag,
} from "#lib/episode-free-window";
import { withReviewReopened } from "#lib/episode-review";
import { optionalTrimmedString, requiredRecordId } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { refusedForm } from "#lib/refused-form";
import { toScheduledPeriod } from "#lib/scheduled-period";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import type { EpisodeEditActionState } from "../episode-edit-types";
import {
  confirmEpisodeTarget,
  hiddenFormFields,
  hiddenParamsSchema,
  toFailure,
} from "./episode-form";

const freeWindowFormSchema = async (locale: Locale) => {
  const base = await hiddenParamsSchema(locale);

  return base.extend({
    endsAt: optionalTrimmedString(),
    startsAt: optionalTrimmedString(),
  });
};

const deleteFreeWindowSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const missing = t(
    "admin.series.episodes.free_windows.validation.free_window_missing"
  );

  return z.object({
    freeWindowId: requiredRecordId(missing),
    episodeId: requiredRecordId(
      t("admin.series.episodes.validation.episode_missing")
    ),
  });
};

export const createEpisodeFreeWindowAction = async (
  _prevState: EpisodeEditActionState,
  formData: FormData
): Promise<EpisodeEditActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await freeWindowFormSchema(locale);

  const fields = {
    ...hiddenFormFields,
    endsAt: { kind: "value", name: "ends_at" },
    startsAt: { kind: "value", name: "starts_at" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["episodeId", "episodePublicId", "seriesPublicId"],
      locale,
    });
  }

  const { episodeId, episodePublicId, seriesPublicId } = parsed.data;

  const period = await toScheduledPeriod(
    parsed.data,
    await readTenantTimeZone(tenantId),
    locale
  );

  if (!period.ok) {
    return period;
  }

  const mismatch = await confirmEpisodeTarget(
    { ...parsed.data, tenantId },
    locale
  );

  if (mismatch) {
    return toFailure(mismatch);
  }

  const result = await withAdminSessionReauth(() =>
    withReviewReopened({ episodeId, tenantId }, () =>
      createEpisodeFreeWindow(
        {
          endsAt: period.endsAt,
          startsAt: period.startsAt,
          episodeId,
          tenantId,
        },
        locale
      )
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(episodeFreeWindowsCacheTag(tenantId));
  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  redirect(
    `${encodePath("series", seriesPublicId, "episodes", episodePublicId)}?${
      result.reviewReopened ? "review_reopened" : "free_window_created"
    }=1`
  );
};

export const deleteEpisodeFreeWindowAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await deleteFreeWindowSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      freeWindowId: { kind: "value", name: "free_window_id" },
      episodeId: hiddenFormFields.episodeId,
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { freeWindowId, episodeId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    withReviewReopened({ episodeId, tenantId }, () =>
      deleteEpisodeFreeWindow({ freeWindowId, tenantId }, locale)
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The row goes from the list, so success is a toast rather than a message
  // left under a form that is gone. A window someone else deleted first leaves
  // the list too, which is why the tag is cleared on that outcome as well.
  updateTag(episodeFreeWindowsCacheTag(tenantId));
  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));
  const t = await getMessagesFor(locale);

  if (result.reviewReopened) {
    return {
      message: t("admin.series.episodes.review.reopened"),
      ok: true,
    };
  }

  return {
    message: result.alreadyDeleted
      ? t("admin.series.episodes.free_windows.errors.already_deleted")
      : t("admin.series.episodes.free_windows.deleted"),
    ok: true,
  };
};
