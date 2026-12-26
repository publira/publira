"use server";

import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath, parseInstant, toInstantIsoString } from "@publira/utils";
import { toFieldErrors, toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { eyeCatchAspectImageInvalidMessage } from "#components/eye-catch/aspects";
import type { EyeCatchAspectActionState } from "#components/eye-catch/types";
import { accessTicketsCacheTag } from "#lib/access-ticket";
import { getActionLocale } from "#lib/action-messages";
import { verifyAdminSession, withAdminSessionReauth } from "#lib/auth-session";
import { deleteConfirmedRecord } from "#lib/confirmed-deletion";
import { CROP_RECT_FIELD } from "#lib/crop-rect";
import { assertSameOrigin } from "#lib/csrf";
import { tenantDashboardCacheTag } from "#lib/dashboard";
import {
  deleteEpisode,
  deleteEpisodeEyeCatchImage,
  deleteEpisodeImage,
  deleteEpisodeTranslation,
  episodeCacheTag,
  episodesCacheTag,
  getEpisodeForTenant,
  renewEpisodeImageUrls,
  reorderEpisodeImages,
  updateEpisodeAvailability,
  updateEpisodeLayout,
  updateEpisodePricing,
  updateEpisodePurchaseAvailability,
  replaceEpisodeCredits,
  updateEpisodePublishSchedule,
  updateEpisodeTitle,
  uploadEpisodeEyeCatchAspectImage,
  uploadEpisodeEyeCatchImage,
} from "#lib/episode";
import {
  createEpisodeCampaignPrice,
  deleteEpisodeCampaignPrice,
  episodeCampaignPricesCacheTag,
} from "#lib/episode-campaign-price";
import {
  createEpisodeFreeWindow,
  deleteEpisodeFreeWindow,
  episodeFreeWindowsCacheTag,
} from "#lib/episode-free-window";
import { previewPageCountFor } from "#lib/episode-preview";
import { parseEpisodeRental } from "#lib/episode-rental";
import {
  approveEpisode,
  returnEpisode,
  submitEpisodeForReview,
} from "#lib/episode-review";
import {
  creditShareBpsSchema,
  flagOneFormSchema,
  isFormText,
  jsonStringArrayFormSchema,
  nonNegativeIntFormSchema,
  optionalCropRectFormSchema,
  optionalTrimmedString,
  requiredPublicId,
  requiredRecordId,
  requiredTrimmedString,
  spreadStartPageFormSchema,
} from "#lib/form-schemas";
import { imageUploadFileSchema } from "#lib/image-upload";
import { getMessagesFor } from "#lib/messages";
import {
  parseCampaignPrice,
  parseTenantPrice,
  rawPriceFormSchema,
} from "#lib/price-action";
import { promotionCodesCacheTag } from "#lib/promotion-code";
import { purchasesCacheTag } from "#lib/purchase";
import { PURCHASE_AVAILABILITY_OVERRIDES } from "#lib/purchase-availability";
import { READING_DIRECTIONS } from "#lib/reading-layout";
import { toScheduledPeriod } from "#lib/scheduled-period";
import { EPISODE_AVAILABILITY_OVERRIDES } from "#lib/surface-availability";
import { readTenantTimeZone } from "#lib/tenant-timezone";
import { translationEditPath } from "#lib/translation-locales";
import { volumesCacheTag } from "#lib/volume";

import type { EpisodeReorderResult } from "../../episode-types";
import type {
  EpisodeDeleteActionState,
  EpisodeEditActionState,
} from "../episode-edit-types";

const hiddenParamsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    episodeId: requiredRecordId(
      t("admin.series.episodes.validation.episode_missing")
    ),
    episodePublicId: requiredPublicId(
      t("admin.series.episodes.validation.episode_missing")
    ),
    seriesPublicId: requiredPublicId(
      t("admin.series.episodes.validation.series_missing")
    ),
    tenantId: requiredTrimmedString(
      t("admin.series.episodes.validation.tenant_missing")
    ),
  });
};

const scheduleFormSchema = async (locale: Locale) => {
  const base = await hiddenParamsSchema(locale);

  return base.extend({
    publishAt: optionalTrimmedString(),
  });
};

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
    tenantId: requiredTrimmedString(
      t("admin.series.episodes.validation.tenant_missing")
    ),
  });
};

