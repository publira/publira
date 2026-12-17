"use server";

import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toInstantIsoString } from "@publira/utils";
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
import { CROP_RECT_FIELD } from "#lib/crop-rect";
import { assertSameOrigin } from "#lib/csrf";
import { tenantDashboardCacheTag } from "#lib/dashboard";
import { episodeFreeWindowsCacheTag } from "#lib/episode-free-window";
import {
  boundedIntFormSchema,
  checkboxOnFormSchema,
  creditShareBpsSchema,
  flagOneFormSchema,
  isFormText,
  nonNegativeIntFormSchema,
  optionalCropRectFormSchema,
  optionalFileFormSchema,
  optionalTrimmedString,
  recordIdListFormSchema,
  requiredRecordId,
  requiredTrimmedString,
  spreadStartPageFormSchema,
  trimmedStringListFormSchema,
} from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { promotionCodesCacheTag } from "#lib/promotion-code";
import { purchasesCacheTag } from "#lib/purchase";
import { PURCHASE_AVAILABILITY_OVERRIDES } from "#lib/purchase-availability";
import { READING_DIRECTIONS } from "#lib/reading-layout";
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
import {
  MAX_FREE_AFTER_DAYS,
  MAX_FREE_AFTER_EXCLUDED_LATEST_COUNT,
} from "#lib/series-free-after-shared";
import {
  seriesWaitFreeSettingsCacheTag,
  updateSeriesWaitFreeSettings,
} from "#lib/series-wait-free";
import {
  MAX_WAIT_FREE_EXCLUDED_LATEST_COUNT,
  MAX_WAIT_FREE_HOURS,
} from "#lib/series-wait-free-shared";
import { SURFACE_AVAILABILITIES } from "#lib/surface-availability";
import { readTenantTimeZone } from "#lib/tenant-timezone";
import { translationEditPath } from "#lib/translation-locales";

import type {
  SeriesActionState,
  SeriesCreatorCredit,
  SeriesDeleteActionState,
  SeriesMutationMode,
} from "../series-types";

/**
 * A weekday as the form posts it: one decimal digit, 0 (Sunday) to 6. Anything
 * else is dropped rather than coerced — `Number("")` is 0, which would put
 * Sunday on a schedule nobody chose.
 */
const WEEKDAY_VALUE_RE = /^[0-6]$/u;

/**
 * The credit list, as the form posts it: one hidden JSON field holding the
 * whole list. The pair of ids is the identity of a credit, and two repeated
 * fields would arrive as two lists to zip back together — an entry missing from
 * either one would shift every credit after it onto somebody else's role.
 *
 * A payload that is not that list fails the save rather than being compacted
 * into the part that parsed, because the request replaces every credit the
 * series holds: dropping a row here would un-credit the person in it.
 */
const creatorCreditListFormSchema = (
  message: string
): z.ZodType<SeriesCreatorCredit[], unknown> =>
  z.preprocess(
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
  );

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
  const t = await getMessagesFor(locale);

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
    eyeCatchImage: optionalFileFormSchema,
    genreIds: recordIdListFormSchema,
    isPublished: checkboxOnFormSchema,
    labelId: requiredRecordId(t("admin.series.validation.label_required")),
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
        count: String(MAX_SERIES_TAGS),
      })
    ),
    tenantId: requiredTrimmedString(
      t("admin.series.validation.tenant_missing")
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
      t("admin.series.translations.locale_invalid")
    ),
  });
};

/**
 * The cover image tab's save: the image and the ids, and nothing else about
 * the series, which the image RPCs leave as it is stored.
 */
const seriesEyeCatchSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    clearEyeCatchImage: flagOneFormSchema,
    currentEyeCatchImageUpdatedAt: optionalTrimmedString(),
    eyeCatchImage: optionalFileFormSchema,
    id: requiredRecordId(t("admin.series.validation.id_missing")),
    publicId: requiredTrimmedString(t("admin.series.validation.id_missing")),
    tenantId: requiredTrimmedString(
      t("admin.series.validation.tenant_missing")
    ),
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
  isPublished: { kind: "value", name: "is_published" },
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
  tenantId: { kind: "value", name: "tenant_id" },
  title: "value",
} as const;

