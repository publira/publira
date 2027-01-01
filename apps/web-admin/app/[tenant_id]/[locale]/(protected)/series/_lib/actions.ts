"use server";

import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath, toInstantIsoString } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import type { FormDataFieldSpec } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { EyeCatchAspectActionState } from "#components/eye-catch/types";
import { uploadAspectImage } from "#components/eye-catch/upload-aspect-image";
import { accessTicketsCacheTag } from "#lib/access-ticket";
import { getActionContext } from "#lib/action-messages";
import { verifyAdminSession, withAdminSessionReauth } from "#lib/auth-session";
import { deleteConfirmedRecord } from "#lib/confirmed-deletion";
import { assertSameOrigin } from "#lib/csrf";
import { tenantDashboardCacheTag } from "#lib/dashboard";
import { episodeFreeWindowsCacheTag } from "#lib/episode-free-window";
import { unconfirmedImageMessage } from "#lib/eye-catch-image";
import {
  boundedIntFormSchema,
  checkboxOnFormSchema,
  creatorCreditListFormSchema,
  flagOneFormSchema,
  isFormText,
  nonNegativeIntFormSchema,
  optionalTrimmedString,
  recordIdListFormSchema,
  requiredPublicId,
  requiredRecordId,
  requiredTrimmedString,
  spreadStartPageFormSchema,
  trimmedStringListFormSchema,
} from "#lib/form-schemas";
import { artworkUploadFileSchema, readImageUpload } from "#lib/image-upload";
import { MAX_INT32 } from "#lib/int32";
import { getMessagesFor } from "#lib/messages";
import { promotionCodesCacheTag } from "#lib/promotion-code";
import { purchasesCacheTag } from "#lib/purchase";
import { PURCHASE_AVAILABILITY_OVERRIDES } from "#lib/purchase-availability";
import { READING_DIRECTIONS } from "#lib/reading-layout";
import { refusedField, refusedForm } from "#lib/refused-form";
import type { RefusedForm } from "#lib/refused-form";
import {
  createSeries,
  deleteSeries,
  deleteSeriesTranslation,
  getSeriesForTenant,
  saveSeriesEyeCatchImage,
  seriesCacheTag,
  seriesListCacheTag,
  updateSeries,
  uploadSeriesEyeCatchAspectImage,
} from "#lib/series";
import { MAX_SERIES_BUNDLE_DISCOUNT_PERCENT } from "#lib/series-bundle-discount";
import {
  MAX_SERIES_TAGS,
  SERIES_AGE_RATING_VALUES,
  SERIES_STATUS_VALUES,
} from "#lib/series-classification";
import { SERIES_COMMENT_MODES } from "#lib/series-comment-mode";
import {
  seriesFreeAfterSettingsCacheTag,
  updateSeriesFreeAfterSettings,
} from "#lib/series-free-after";
import { MAX_FREE_AFTER_DAYS } from "#lib/series-free-after-shared";
import {
  seriesWaitFreeSettingsCacheTag,
  updateSeriesWaitFreeSettings,
} from "#lib/series-wait-free";
import { MAX_WAIT_FREE_HOURS } from "#lib/series-wait-free-shared";
import { SURFACE_AVAILABILITIES } from "#lib/surface-availability";
import { readTenantTimeZone } from "#lib/tenant-timezone";
import { translationEditPath } from "#lib/translation-locales";

import type { SeriesDeleteActionState } from "../series-types";

/**
 * A weekday as the form posts it: one decimal digit, 0 (Sunday) to 6. Anything
 * else is dropped rather than coerced — `Number("")` is 0, which would put
 * Sunday on a schedule nobody chose.
 */
const WEEKDAY_VALUE_RE = /^[0-6]$/u;

const scheduleWeekdaysFormSchema = z
  .array(z.string())
  .transform((values) =>
    [
      ...new Set(
        values.flatMap((value) =>
          WEEKDAY_VALUE_RE.test(value.trim()) ? [Number(value.trim())] : []
        )
      ),
    ].toSorted((a, b) => a - b)
  );

