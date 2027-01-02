"use server";

import { getLocales } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { accessTicketsCacheTag } from "#lib/access-ticket";
import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  deleteEpisodeTranslation,
  episodeCacheTag,
  episodesCacheTag,
  updateEpisodeTitle,
} from "#lib/episode";
import { withReviewReopened } from "#lib/episode-review";
import { requiredTrimmedString } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import { purchasesCacheTag } from "#lib/purchase";
import { translationEditPath } from "#lib/translation-locales";

import {
  confirmEpisodeTarget,
  hiddenFormFields,
  hiddenParamsSchema,
} from "./episode-form";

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
          error: t(
            "admin.series.episodes.translations.validation.locale_invalid"
          ),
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
      error: t("admin.series.episodes.translations.validation.locale_invalid"),
    }),
  });
};

export const updateEpisodeTitleAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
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
    title,
    translationLocale,
  } = parsed.data;

  const mismatch = await confirmEpisodeTarget(
    { ...parsed.data, tenantId },
    locale
  );

  if (mismatch) {
    return { message: mismatch, ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    withReviewReopened({ episodeId, tenantId }, () =>
      updateEpisodeTitle(
        { episodeId, tenantId, title, translationLocale },
        locale
      )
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
      result.reviewReopened ? "review_reopened" : "title_updated"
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
  const { locale, tenantId } = await getActionContext(formData);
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

  const { episodeId, episodePublicId, seriesPublicId, translationLocale } =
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
      deleteEpisodeTranslation(
        { episodeId, tenantId, translationLocale },
        locale
      )
    )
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
      result.reviewReopened ? "review_reopened" : "translation_deleted"
    )
  );
};