const campaignPriceFormSchema = async (locale: Locale) => {
  const base = await hiddenParamsSchema(locale);

  return base.extend({
    endsAt: optionalTrimmedString(),
    // Read once the tenant's currency is known.
    price: rawPriceFormSchema,
    // The currency the form showed the price in.
    priceCurrency: rawPriceFormSchema,
    startsAt: optionalTrimmedString(),
  });
};

const deleteCampaignPriceSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const missing = t(
    "admin.series.episodes.campaign_prices.validation.campaign_price_missing"
  );

  return z.object({
    campaignPriceId: requiredRecordId(missing),
    tenantId: requiredTrimmedString(
      t("admin.series.episodes.validation.tenant_missing")
    ),
  });
};

const creditsFormSchema = async (locale: Locale) => {
  const [base, t] = await Promise.all([
    hiddenParamsSchema(locale),
    getMessagesFor(locale),
  ]);

  const message = t("admin.series.episodes.validation.creator_credits_invalid");

  return base.extend({
    creatorCredits: z.preprocess(
      (value) => {
        if (!isFormText(value) || value.trim() === "") {
          return [];
        }

        try {
          return JSON.parse(value);
        } catch {
          return null;
        }
      },
      z.array(
        z.object({
          creatorId: requiredRecordId(message),
          roleId: requiredRecordId(message),
          shareBps: creditShareBpsSchema(message),
        }),
        { error: message }
      )
    ),
  });
};

const reorderImagesSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    episodeId: requiredRecordId(
      t("admin.series.episodes.validation.sort_data_missing")
    ),
    episodePublicId: requiredPublicId(
      t("admin.series.episodes.validation.sort_data_missing")
    ),
    orderedImageIds: jsonStringArrayFormSchema,
    seriesPublicId: requiredPublicId(
      t("admin.series.episodes.validation.sort_data_missing")
    ),
    tenantId: requiredTrimmedString(
      t("admin.series.episodes.validation.sort_data_missing")
    ),
  });
};