/** A step of an Action that stops it with a form message. */
interface SeriesMutationFailure {
  message: string;
  mode: SeriesMutationMode;
  ok: false;
}

const toFailure = (
  message: string,
  mode: SeriesMutationMode
): SeriesMutationFailure => ({
  message,
  mode,
  ok: false,
});

const toEyeCatchImage = async (file: File | undefined) => {
  if (!file) {
    return {
      eyeCatchImageContentType: undefined,
      eyeCatchImageData: undefined,
    };
  }

  return {
    eyeCatchImageContentType: file.type || undefined,
    eyeCatchImageData: new Uint8Array(await file.arrayBuffer()),
  };
};

const resolvePublishedAt = async (
  publishedAtRaw: string,
  tenantId: string,
  mode: SeriesMutationMode,
  locale: Locale
): Promise<
  { ok: true; publishedAt: string } | ReturnType<typeof toFailure>
> => {
  if (!publishedAtRaw) {
    return { ok: true, publishedAt: "" };
  }

  const [t, timeZone] = await Promise.all([
    getMessagesFor(locale),
    readTenantTimeZone(tenantId),
  ]);

  if (!timeZone) {
    return toFailure(t("admin.common.time_zone_unavailable.save"), mode);
  }

  const publishedAt = toInstantIsoString(publishedAtRaw, timeZone);

  if (publishedAtRaw.length > 0 && publishedAt.length === 0) {
    return toFailure(t("admin.series.validation.published_at_invalid"), mode);
  }

  return { ok: true, publishedAt };
};

export const createSeriesAction = async (
  _prevState: SeriesActionState,
  formData: FormData
): Promise<SeriesActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await seriesCommonSchema(locale);
  const parsed = schema.safeParse(toFormDataInput(formData, seriesFormFields));

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }), "create");
  }

  const schedule = await resolvePublishedAt(
    parsed.data.publishedAt,
    parsed.data.tenantId,
    "create",
    locale
  );

  if (!schedule.ok) {
    return schedule;
  }

  const { eyeCatchImageContentType, eyeCatchImageData } = await toEyeCatchImage(
    parsed.data.eyeCatchImage
  );

  const result = await withAdminSessionReauth(() =>
    createSeries(
      {
        eyeCatchImageContentType,
        eyeCatchImageData,
        ageRating: parsed.data.ageRating,
        availability: parsed.data.availability,
        bundleDiscountPercent: parsed.data.bundleDiscountPercent,
        commentMode: parsed.data.commentMode,
        creatorCredits: parsed.data.creatorCredits,
        genreIds: parsed.data.genreIds,
        isPublished: parsed.data.isPublished || schedule.publishedAt.length > 0,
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
        tenantId: parsed.data.tenantId,
        title: parsed.data.title,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message, "create");
  }

  updateTag(seriesListCacheTag(parsed.data.tenantId));
  updateTag(tenantDashboardCacheTag(parsed.data.tenantId));

  redirect(`/series/${result.series.publicId}?created=1`);
};

