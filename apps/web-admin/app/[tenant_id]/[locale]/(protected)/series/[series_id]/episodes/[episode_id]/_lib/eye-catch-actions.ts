"use server";

import type { Locale } from "@publira/i18n";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import type { EyeCatchAspectActionState } from "#components/eye-catch/types";
import { uploadAspectImage } from "#components/eye-catch/upload-aspect-image";
import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  deleteEpisodeEyeCatchImage,
  episodeCacheTag,
  episodesCacheTag,
  uploadEpisodeEyeCatchAspectImage,
  uploadEpisodeEyeCatchImage,
} from "#lib/episode";
import { withReviewReopened } from "#lib/episode-review";
import { unconfirmedImageMessage } from "#lib/eye-catch-image";
import {
  flagOneFormSchema,
  optionalTrimmedString,
  requiredRecordId,
} from "#lib/form-schemas";
import { artworkUploadFileSchema, readImageUpload } from "#lib/image-upload";
import { getMessagesFor } from "#lib/messages";

import type { EpisodeEditActionState } from "../episode-edit-types";
import { toFailure } from "./episode-form";

const eyeCatchTargetSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    episodeId: requiredRecordId(
      t("admin.series.episodes.validation.episode_missing")
    ),
  });
};

const eyeCatchTargetFormFields = {
  episodeId: { kind: "value", name: "episode_id" },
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
  const { locale, tenantId } = await getActionContext(formData);

  const [t, base, imageFile] = await Promise.all([
    getMessagesFor(locale),
    eyeCatchTargetSchema(locale),
    artworkUploadFileSchema(locale),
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
  } = parsed.data;

  let reviewReopened = false;
  let unconfirmed: string | undefined;

  if (clearEyeCatchImage) {
    const result = await withAdminSessionReauth(() =>
      withReviewReopened({ episodeId, tenantId }, () =>
        deleteEpisodeEyeCatchImage({ episodeId, tenantId }, locale)
      )
    );

    if (!result.ok) {
      return toFailure(result.message);
    }

    ({ reviewReopened } = result);
  } else {
    if (!eyeCatchImage) {
      return toFailure(
        t("admin.series.episodes.eye_catch.validation.choice_required")
      );
    }

    const result = await withAdminSessionReauth(async () => {
      const image = await readImageUpload(eyeCatchImage);

      return withReviewReopened({ episodeId, tenantId }, () =>
        uploadEpisodeEyeCatchImage(
          {
            imageContentType: image.contentType,
            imageData: image.data,
            episodeId,
            tenantId,
          },
          locale
        )
      );
    });

    if (!result.ok) {
      return toFailure(result.message);
    }

    ({ reviewReopened } = result);

    unconfirmed = await unconfirmedImageMessage(
      {
        updatedAt: result.episode.eyeCatchImageUpdatedAt,
        variants: result.episode.eyeCatchImageVariants,
      },
      currentEyeCatchImageUpdatedAt,
      locale
    );
  }

  // The episode is saved whatever the check above says about its image, so its
  // reads drop what they hold either way.
  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, episodeId));

  if (unconfirmed) {
    return toFailure(unconfirmed);
  }

  return {
    message: reviewReopened
      ? t("admin.series.episodes.review.reopened")
      : t("admin.series.episodes.eye_catch.updated"),
    ok: true,
  };
};

export const uploadEpisodeEyeCatchAspectImageAction = async (
  _prevState: EyeCatchAspectActionState,
  formData: FormData
): Promise<EyeCatchAspectActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  return uploadAspectImage(formData, {
    locale,
    tenantId,
    idField: "episode_id",
    idMissingMessage: t("admin.series.episodes.validation.episode_missing"),
    upload: async ({ id: episodeId, ...input }) => {
      const result = await withReviewReopened(
        { episodeId, tenantId: input.tenantId },
        () => uploadEpisodeEyeCatchAspectImage({ ...input, episodeId }, locale)
      );

      if (!result.ok) {
        return result;
      }

      updateTag(episodesCacheTag(input.tenantId));
      updateTag(episodeCacheTag(input.tenantId, episodeId));

      return {
        message: result.reviewReopened
          ? t("admin.series.episodes.review.reopened")
          : undefined,
        ok: true,
      };
    },
  });
};