const hiddenFormFields = {
  episodeId: { kind: "value", name: "episode_id" },
  episodePublicId: { kind: "value", name: "episode_public_id" },
  seriesPublicId: { kind: "value", name: "series_public_id" },
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

/**
 * Refuses a save whose URL-named episode is not the one its internal ID
 * addresses: the save acts on the ID and redirects to the URL, so a mismatched
 * pair would change one episode and show another.
 */
const confirmEpisodeTarget = async (
  target: {
    episodeId: string;
    episodePublicId: string;
    seriesPublicId: string;
    tenantId: string;
  },
  locale: Locale
): Promise<string | undefined> => {
  await verifyAdminSession(target.tenantId);

  const result = await getEpisodeForTenant(
    {
      publicId: target.episodePublicId,
      seriesPublicId: target.seriesPublicId,
      tenantId: target.tenantId,
    },
    locale
  );

  if (result.ok && result.episode.id === target.episodeId) {
    return;
  }

  if (!result.ok && "message" in result && result.message) {
    return result.message;
  }

  const t = await getMessagesFor(locale);

  return t("admin.series.episodes.validation.episode_missing");
};

/** A step of an Action that stops it with a form message. */
interface ActionFailure {
  message: string;
  ok: false;
}

const toFailure = (message: string): ActionFailure => ({
  message,
  ok: false,
});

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

export const updateEpisodeScheduleAction = async (
  _prevState: EpisodeEditActionState,
  formData: FormData
): Promise<EpisodeEditActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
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
    parsed.data.tenantId,
    locale
  );

  if (!schedule.ok) {
    return schedule;
  }

  const mismatch = await confirmEpisodeTarget(parsed.data, locale);

  if (mismatch) {
    return toFailure(mismatch);
  }

  const result = await withAdminSessionReauth(() =>
    updateEpisodePublishSchedule(
      {
        episodeId: parsed.data.episodeId,
        publishAt: schedule.iso,
        tenantId: parsed.data.tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(tenantDashboardCacheTag(parsed.data.tenantId));
  updateTag(episodesCacheTag(parsed.data.tenantId));
  updateTag(episodeCacheTag(parsed.data.tenantId, parsed.data.episodeId));

  redirect(
    `${encodePath("series", parsed.data.seriesPublicId, "episodes", parsed.data.episodePublicId)}?schedule_updated=1`
  );
};

/**
 * Submits an episode that was returned, or one scheduled before the tenant
 * required review, without moving its time. Saving a time submits it as well,
 * through {@link updateEpisodeScheduleAction}.
 */
export const submitEpisodeForReviewAction = async (
  _prevState: EpisodeEditActionState,
  formData: FormData
): Promise<EpisodeEditActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await hiddenParamsSchema(locale);

  const parsed = schema.safeParse(toFormDataInput(formData, hiddenFormFields));

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const mismatch = await confirmEpisodeTarget(parsed.data, locale);

  if (mismatch) {
    return toFailure(mismatch);
  }

  const result = await withAdminSessionReauth(() =>
    submitEpisodeForReview(
      { episodeId: parsed.data.episodeId, tenantId: parsed.data.tenantId },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(tenantDashboardCacheTag(parsed.data.tenantId));
  updateTag(episodesCacheTag(parsed.data.tenantId));
  updateTag(episodeCacheTag(parsed.data.tenantId, parsed.data.episodeId));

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
  const locale = await getActionLocale(formData);
  const schema = await reviewDecisionFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      comment: { kind: "value", name: "comment" },
      decision: { kind: "value", name: "decision" },
    })
  );

  if (!parsed.success) {
    return {
      fieldErrors: toFieldErrors(parsed.error),
      message: toFormErrorMessage(parsed.error, { locale }),
      ok: false,
    };
  }

  const mismatch = await confirmEpisodeTarget(parsed.data, locale);

  if (mismatch) {
    return toFailure(mismatch);
  }

  const { comment, decision, episodeId, tenantId } = parsed.data;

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

const titleFormSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    hiddenParamsSchema(locale),
  ]);

  return base.extend({
    title: requiredTrimmedString(
      t("admin.series.episodes.validation.title_required")
    ),
    // Blank writes the tenant's default language, which is what the API takes
    // an absent one for.
    translationLocale: z.preprocess(
      (value) => (value === "" ? undefined : value),
      z
        .enum(getLocales(), {
          error: t("admin.series.episodes.translations.locale_invalid"),
        })
        .optional()
    ),
  });
};

const deleteTranslationSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    hiddenParamsSchema(locale),
  ]);

  return base.extend({
    translationLocale: z.enum(getLocales(), {
      error: t("admin.series.episodes.translations.locale_invalid"),
    }),
  });
};

export const updateEpisodeTitleAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await titleFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      title: "value",
      translationLocale: { kind: "value", name: "translation_locale" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const {
    episodeId,
    episodePublicId,
    seriesPublicId,
    tenantId,
    title,
    translationLocale,
  } = parsed.data;

  const mismatch = await confirmEpisodeTarget(parsed.data, locale);

  if (mismatch) {
    return { message: mismatch, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    updateEpisodeTitle(
      { episodeId, tenantId, title, translationLocale },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));
  // The access tickets and the purchases name the episode they open.
  updateTag(accessTicketsCacheTag(tenantId));
  updateTag(purchasesCacheTag(tenantId));

  redirect(
    translationEditPath(
      encodePath("series", seriesPublicId, "episodes", episodePublicId),
      translationLocale,
      "title_updated"
    )
  );
};

/**
 * Deletes the episode's title in one language, and opens the episode on the
 * translation the screen picks without one.
 */
export const deleteEpisodeTranslationAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await deleteTranslationSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      translationLocale: { kind: "value", name: "translation_locale" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const {
    episodeId,
    episodePublicId,
    seriesPublicId,
    tenantId,
    translationLocale,
  } = parsed.data;

  const mismatch = await confirmEpisodeTarget(parsed.data, locale);

  if (mismatch) {
    return { message: mismatch, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    deleteEpisodeTranslation({ episodeId, tenantId, translationLocale }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));
  // The access tickets and the purchases name the episode they open, and the
  // translation deleted may be the one they named it in.
  updateTag(accessTicketsCacheTag(tenantId));
  updateTag(purchasesCacheTag(tenantId));

  redirect(
    translationEditPath(
      encodePath("series", seriesPublicId, "episodes", episodePublicId),
      undefined,
      "translation_deleted"
    )
  );
};

const deleteEpisodeSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    hiddenParamsSchema(locale),
  ]);

  return base.extend({
    seriesId: requiredRecordId(
      t("admin.series.episodes.validation.series_missing")
    ),
    // Compared as it was typed, as the dialog compares it.
    titleConfirmation: z.string().catch(""),
  });
};