export const updateSeriesAction = async (
  _prevState: SeriesActionState,
  formData: FormData
): Promise<SeriesActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await seriesUpdateSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...seriesFormFields,
      expectedRevision: { kind: "value", name: "expected_revision" },
      id: { kind: "value", name: "series_id" },
      translationLocale: { kind: "value", name: "translation_locale" },
    })
  );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }), "update");
  }

  const schedule = await resolvePublishedAt(
    parsed.data.publishedAt,
    parsed.data.tenantId,
    "update",
    locale
  );

  if (!schedule.ok) {
    return schedule;
  }

  const { eyeCatchImageContentType, eyeCatchImageData } = await toEyeCatchImage(
    parsed.data.eyeCatchImage
  );

  const result = await withAdminSessionReauth(() =>
    updateSeries(
      {
        eyeCatchImageContentType,
        eyeCatchImageData,
        ageRating: parsed.data.ageRating,
        availability: parsed.data.availability,
        bundleDiscountPercent: parsed.data.bundleDiscountPercent,
        commentMode: parsed.data.commentMode,
        creatorCredits: parsed.data.creatorCredits,
        expectedRevision: parsed.data.expectedRevision,
        genreIds: parsed.data.genreIds,
        id: parsed.data.id,
        isPublished: parsed.data.isPublished || schedule.publishedAt.length > 0,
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
        tenantId: parsed.data.tenantId,
        title: parsed.data.title,
        translationLocale: parsed.data.translationLocale,
      },
      locale
    )
  );

  if (!result.ok) {
    if (result.changed) {
      // The API drops the series' reads for a save made without this console
      // only while the series is on the site, so the screen would otherwise be
      // read back at the revision just refused, and the reload the refusal
      // asks for would refuse the next save too. Reading it again also puts
      // the form back on the series as it now is. The form names the series by
      // its id alone, so the reads are reached through the tag every one of
      // them carries.
      updateTag(seriesListCacheTag(parsed.data.tenantId));
    }

    return toFailure(result.message, "update");
  }

  updateTag(seriesCacheTag(parsed.data.tenantId, result.series.publicId));
  updateTag(seriesListCacheTag(parsed.data.tenantId));
  updateTag(tenantDashboardCacheTag(parsed.data.tenantId));
  // The access tickets and the purchases name the series they belong to, and
  // the promotion codes name the series they apply to.
  updateTag(accessTicketsCacheTag(parsed.data.tenantId));
  updateTag(purchasesCacheTag(parsed.data.tenantId));
  updateTag(promotionCodesCacheTag(parsed.data.tenantId));

  redirect(
    translationEditPath(
      `/series/${result.series.publicId}`,
      parsed.data.translationLocale,
      "updated"
    )
  );
};

export const updateSeriesEyeCatchAction = async (
  _prevState: SeriesActionState,
  formData: FormData
): Promise<SeriesActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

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
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }), "update");
  }

  const {
    clearEyeCatchImage,
    currentEyeCatchImageUpdatedAt,
    eyeCatchImage,
    id,
    publicId,
    tenantId,
  } = parsed.data;

  const { eyeCatchImageContentType, eyeCatchImageData } =
    await toEyeCatchImage(eyeCatchImage);

  if (!clearEyeCatchImage && !eyeCatchImageData) {
    return toFailure(t("admin.series.eye_catch_choice_required"), "update");
  }

  const image =
    clearEyeCatchImage || !eyeCatchImageData
      ? null
      : { contentType: eyeCatchImageContentType, data: eyeCatchImageData };

  const result = await withAdminSessionReauth(() =>
    saveSeriesEyeCatchImage({ id, image, publicId, tenantId }, locale)
  );

  if (!result.ok) {
    return toFailure(result.message, "update");
  }

  // The series is saved whatever the checks below say about its image, so its
  // reads drop what they hold before either of them can return.
  updateTag(seriesCacheTag(tenantId, result.series.publicId));
  updateTag(seriesListCacheTag(tenantId));

  if (image && (result.series.eyeCatchImageVariants?.length ?? 0) === 0) {
    return toFailure(t("admin.series.eye_catch_variants_missing"), "update");
  }

  if (
    image &&
    currentEyeCatchImageUpdatedAt.length > 0 &&
    result.series.eyeCatchImageUpdatedAt === currentEyeCatchImageUpdatedAt
  ) {
    return toFailure(
      t("admin.series.eye_catch_upload_not_reflected"),
      "update"
    );
  }

  return {
    message: t("admin.series.eye_catch_updated"),
    mode: "update",
    ok: true,
  };
};

const deleteTranslationSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    publicId: requiredTrimmedString(t("admin.series.validation.id_missing")),
    tenantId: requiredTrimmedString(
      t("admin.series.validation.tenant_missing")
    ),
    translationLocale: z.enum(getLocales(), {
      error: t("admin.series.translations.locale_invalid"),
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
  const locale = await getActionLocale(formData);
  const schema = await deleteTranslationSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      publicId: { kind: "value", name: "series_public_id" },
      tenantId: { kind: "value", name: "tenant_id" },
      translationLocale: { kind: "value", name: "translation_locale" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { publicId, tenantId, translationLocale } = parsed.data;
  await verifyAdminSession(tenantId);
  const series = await getSeriesForTenant({ publicId, tenantId }, locale);

  if (!series.ok) {
    const t = await getMessagesFor(locale);

    return {
      message: series.notFound ? t("admin.series.not_found") : series.message,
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
    translationEditPath(`/series/${publicId}`, undefined, "translation_deleted")
  );
};

const deleteSeriesSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    id: requiredRecordId(t("admin.series.validation.id_missing")),
    publicId: requiredTrimmedString(t("admin.series.validation.id_missing")),
    tenantId: requiredTrimmedString(
      t("admin.series.validation.tenant_missing")
    ),
    // Compared as it was typed, as the dialog compares it.
    titleConfirmation: z.string().catch(""),
  });
};

/**
 * Deletes the series once the title typed into the dialog is the one it has,
 * then leaves for the series list. The list names the title in its toast from
 * the query string, since no series is left to read it from.
 */
export const deleteSeriesAction = async (
  _prevState: SeriesDeleteActionState,
  formData: FormData
): Promise<SeriesDeleteActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await deleteSeriesSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      id: { kind: "value", name: "series_id" },
      publicId: { kind: "value", name: "series_public_id" },
      tenantId: { kind: "value", name: "tenant_id" },
      titleConfirmation: { kind: "value", name: "title_confirmation" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { id, publicId, tenantId, titleConfirmation } = parsed.data;
  await verifyAdminSession(tenantId);

  const [t, target] = await Promise.all([
    getMessagesFor(locale),
    getSeriesForTenant({ publicId, tenantId }, locale),
  ]);

  if (!target.ok) {
    return {
      message: target.notFound
        ? t("admin.series.delete.not_found")
        : target.message,
      ok: false,
    };
  }

  if (target.series.id !== id) {
    return { message: t("admin.series.validation.id_missing"), ok: false };
  }

  const { title } = target.series;

  if (titleConfirmation !== title) {
    return { message: t("admin.series.delete.title_mismatch"), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    deleteSeries({ id, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false, reference: result.reference };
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

const eyeCatchAspectSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    crop: optionalCropRectFormSchema(t("admin.image_crop.invalid")),
    id: requiredRecordId(t("admin.series.validation.id_missing")),
    tenantId: requiredTrimmedString(
      t("admin.series.validation.tenant_missing")
    ),
    variantType: requiredTrimmedString(
      t("admin.eye_catch.aspect.variant_type_missing")
    ),
  });
};

const eyeCatchAspectFormFields = {
  crop: { kind: "value", name: CROP_RECT_FIELD },
  id: { kind: "value", name: "series_id" },
  tenantId: { kind: "value", name: "tenant_id" },
  variantType: { kind: "value", name: "variant_type" },
} as const;

const toAspectFailure = (message: string): EyeCatchAspectActionState => ({
  message,
  ok: false,
});

export const uploadSeriesEyeCatchAspectImageAction = async (
  _prevState: EyeCatchAspectActionState,
  formData: FormData
): Promise<EyeCatchAspectActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    eyeCatchAspectSchema(locale),
  ]);

  const parsed = schema
    .extend({ aspectImage: optionalFileFormSchema })
    .safeParse(
      toFormDataInput(formData, {
        ...eyeCatchAspectFormFields,
        aspectImage: { kind: "file", name: "aspect_image" },
      })
    );

  if (!parsed.success) {
    return toAspectFailure(toFormErrorMessage(parsed.error, { locale }));
  }

  const { aspectImage, crop, id, tenantId, variantType } = parsed.data;

  if (!aspectImage) {
    return toAspectFailure(t("admin.eye_catch.aspect.image_required"));
  }

  const imageData = new Uint8Array(await aspectImage.arrayBuffer());

  const result = await withAdminSessionReauth(() =>
    uploadSeriesEyeCatchAspectImage(
      {
        imageContentType: aspectImage.type || undefined,
        crop,
        id,
        imageData,
        tenantId,
        variantType,
      },
      locale
    )
  );

  if (!result.ok) {
    return toAspectFailure(
      "imageRejected" in result
        ? eyeCatchAspectImageInvalidMessage(t, variantType)
        : result.message
    );
  }

  updateTag(seriesCacheTag(tenantId, result.series.publicId));
  updateTag(seriesListCacheTag(tenantId));

  return {
    message: t("admin.eye_catch.aspect.uploaded"),
    ok: true,
  };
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
      { max: MAX_WAIT_FREE_EXCLUDED_LATEST_COUNT, min: 0 }
    ),
    rechargeHours: boundedIntFormSchema(
      t("admin.series.wait_free.validation.recharge_hours_invalid", { max }),
      hoursOptions
    ),
    seriesId: requiredRecordId(t("admin.series.validation.id_missing")),
    seriesPublicId: requiredTrimmedString(
      t("admin.series.validation.id_missing")
    ),
    tenantId: requiredTrimmedString(
      t("admin.series.validation.tenant_missing")
    ),
  });
};