/**
 * `published_at` arrives either as an absolute timestamp (the form resolves
 * the wall clock against the zone it was rendered in) or as a leftover
 * zone-less `datetime-local` value, which is read in the tenant's current
 * display zone.
 */
const seriesCommonSchema = async (locale: Locale) => {
  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    artworkUploadFileSchema(locale),
  ]);

  return z.object({
    ageRating: z.enum(SERIES_AGE_RATING_VALUES, {
      error: t("admin.series.validation.age_rating_invalid"),
    }),
    availability: z.enum(SURFACE_AVAILABILITIES, {
      error: t("admin.series.validation.availability_invalid"),
    }),
    bundleDiscountPercent: nonNegativeIntFormSchema(
      t("admin.series.validation.bundle_discount_invalid")
    ).refine(
      (percent) => percent <= MAX_SERIES_BUNDLE_DISCOUNT_PERCENT,
      t("admin.series.validation.bundle_discount_invalid")
    ),
    // The empty value is one of the four: it is the series stating no mode of
    // its own and so following the tenant's.
    commentMode: z.enum(SERIES_COMMENT_MODES, {
      error: t("admin.series.validation.comment_mode_invalid"),
    }),
    creatorCredits: creatorCreditListFormSchema(
      t("admin.series.validation.creator_credits_invalid")
    ),
    eyeCatchImage: imageFile.optional(),
    genreIds: recordIdListFormSchema,
    labelId: requiredRecordId(t("admin.series.validation.label_required")),
    // A series is published when its publication time is set, so the form posts
    // no flag of its own.
    publishedAt: optionalTrimmedString(),
    // The empty value follows the tenant's default.
    purchaseAvailability: z.enum(PURCHASE_AVAILABILITY_OVERRIDES, {
      error: t("admin.series.validation.purchase_availability_invalid"),
    }),
    readingDirection: z.enum(READING_DIRECTIONS, {
      error: t("admin.series.validation.reading_direction_invalid"),
    }),
    readingPeriodHours: nonNegativeIntFormSchema(
      t("admin.series.validation.reading_period_invalid")
    ),
    rentalPeriodHours: nonNegativeIntFormSchema(
      t("admin.series.validation.rental_period_invalid")
    ),
    scheduleWeekdays: scheduleWeekdaysFormSchema,
    spreadStartIndex: spreadStartPageFormSchema(
      t("admin.series.validation.spread_start_invalid")
    ),
    status: z.enum(SERIES_STATUS_VALUES, {
      error: t("admin.series.validation.status_invalid"),
    }),
    synopsis: requiredTrimmedString(
      t("admin.series.validation.synopsis_required"),
      10_000
    ),
    tagNames: trimmedStringListFormSchema.refine(
      (values) => values.length <= MAX_SERIES_TAGS,
      t("admin.series.validation.tags_too_many", {
        count: MAX_SERIES_TAGS,
      })
    ),
    title: requiredTrimmedString(t("admin.series.validation.title_required")),
  });
};

/**
 * The language a form writes the title and synopsis in. Blank writes the
 * tenant's default language, which is what the API takes an absent one for.
 */
const translationLocaleFormSchema = (message: string) =>
  z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(getLocales(), { error: message }).optional()
  );

/**
 * The revision the form was rendered at, so the API can refuse a save made
 * from a screen another save has since moved past. Blank is `0n`, which states
 * none: what a series read from the previous release's server holds.
 */
const expectedRevisionFormSchema = (message: string) =>
  z.preprocess(
    (value) => (isFormText(value) && value.trim() !== "" ? value.trim() : "0"),
    z
      .string()
      .regex(/^\d{1,19}$/u, message)
      .transform(BigInt)
  );

const seriesUpdateSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    seriesCommonSchema(locale),
  ]);

  return base.extend({
    expectedRevision: expectedRevisionFormSchema(
      t("admin.series.validation.revision_invalid")
    ),
    id: requiredRecordId(t("admin.series.validation.id_missing")),
    translationLocale: translationLocaleFormSchema(
      t("admin.series.translations.validation.locale_invalid")
    ),
  });
};

/**
 * The cover image tab's save: the image and the ids, and nothing else about
 * the series, which the image RPCs leave as it is stored.
 */
const seriesEyeCatchSchema = async (locale: Locale) => {
  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    artworkUploadFileSchema(locale),
  ]);

  return z.object({
    clearEyeCatchImage: flagOneFormSchema,
    currentEyeCatchImageUpdatedAt: optionalTrimmedString(),
    eyeCatchImage: imageFile.optional(),
    id: requiredRecordId(t("admin.series.validation.id_missing")),
    publicId: requiredPublicId(t("admin.series.validation.id_missing")),
  });
};

const seriesFormFields = {
  ageRating: { kind: "value", name: "age_rating" },
  availability: "value",
  bundleDiscountPercent: { kind: "value", name: "bundle_discount_percent" },
  commentMode: { kind: "value", name: "comment_mode" },
  creatorCredits: { kind: "value", name: "creator_credits" },
  eyeCatchImage: { kind: "file", name: "eye_catch_image" },
  genreIds: { kind: "values", name: "genre_ids" },
  labelId: { kind: "value", name: "label_id" },
  publishedAt: { kind: "value", name: "published_at" },
  purchaseAvailability: { kind: "value", name: "purchase_availability" },
  readingDirection: { kind: "value", name: "reading_direction" },
  readingPeriodHours: { kind: "value", name: "reading_period_hours" },
  rentalPeriodHours: { kind: "value", name: "rental_period_hours" },
  scheduleWeekdays: { kind: "values", name: "schedule_weekdays" },
  spreadStartIndex: { kind: "value", name: "spread_start_page" },
  status: { kind: "value", name: "status" },
  synopsis: "value",
  tagNames: { kind: "values", name: "tag_names" },
  title: "value",
} as const;

/** A step of an Action that stops it with a form message. */
interface SeriesMutationFailure {
  message: string;
  ok: false;
}

const toFailure = (message: string): SeriesMutationFailure => ({
  message,
  ok: false,
});

const resolvePublishedAt = async (
  publishedAtRaw: string,
  tenantId: string,
  locale: Locale
): Promise<
  { ok: true; publishedAt: string } | RefusedForm | ReturnType<typeof toFailure>
> => {
  if (!publishedAtRaw) {
    return { ok: true, publishedAt: "" };
  }

  const [t, timeZone] = await Promise.all([
    getMessagesFor(locale),
    readTenantTimeZone(tenantId),
  ]);

  if (!timeZone) {
    return toFailure(t("admin.common.time_zone_unavailable.save"));
  }

  const publishedAt = toInstantIsoString(publishedAtRaw, timeZone);

  if (publishedAtRaw.length > 0 && publishedAt.length === 0) {
    return refusedField(
      "published_at",
      t("admin.series.validation.published_at_invalid"),
      locale
    );
  }

  return { ok: true, publishedAt };
};