/**
 * Deletes the episode once the title typed into the dialog is the one it has,
 * then leaves for the series' episode list.
 */
export const deleteEpisodeAction = async (
  _prevState: EpisodeDeleteActionState,
  formData: FormData
): Promise<EpisodeDeleteActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await deleteEpisodeSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      seriesId: { kind: "value", name: "series_id" },
      titleConfirmation: { kind: "value", name: "title_confirmation" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const {
    episodeId,
    episodePublicId,
    seriesId,
    seriesPublicId,
    tenantId,
    titleConfirmation,
  } = parsed.data;

  await verifyAdminSession(tenantId);

  const t = await getMessagesFor(locale);

  const refusal = await deleteConfirmedRecord({
    id: episodeId,
    idMismatchMessage: t("admin.series.episodes.validation.episode_missing"),
    nameConfirmation: titleConfirmation,
    nameMismatchMessage: t("admin.series.episodes.delete.title_mismatch"),
    read: async () => {
      const result = await getEpisodeForTenant(
        { publicId: episodePublicId, seriesPublicId, tenantId },
        locale
      );

      if (!result.ok) {
        return {
          message:
            "message" in result && result.message
              ? result.message
              : t("admin.series.episodes.validation.episode_missing"),
          ok: false,
        };
      }

      return {
        ok: true,
        target: { id: result.episode.id, name: result.episode.title },
      };
    },
    remove: () => deleteEpisode({ episodeId, tenantId }, locale),
  });

  if (refusal) {
    return refusal;
  }

  updateTag(tenantDashboardCacheTag(tenantId));
  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));
  // What was the episode's alone went with it: its free reading periods and
  // campaign prices, its place in a volume never on sale, and the promotion
  // codes for it nobody redeemed.
  updateTag(episodeFreeWindowsCacheTag(tenantId));
  updateTag(episodeCampaignPricesCacheTag(tenantId));
  updateTag(volumesCacheTag(tenantId, seriesId));
  updateTag(promotionCodesCacheTag(tenantId));

  redirect(`${encodePath("series", seriesPublicId, "episodes")}?deleted=1`);
};

const pricingFormSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    hiddenParamsSchema(locale),
  ]);

  return base.extend({
    previewPageCount: nonNegativeIntFormSchema(
      t("admin.series.episodes.validation.preview_page_count_invalid")
    ),
    // Read once the tenant's currency is known.
    price: rawPriceFormSchema,
    // The currency the form showed the price in.
    priceCurrency: rawPriceFormSchema,
    readingPeriodHours: nonNegativeIntFormSchema(
      t("admin.series.episodes.validation.reading_period_invalid")
    ),
    // Read once the price is, which the rental is checked against.
    rentalPeriodHours: optionalTrimmedString(),
    rentalPrice: rawPriceFormSchema,
  });
};