const waitFreeSettingsFormFields = {
  accessHours: { kind: "value", name: "access_hours" },
  enabled: { kind: "value", name: "enabled" },
  excludedLatestCount: { kind: "value", name: "excluded_latest_count" },
  rechargeHours: { kind: "value", name: "recharge_hours" },
  seriesId: { kind: "value", name: "series_id" },
  seriesPublicId: { kind: "value", name: "series_public_id" },
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

export const updateSeriesWaitFreeSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    waitFreeSettingsSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, waitFreeSettingsFormFields)
  );

  if (!parsed.success) {
    return {
      fieldErrors: toFieldErrors(parsed.error),
      message: t("errors.validation"),
      ok: false,
    };
  }

  const { seriesId, seriesPublicId, tenantId, ...settings } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateSeriesWaitFreeSettings({ ...settings, seriesId, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(seriesWaitFreeSettingsCacheTag(tenantId, seriesId));

  redirect(`/series/${encodeURIComponent(seriesPublicId)}?wait_free_updated=1`);
};

const freeAfterSettingsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    daysAfterPublication: boundedIntFormSchema(
      t("admin.series.free_after.validation.days_after_publication_invalid", {
        max: String(MAX_FREE_AFTER_DAYS),
      }),
      { max: MAX_FREE_AFTER_DAYS, min: 1 }
    ),
    enabled: checkboxOnFormSchema,
    excludedLatestCount: boundedIntFormSchema(
      t("admin.series.free_after.validation.excluded_latest_count_invalid"),
      { max: MAX_FREE_AFTER_EXCLUDED_LATEST_COUNT, min: 0 }
    ),
    seriesId: requiredRecordId(t("admin.series.validation.id_missing")),
    seriesPublicId: requiredTrimmedString(
      t("admin.series.validation.id_missing")
    ),
    tenantId: requiredTrimmedString(
      t("admin.series.validation.tenant_missing")
    ),
  });
};

const freeAfterSettingsFormFields = {
  daysAfterPublication: { kind: "value", name: "days_after_publication" },
  enabled: { kind: "value", name: "enabled" },
  excludedLatestCount: { kind: "value", name: "excluded_latest_count" },
  seriesId: { kind: "value", name: "series_id" },
  seriesPublicId: { kind: "value", name: "series_public_id" },
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

export const updateSeriesFreeAfterSettingsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    freeAfterSettingsSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, freeAfterSettingsFormFields)
  );

  if (!parsed.success) {
    return {
      fieldErrors: toFieldErrors(parsed.error),
      message: t("errors.validation"),
      ok: false,
    };
  }

  const { seriesId, seriesPublicId, tenantId, ...settings } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateSeriesFreeAfterSettings({ ...settings, seriesId, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(seriesFreeAfterSettingsCacheTag(tenantId, seriesId));
  // The save removes at once the periods the rule no longer covers, which the
  // episode screens list.
  updateTag(episodeFreeWindowsCacheTag(tenantId));

  redirect(
    `/series/${encodeURIComponent(seriesPublicId)}?free_after_updated=1`
  );
};