export const createSeriesAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await seriesCommonSchema(locale);
  const parsed = schema.safeParse(toFormDataInput(formData, seriesFormFields));

  if (!parsed.success) {
    return refusedForm(parsed.error, seriesFormFields, { locale });
  }

  const schedule = await resolvePublishedAt(
    parsed.data.publishedAt,
    tenantId,
    locale
  );

  if (!schedule.ok) {
    return schedule;
  }

  const result = await withAdminSessionReauth(async () => {
    const { eyeCatchImage } = parsed.data;
    const image = eyeCatchImage && (await readImageUpload(eyeCatchImage));

    return createSeries(
      {
        ageRating: parsed.data.ageRating,
        availability: parsed.data.availability,
        bundleDiscountPercent: parsed.data.bundleDiscountPercent,
        commentMode: parsed.data.commentMode,
        creatorCredits: parsed.data.creatorCredits,
        eyeCatchImageContentType: image?.contentType,
        eyeCatchImageData: image?.data,
        genreIds: parsed.data.genreIds,
        isPublished: schedule.publishedAt.length > 0,
        labelId: parsed.data.labelId,
        publishedAt: schedule.publishedAt,
        purchaseAvailability: parsed.data.purchaseAvailability,
        readingDirection: parsed.data.readingDirection,
        readingPeriodHours: parsed.data.readingPeriodHours,
        rentalPeriodHours: parsed.data.rentalPeriodHours,
        scheduleWeekdays: parsed.data.scheduleWeekdays,
        spreadStartIndex: parsed.data.spreadStartIndex,
        status: parsed.data.status,
        synopsis: parsed.data.synopsis,
        tagNames: parsed.data.tagNames,
        title: parsed.data.title,
        tenantId,
      },
      locale
    );
  });

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(seriesListCacheTag(tenantId));
  updateTag(tenantDashboardCacheTag(tenantId));

  redirect(`${encodePath("series", result.series.publicId)}?created=1`);
};

export const updateSeriesAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await seriesUpdateSchema(locale);

  const fields = {
    ...seriesFormFields,
    expectedRevision: { kind: "value", name: "expected_revision" },
    id: { kind: "value", name: "series_id" },
    translationLocale: { kind: "value", name: "translation_locale" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["id", "expectedRevision", "translationLocale"],
      locale,
    });
  }

  const schedule = await resolvePublishedAt(
    parsed.data.publishedAt,
    tenantId,
    locale
  );

  if (!schedule.ok) {
    return schedule;
  }

  const result = await withAdminSessionReauth(async () => {
    const { eyeCatchImage } = parsed.data;
    const image = eyeCatchImage && (await readImageUpload(eyeCatchImage));

    return updateSeries(
      {
        ageRating: parsed.data.ageRating,
        availability: parsed.data.availability,
        bundleDiscountPercent: parsed.data.bundleDiscountPercent,
        commentMode: parsed.data.commentMode,
        creatorCredits: parsed.data.creatorCredits,
        expectedRevision: parsed.data.expectedRevision,
        eyeCatchImageContentType: image?.contentType,
        eyeCatchImageData: image?.data,
        genreIds: parsed.data.genreIds,
        id: parsed.data.id,
        isPublished: schedule.publishedAt.length > 0,
        labelId: parsed.data.labelId,
        publishedAt: schedule.publishedAt,
        purchaseAvailability: parsed.data.purchaseAvailability,
        readingDirection: parsed.data.readingDirection,
        readingPeriodHours: parsed.data.readingPeriodHours,
        rentalPeriodHours: parsed.data.rentalPeriodHours,
        scheduleWeekdays: parsed.data.scheduleWeekdays,
        spreadStartIndex: parsed.data.spreadStartIndex,
        status: parsed.data.status,
        synopsis: parsed.data.synopsis,
        tagNames: parsed.data.tagNames,
        title: parsed.data.title,
        translationLocale: parsed.data.translationLocale,
        tenantId,
      },
      locale
    );
  });

  if (!result.ok) {
    if (result.changed) {
      // The API drops the series' reads for a save made without this console
      // only while the series is on the site, so the screen would otherwise be
      // read back at the revision just refused, and the reload the refusal
      // asks for would refuse the next save too. Reading it again also puts
      // the form back on the series as it now is. The form names the series by
      // its id alone, so the reads are reached through the tag every one of
      // them carries.
      updateTag(seriesListCacheTag(tenantId));
    }

    return toFailure(result.message);
  }

  updateTag(seriesCacheTag(tenantId, result.series.publicId));
  updateTag(seriesListCacheTag(tenantId));
  updateTag(tenantDashboardCacheTag(tenantId));
  // The access tickets and the purchases name the series they belong to, and
  // the promotion codes name the series they apply to.
  updateTag(accessTicketsCacheTag(tenantId));
  updateTag(purchasesCacheTag(tenantId));
  updateTag(promotionCodesCacheTag(tenantId));

  redirect(
    translationEditPath(
      encodePath("series", result.series.publicId),
      parsed.data.translationLocale,
      "updated"
    )
  );
};

export const updateSeriesEyeCatchAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    seriesEyeCatchSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      clearEyeCatchImage: { kind: "value", name: "clear_eye_catch_image" },
      currentEyeCatchImageUpdatedAt: {
        kind: "value",
        name: "current_eye_catch_image_updated_at",
      },
      eyeCatchImage: { kind: "file", name: "eye_catch_image" },
      id: { kind: "value", name: "series_id" },
      publicId: { kind: "value", name: "series_public_id" },
    })
  );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const {
    clearEyeCatchImage,
    currentEyeCatchImageUpdatedAt,
    eyeCatchImage,
    id,
    publicId,
  } = parsed.data;

  if (!(clearEyeCatchImage || eyeCatchImage)) {
    return toFailure(t("admin.series.validation.eye_catch_choice_required"));
  }

  const upload = clearEyeCatchImage ? undefined : eyeCatchImage;

  const result = await withAdminSessionReauth(async () =>
    saveSeriesEyeCatchImage(
      {
        image: upload ? await readImageUpload(upload) : null,
        id,
        publicId,
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message);
  }

  // The series is saved whatever the check below says about its image, so its
  // reads drop what they hold before the check can return.
  updateTag(seriesCacheTag(tenantId, result.series.publicId));
  updateTag(seriesListCacheTag(tenantId));

  const unconfirmed =
    upload &&
    (await unconfirmedImageMessage(
      {
        updatedAt: result.series.eyeCatchImageUpdatedAt,
        variants: result.series.eyeCatchImageVariants,
      },
      currentEyeCatchImageUpdatedAt,
      locale
    ));

  if (unconfirmed) {
    return toFailure(unconfirmed);
  }

  return {
    message: t("admin.series.eye_catch_updated"),
    ok: true,
  };
};

const deleteTranslationSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    publicId: requiredPublicId(t("admin.series.validation.id_missing")),
    translationLocale: z.enum(getLocales(), {
      error: t("admin.series.translations.validation.locale_invalid"),
    }),
  });
};

/**
 * Deletes the series' title and synopsis in one language, and opens the series
 * on the translation the screen picks without one.
 *
 * The form names the series by the public id alone, and the record id the API
 * deletes by is read back from it, so the series whose translation is deleted
 * is the one whose caches are cleared and whose screen opens.
 */
export const deleteSeriesTranslationAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await deleteTranslationSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      publicId: { kind: "value", name: "series_public_id" },
      translationLocale: { kind: "value", name: "translation_locale" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { publicId, translationLocale } = parsed.data;
  await verifyAdminSession(tenantId);
  const series = await getSeriesForTenant({ publicId, tenantId }, locale);

  if (!series.ok) {
    const t = await getMessagesFor(locale);

    return {
      message: series.notFound
        ? t("admin.series.errors.not_found")
        : series.message,
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    deleteSeriesTranslation(
      { id: series.series.id, tenantId, translationLocale },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(seriesCacheTag(tenantId, publicId));
  updateTag(seriesListCacheTag(tenantId));
  updateTag(tenantDashboardCacheTag(tenantId));
  // The access tickets, the purchases, and the promotion codes name the series
  // they belong or apply to, and the translation deleted may be the one they
  // named it in.
  updateTag(accessTicketsCacheTag(tenantId));
  updateTag(purchasesCacheTag(tenantId));
  updateTag(promotionCodesCacheTag(tenantId));

  redirect(
    translationEditPath(
      encodePath("series", publicId),
      undefined,
      "translation_deleted"
    )
  );
};

const deleteSeriesSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    id: requiredRecordId(t("admin.series.validation.id_missing")),
    publicId: requiredPublicId(t("admin.series.validation.id_missing")),
    // Compared as it was typed, as the dialog compares it.
    titleConfirmation: z.string().catch(""),
  });
};