export const updateEpisodePricingAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await pricingFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      previewPageCount: { kind: "value", name: "preview_page_count" },
      price: "value",
      priceCurrency: { kind: "value", name: "price_currency" },
      readingPeriodHours: { kind: "value", name: "reading_period_hours" },
      rentalPeriodHours: { kind: "value", name: "rental_period_hours" },
      rentalPrice: { kind: "value", name: "rental_price" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const {
    episodeId,
    episodePublicId,
    previewPageCount,
    price,
    priceCurrency,
    readingPeriodHours,
    rentalPeriodHours,
    rentalPrice,
    seriesPublicId,
    tenantId,
  } = parsed.data;

  const mismatch = await confirmEpisodeTarget(parsed.data, locale);

  if (mismatch) {
    return { message: mismatch, ok: false };
  }

  const parsedPrice = await parseTenantPrice(
    price,
    priceCurrency,
    tenantId,
    locale
  );

  if (!parsedPrice.ok) {
    return { message: parsedPrice.message, ok: false };
  }

  const rental = await parseEpisodeRental(
    {
      currency: parsedPrice.currency,
      price: parsedPrice.value,
      rentalPeriodHours,
      rentalPrice,
    },
    locale
  );

  if (!rental.ok) {
    return { message: rental.message, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    updateEpisodePricing(
      {
        currency: parsedPrice.currency,
        previewPageCount: previewPageCountFor(
          parsedPrice.value,
          previewPageCount
        ),
        price: parsedPrice.value,
        rentalPeriodHours: rental.rentalPeriodHours,
        rentalPrice: rental.rentalPrice,
        episodeId,
        readingPeriodHours,
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  redirect(
    `${encodePath("series", seriesPublicId, "episodes", episodePublicId)}?pricing_updated=1`
  );
};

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
  const locale = await getActionLocale(formData);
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

  const { availability, episodeId, episodePublicId, seriesPublicId, tenantId } =
    parsed.data;

  const mismatch = await confirmEpisodeTarget(parsed.data, locale);

  if (mismatch) {
    return { message: mismatch, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    updateEpisodeAvailability({ availability, episodeId, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  redirect(
    `${encodePath("series", seriesPublicId, "episodes", episodePublicId)}?availability_updated=1`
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
  const locale = await getActionLocale(formData);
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

  const {
    episodeId,
    episodePublicId,
    purchaseAvailability,
    seriesPublicId,
    tenantId,
  } = parsed.data;

  const mismatch = await confirmEpisodeTarget(parsed.data, locale);

  if (mismatch) {
    return { message: mismatch, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    updateEpisodePurchaseAvailability(
      { episodeId, purchaseAvailability, tenantId },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  redirect(
    `${encodePath("series", seriesPublicId, "episodes", episodePublicId)}?purchase_availability_updated=1`
  );
};

const layoutFormSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    hiddenParamsSchema(locale),
  ]);

  const spreadStartInvalid = t(
    "admin.series.episodes.validation.spread_start_invalid"
  );

  return base.extend({
    // The empty value is the episode following its series.
    readingDirection: z.enum(["", ...READING_DIRECTIONS], {
      error: t("admin.series.episodes.validation.reading_direction_invalid"),
    }),
    spreadStart: z.discriminatedUnion(
      "source",
      [
        z.object({ source: z.literal("series") }),
        z.object({
          page: spreadStartPageFormSchema(spreadStartInvalid),
          source: z.literal("episode"),
        }),
      ],
      { error: spreadStartInvalid }
    ),
  });
};

export const updateEpisodeLayoutAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await layoutFormSchema(locale);

  const input = toFormDataInput(formData, {
    ...hiddenFormFields,
    readingDirection: { kind: "value", name: "reading_direction" },
    spreadStartPage: { kind: "value", name: "spread_start_page" },
    spreadStartSource: { kind: "value", name: "spread_start_source" },
  });

  const parsed = schema.safeParse({
    ...input,
    spreadStart: {
      page: input.spreadStartPage,
      source: input.spreadStartSource,
    },
  });

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const {
    episodeId,
    episodePublicId,
    readingDirection,
    seriesPublicId,
    spreadStart,
  } = parsed.data;

  const mismatch = await confirmEpisodeTarget(parsed.data, locale);

  if (mismatch) {
    return { message: mismatch, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    updateEpisodeLayout(
      {
        episodeId,
        readingDirection,
        spreadStartIndex:
          spreadStart.source === "episode" ? spreadStart.page : undefined,
        tenantId: parsed.data.tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(parsed.data.tenantId));
  updateTag(episodeCacheTag(parsed.data.tenantId, episodeId));

  redirect(
    `${encodePath("series", seriesPublicId, "episodes", episodePublicId)}?layout_updated=1`
  );
};

export const replaceEpisodeCreditsAction = async (
  _prevState: EpisodeEditActionState,
  formData: FormData
): Promise<EpisodeEditActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await creditsFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      creatorCredits: { kind: "value", name: "creator_credits" },
    })
  );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const mismatch = await confirmEpisodeTarget(parsed.data, locale);

  if (mismatch) {
    return toFailure(mismatch);
  }

  const result = await withAdminSessionReauth(() =>
    replaceEpisodeCredits(
      {
        creatorCredits: parsed.data.creatorCredits,
        episodeId: parsed.data.episodeId,
        tenantId: parsed.data.tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(episodesCacheTag(parsed.data.tenantId));
  updateTag(episodeCacheTag(parsed.data.tenantId, parsed.data.episodeId));
  redirect(
    `${encodePath("series", parsed.data.seriesPublicId, "episodes", parsed.data.episodePublicId)}?credits_updated=1`
  );
};

const eyeCatchTargetSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    episodeId: requiredRecordId(
      t("admin.series.episodes.validation.episode_missing")
    ),
    tenantId: requiredTrimmedString(
      t("admin.series.episodes.validation.tenant_missing")
    ),
  });
};

const eyeCatchTargetFormFields = {
  episodeId: { kind: "value", name: "episode_id" },
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

/**
 * Uploads a whole eye-catch for the episode, or takes the one it has away.
 * The two are separate RPCs, so the delete toggle decides which one runs.
 *
 * It answers on the screen that submitted rather than redirecting: the save
 * refreshes the episode, and the stored variants come back on the same tab.
 */
export const updateEpisodeEyeCatchAction = async (
  _prevState: EpisodeEditActionState,
  formData: FormData
): Promise<EpisodeEditActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, base, imageFile] = await Promise.all([
    getMessagesFor(locale),
    eyeCatchTargetSchema(locale),
    imageUploadFileSchema(locale),
  ]);

  const parsed = base
    .extend({
      clearEyeCatchImage: flagOneFormSchema,
      currentEyeCatchImageUpdatedAt: optionalTrimmedString(),
      eyeCatchImage: imageFile.optional(),
    })
    .safeParse(
      toFormDataInput(formData, {
        ...eyeCatchTargetFormFields,
        clearEyeCatchImage: { kind: "value", name: "clear_eye_catch_image" },
        currentEyeCatchImageUpdatedAt: {
          kind: "value",
          name: "current_eye_catch_image_updated_at",
        },
        eyeCatchImage: { kind: "file", name: "eye_catch_image" },
      })
    );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const {
    clearEyeCatchImage,
    currentEyeCatchImageUpdatedAt,
    episodeId,
    eyeCatchImage,
    tenantId,
  } = parsed.data;

  if (clearEyeCatchImage) {
    const result = await withAdminSessionReauth(() =>
      deleteEpisodeEyeCatchImage({ episodeId, tenantId }, locale)
    );

    if (!result.ok) {
      return toFailure(result.message);
    }
  } else {
    if (!eyeCatchImage) {
      return toFailure(t("admin.series.episodes.eye_catch.choice_required"));
    }

    const result = await withAdminSessionReauth(async () =>
      uploadEpisodeEyeCatchImage(
        {
          imageContentType: eyeCatchImage.type,
          imageData: new Uint8Array(await eyeCatchImage.arrayBuffer()),
          episodeId,
          tenantId,
        },
        locale
      )
    );

    if (!result.ok) {
      return toFailure(result.message);
    }

    if (result.episode.eyeCatchImageVariants.length === 0) {
      return toFailure(t("admin.series.episodes.eye_catch.variants_missing"));
    }

    if (
      currentEyeCatchImageUpdatedAt.length > 0 &&
      result.episode.eyeCatchImageUpdatedAt === currentEyeCatchImageUpdatedAt
    ) {
      return toFailure(
        t("admin.series.episodes.eye_catch.upload_not_reflected")
      );
    }
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  return {
    message: t("admin.series.episodes.eye_catch.updated"),
    ok: true,
  };
};

export const uploadEpisodeEyeCatchAspectImageAction = async (
  _prevState: EyeCatchAspectActionState,
  formData: FormData
): Promise<EyeCatchAspectActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, base, imageFile] = await Promise.all([
    getMessagesFor(locale),
    eyeCatchTargetSchema(locale),
    imageUploadFileSchema(locale),
  ]);

  const parsed = base
    .extend({
      aspectImage: imageFile.optional(),
      crop: optionalCropRectFormSchema(t("admin.image_crop.invalid")),
      variantType: requiredTrimmedString(
        t("admin.eye_catch.aspect.variant_type_missing")
      ),
    })
    .safeParse(
      toFormDataInput(formData, {
        ...eyeCatchTargetFormFields,
        aspectImage: { kind: "file", name: "aspect_image" },
        crop: { kind: "value", name: CROP_RECT_FIELD },
        variantType: { kind: "value", name: "variant_type" },
      })
    );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const { aspectImage, crop, episodeId, tenantId, variantType } = parsed.data;

  if (!aspectImage) {
    return toFailure(t("admin.eye_catch.aspect.image_required"));
  }

  const result = await withAdminSessionReauth(async () =>
    uploadEpisodeEyeCatchAspectImage(
      {
        imageContentType: aspectImage.type,
        imageData: new Uint8Array(await aspectImage.arrayBuffer()),
        crop,
        episodeId,
        tenantId,
        variantType,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(
      "imageRejected" in result
        ? eyeCatchAspectImageInvalidMessage(t, variantType)
        : result.message
    );
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  return {
    message: t("admin.eye_catch.aspect.uploaded"),
    ok: true,
  };
};

export const reorderEpisodeImagesAction = async (
  formData: FormData
): Promise<EpisodeReorderResult> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    reorderImagesSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      orderedImageIds: { kind: "value", name: "ordered_image_ids" },
    })
  );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, {
        fallback: t("admin.series.episodes.validation.sort_data_missing"),
        locale,
      }),
      ok: false,
    };
  }

  if (parsed.data.orderedImageIds.length === 0) {
    return {
      message: t("admin.series.episodes.validation.no_images_to_sort"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    reorderEpisodeImages(
      {
        episodeId: parsed.data.episodeId,
        imageIds: parsed.data.orderedImageIds,
        tenantId: parsed.data.tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    if (result.conflict) {
      updateTag(episodeCacheTag(parsed.data.tenantId, parsed.data.episodeId));
    }

    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(parsed.data.tenantId));
  updateTag(episodeCacheTag(parsed.data.tenantId, parsed.data.episodeId));

  return {
    ok: true,
  };
};

const deleteImageSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    episodeId: requiredRecordId(
      t("admin.series.episodes.validation.episode_missing")
    ),
    imageId: requiredRecordId(
      t("admin.series.episodes.validation.image_missing")
    ),
    tenantId: requiredTrimmedString(
      t("admin.series.episodes.validation.tenant_missing")
    ),
  });
};

export const deleteEpisodeImageAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await deleteImageSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      episodeId: { kind: "value", name: "episode_id" },
      imageId: { kind: "value", name: "image_id" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    deleteEpisodeImage(parsed.data, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The page goes from the grid with the button in it, so success is a toast
  // rather than a message left under a form that is gone.
  updateTag(episodesCacheTag(parsed.data.tenantId));
  updateTag(episodeCacheTag(parsed.data.tenantId, parsed.data.episodeId));
  const t = await getMessagesFor(locale);

  return { message: t("admin.series.episodes.image_delete.deleted"), ok: true };
};

export const createEpisodeFreeWindowAction = async (
  _prevState: EpisodeEditActionState,
  formData: FormData
): Promise<EpisodeEditActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await freeWindowFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      endsAt: { kind: "value", name: "ends_at" },
      startsAt: { kind: "value", name: "starts_at" },
    })
  );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const { episodeId, episodePublicId, seriesPublicId, tenantId } = parsed.data;

  const period = await toScheduledPeriod(
    parsed.data,
    await readTenantTimeZone(tenantId),
    locale
  );

  if (!period.ok) {
    return toFailure(period.message);
  }

  const mismatch = await confirmEpisodeTarget(parsed.data, locale);

  if (mismatch) {
    return toFailure(mismatch);
  }

  const result = await withAdminSessionReauth(() =>
    createEpisodeFreeWindow(
      {
        endsAt: period.endsAt,
        startsAt: period.startsAt,
        episodeId,
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(episodeFreeWindowsCacheTag(tenantId));

  redirect(
    `${encodePath("series", seriesPublicId, "episodes", episodePublicId)}?free_window_created=1`
  );
};

export const deleteEpisodeFreeWindowAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await deleteFreeWindowSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      freeWindowId: { kind: "value", name: "free_window_id" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    deleteEpisodeFreeWindow(parsed.data, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The row goes from the list, so success is a toast rather than a message
  // left under a form that is gone. A window someone else deleted first leaves
  // the list too, which is why the tag is cleared on that outcome as well.
  updateTag(episodeFreeWindowsCacheTag(parsed.data.tenantId));
  const t = await getMessagesFor(locale);

  return {
    message: result.alreadyDeleted
      ? t("admin.series.episodes.free_windows.already_deleted")
      : t("admin.series.episodes.free_windows.deleted"),
    ok: true,
  };
};

export const createEpisodeCampaignPriceAction = async (
  _prevState: EpisodeEditActionState,
  formData: FormData
): Promise<EpisodeEditActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await campaignPriceFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...hiddenFormFields,
      endsAt: { kind: "value", name: "ends_at" },
      price: "value",
      priceCurrency: { kind: "value", name: "price_currency" },
      startsAt: { kind: "value", name: "starts_at" },
    })
  );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const { episodeId, episodePublicId, seriesPublicId, tenantId } = parsed.data;

  const period = await toScheduledPeriod(
    parsed.data,
    await readTenantTimeZone(tenantId),
    locale
  );

  if (!period.ok) {
    return toFailure(period.message);
  }

  const mismatch = await confirmEpisodeTarget(parsed.data, locale);

  if (mismatch) {
    return toFailure(mismatch);
  }

  const price = await parseCampaignPrice(parsed.data, tenantId, locale);

  if (!price.ok) {
    return toFailure(price.message);
  }

  // Whether the price undercuts the episode's own is left to the API, which
  // compares it with the price stored now rather than the one this form was
  // rendered beside.
  const result = await withAdminSessionReauth(() =>
    createEpisodeCampaignPrice(
      {
        currency: price.currency,
        endsAt: period.endsAt,
        price: price.value,
        startsAt: period.startsAt,
        episodeId,
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(episodeCampaignPricesCacheTag(tenantId));

  redirect(
    `${encodePath("series", seriesPublicId, "episodes", episodePublicId)}?campaign_price_created=1`
  );
};

export const deleteEpisodeCampaignPriceAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await deleteCampaignPriceSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      campaignPriceId: { kind: "value", name: "campaign_price_id" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    deleteEpisodeCampaignPrice(parsed.data, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The row goes from the list, so success is a toast rather than a message
  // left under a form that is gone. A campaign someone else deleted first
  // leaves the list too, which is why the tag is cleared on that outcome as
  // well.
  updateTag(episodeCampaignPricesCacheTag(parsed.data.tenantId));
  const t = await getMessagesFor(locale);

  return {
    message: result.alreadyDeleted
      ? t("admin.series.episodes.campaign_prices.already_deleted")
      : t("admin.series.episodes.campaign_prices.deleted"),
    ok: true,
  };
};

const renewPreviewUrlsSchema = z.object({
  episodeId: z.guid(),
  tenantId: z.string().trim().min(1),
});

/**
 * Fresh image URLs for the preview, by image id, for pages whose URLs' admin
 * media tokens expired while the screen stayed open. An empty answer leaves
 * those pages failed, with their reload control.
 */
export const renewEpisodePreviewUrlsAction = async (
  tenantId: string,
  episodeId: string
): Promise<Record<string, string>> => {
  // This Server Action only reads; the same-origin check applies to mutations.
  const parsed = renewPreviewUrlsSchema.safeParse({ episodeId, tenantId });

  if (!parsed.success) {
    return {};
  }

  // The tenant comes from the client, so the session is checked against it.
  await verifyAdminSession(parsed.data.tenantId);

  return (await renewEpisodeImageUrls(parsed.data)) ?? {};
};
