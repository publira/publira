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
import {
  episodeCacheTag,
  episodesCacheTag,
  updateEpisodeAvailability,
  updateEpisodePurchaseAvailability,
} from "#lib/episode";
import { withReviewReopened } from "#lib/episode-review";
import { getMessagesFor } from "#lib/messages";
import { PURCHASE_AVAILABILITY_OVERRIDES } from "#lib/purchase-availability";
import { EPISODE_AVAILABILITY_OVERRIDES } from "#lib/surface-availability";

import {
  confirmEpisodeTarget,
  hiddenFormFields,
  hiddenParamsSchema,
} from "./episode-form";

const availabilityFormSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    hiddenParamsSchema(locale),
  ]);

  return base.extend({
    // The empty value is the episode following its series.
    availability: z.enum(EPISODE_AVAILABILITY_OVERRIDES, {
      error: t("admin.series.episodes.validation.availability_invalid"),
    }),
  });
};

export const updateEpisodeAvailabilityAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await availabilityFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      availability: "value",
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { availability, episodeId, episodePublicId, seriesPublicId } =
    parsed.data;

  const mismatch = await confirmEpisodeTarget(
    { ...parsed.data, tenantId },
    locale
  );

  if (mismatch) {
    return { message: mismatch, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    withReviewReopened({ episodeId, tenantId }, () =>
      updateEpisodeAvailability({ availability, episodeId, tenantId }, locale)
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  redirect(
    `${encodePath("series", seriesPublicId, "episodes", episodePublicId)}?${
      result.reviewReopened ? "review_reopened" : "availability_updated"
    }=1`
  );
};

const purchaseAvailabilityFormSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    hiddenParamsSchema(locale),
  ]);

  return base.extend({
    // The empty value is the episode following its series.
    purchaseAvailability: z.enum(PURCHASE_AVAILABILITY_OVERRIDES, {
      error: t(
        "admin.series.episodes.validation.purchase_availability_invalid"
      ),
    }),
  });
};

export const updateEpisodePurchaseAvailabilityAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await purchaseAvailabilityFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      purchaseAvailability: { kind: "value", name: "purchase_availability" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { episodeId, episodePublicId, purchaseAvailability, seriesPublicId } =
    parsed.data;

  const mismatch = await confirmEpisodeTarget(
    { ...parsed.data, tenantId },
    locale
  );

  if (mismatch) {
    return { message: mismatch, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    withReviewReopened({ episodeId, tenantId }, () =>
      updateEpisodePurchaseAvailability(
        { episodeId, purchaseAvailability, tenantId },
        locale
      )
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  redirect(
    `${encodePath("series", seriesPublicId, "episodes", episodePublicId)}?${
      result.reviewReopened
        ? "review_reopened"
        : "purchase_availability_updated"
    }=1`
  );
};