/**
 * Deletes the series once the title typed into the dialog is the one it has,
 * then leaves for the series list.
 */
export const deleteSeriesAction = async (
  _prevState: SeriesDeleteActionState,
  formData: FormData
): Promise<SeriesDeleteActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await deleteSeriesSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      id: { kind: "value", name: "series_id" },
      publicId: { kind: "value", name: "series_public_id" },
      titleConfirmation: { kind: "value", name: "title_confirmation" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { id, publicId, titleConfirmation } = parsed.data;
  await verifyAdminSession(tenantId);

  const t = await getMessagesFor(locale);

  const refusal = await deleteConfirmedRecord({
    id,
    idMismatchMessage: t("admin.series.delete.validation.screen_mismatch"),
    nameConfirmation: titleConfirmation,
    nameMismatchMessage: t("admin.series.delete.validation.title_mismatch"),
    read: async () => {
      const result = await getSeriesForTenant({ publicId, tenantId }, locale);

      if (!result.ok) {
        return {
          message: result.notFound
            ? t("admin.series.delete.errors.not_found")
            : result.message,
          ok: false,
        };
      }

      return {
        ok: true,
        target: { id: result.series.id, name: result.series.title },
      };
    },
    remove: () => deleteSeries({ id, tenantId }, locale),
  });

  if (refusal) {
    return refusal;
  }

  updateTag(seriesCacheTag(tenantId, publicId));
  updateTag(seriesListCacheTag(tenantId));
  updateTag(tenantDashboardCacheTag(tenantId));
  // What was the series' alone went with it: its Free if you wait and Free
  // after publication rules, and the promotion codes for it that were deleted
  // before anyone redeemed them.
  updateTag(seriesWaitFreeSettingsCacheTag(tenantId, id));
  updateTag(seriesFreeAfterSettingsCacheTag(tenantId, id));
  updateTag(promotionCodesCacheTag(tenantId));

  redirect("/series?deleted=1");
};

export const uploadSeriesEyeCatchAspectImageAction = async (
  _prevState: EyeCatchAspectActionState,
  formData: FormData
): Promise<EyeCatchAspectActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  return uploadAspectImage(formData, {
    locale,
    tenantId,
    idField: "series_id",
    idMissingMessage: t("admin.series.validation.id_missing"),
    upload: async (input) => {
      const result = await uploadSeriesEyeCatchAspectImage(input, locale);

      if (result.ok) {
        updateTag(seriesCacheTag(input.tenantId, result.series.publicId));
        updateTag(seriesListCacheTag(input.tenantId));
      }

      return result;
    },
  });
};

/** The fields the forms of both free-reading rules post. */
const seriesFreeRuleFormFields = {
  enabled: { kind: "value", name: "enabled" },
  excludedLatestCount: { kind: "value", name: "excluded_latest_count" },
  seriesId: { kind: "value", name: "series_id" },
  seriesPublicId: { kind: "value", name: "series_public_id" },
} as const;

interface SeriesFreeRuleInput {
  seriesId: string;
  seriesPublicId: string;
}

interface SeriesFreeRule<Input extends SeriesFreeRuleInput> {
  /**
   * What the save leaves stale: the rule itself, and whatever the API changes
   * along with it.
   */
  cacheTags: (tenantId: string, seriesId: string) => readonly string[];
  formFields: Record<keyof Input, FormDataFieldSpec>;
  save: (
    input: Omit<Input, "seriesPublicId"> & { tenantId: string },
    locale: Locale
  ) => Promise<{ ok: true } | { message: string; ok: false }>;
  schema: (locale: Locale) => Promise<z.ZodType<Input>>;
  /** The search parameter the series screen shows its saved notice for. */
  updatedParam: string;
}

/** Saves one of the series' free-reading rules from the form that posted it. */
const saveSeriesFreeRule = async <Input extends SeriesFreeRuleInput>(
  formData: FormData,
  { cacheTags, formFields, save, schema, updatedParam }: SeriesFreeRule<Input>
): Promise<ActionForm.State> => {
  const { locale, tenantId } = await getActionContext(formData);

  const inputSchema = await schema(locale);
  const parsed = inputSchema.safeParse(toFormDataInput(formData, formFields));

  if (!parsed.success) {
    return refusedForm(parsed.error, formFields, {
      hidden: ["seriesId", "seriesPublicId"],
      locale,
    });
  }

  const { seriesPublicId, ...input } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    save({ ...input, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  for (const tag of cacheTags(tenantId, parsed.data.seriesId)) {
    updateTag(tag);
  }

  redirect(`${encodePath("series", seriesPublicId)}?${updatedParam}=1`);
};

const waitFreeSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);
  const hoursOptions = { max: MAX_WAIT_FREE_HOURS, min: 1 };
  const max = String(MAX_WAIT_FREE_HOURS);

  return z.object({
    accessHours: boundedIntFormSchema(
      t("admin.series.wait_free.validation.access_hours_invalid", { max }),
      hoursOptions
    ),
    enabled: checkboxOnFormSchema,
    excludedLatestCount: boundedIntFormSchema(
      t("admin.series.wait_free.validation.excluded_latest_count_invalid"),
      { max: MAX_INT32, min: 0 }
    ),
    rechargeHours: boundedIntFormSchema(
      t("admin.series.wait_free.validation.recharge_hours_invalid", { max }),
      hoursOptions
    ),
    seriesId: requiredRecordId(t("admin.series.validation.id_missing")),
    seriesPublicId: requiredPublicId(t("admin.series.validation.id_missing")),
  });
};

const waitFreeSettingsFormFields = {
  ...seriesFreeRuleFormFields,
  accessHours: { kind: "value", name: "access_hours" },
  rechargeHours: { kind: "value", name: "recharge_hours" },
} as const;

export const updateSeriesWaitFreeSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();

  return saveSeriesFreeRule(formData, {
    cacheTags: (tenantId, seriesId) => [
      seriesWaitFreeSettingsCacheTag(tenantId, seriesId),
    ],
    formFields: waitFreeSettingsFormFields,
    save: updateSeriesWaitFreeSettings,
    schema: waitFreeSettingsSchema,
    updatedParam: "wait_free_updated",
  });
};

const freeAfterSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    daysAfterPublication: boundedIntFormSchema(
      t("admin.series.free_after.validation.days_after_publication_invalid", {
        max: MAX_FREE_AFTER_DAYS,
      }),
      { max: MAX_FREE_AFTER_DAYS, min: 1 }
    ),
    enabled: checkboxOnFormSchema,
    excludedLatestCount: boundedIntFormSchema(
      t("admin.series.free_after.validation.excluded_latest_count_invalid"),
      { max: MAX_INT32, min: 0 }
    ),
    seriesId: requiredRecordId(t("admin.series.validation.id_missing")),
    seriesPublicId: requiredPublicId(t("admin.series.validation.id_missing")),
  });
};

const freeAfterSettingsFormFields = {
  ...seriesFreeRuleFormFields,
  daysAfterPublication: { kind: "value", name: "days_after_publication" },
} as const;

export const updateSeriesFreeAfterSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();

  return saveSeriesFreeRule(formData, {
    cacheTags: (tenantId, seriesId) => [
      seriesFreeAfterSettingsCacheTag(tenantId, seriesId),
      // The save removes at once the periods the rule no longer covers, which
      // the episode screens list.
      episodeFreeWindowsCacheTag(tenantId),
    ],
    formFields: freeAfterSettingsFormFields,
    save: updateSeriesFreeAfterSettings,
    schema: freeAfterSettingsSchema,
    updatedParam: "free_after_updated",
  });
};
