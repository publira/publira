"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { verifyAdminSession, withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import {
  deleteEpisodeImage,
  episodeCacheTag,
  episodesCacheTag,
  renewEpisodeImageUrls,
  reorderEpisodeImages,
} from "#lib/episode";
import { withReviewReopened } from "#lib/episode-review";
import {
  jsonRecordIdArrayFormSchema,
  requiredRecordId,
} from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";

import type { EpisodeImageReorderResult } from "../episode-edit-types";

const reorderImagesSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    episodeId: requiredRecordId(
      t("admin.series.episodes.validation.sort_data_missing")
    ),
    orderedImageIds: jsonRecordIdArrayFormSchema,
  });
};

export const reorderEpisodeImagesAction = async (
  formData: FormData
): Promise<EpisodeImageReorderResult> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    reorderImagesSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      episodeId: { kind: "value", name: "episode_id" },
      orderedImageIds: { kind: "value", name: "ordered_image_ids" },
    })
  );

  if (!parsed.success) {
    // A malformed image ID carries zod's own English message, and every other
    // field answers with this one.
    return {
      message: t("admin.series.episodes.validation.sort_data_missing"),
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
    withReviewReopened({ episodeId: parsed.data.episodeId, tenantId }, () =>
      reorderEpisodeImages(
        {
          episodeId: parsed.data.episodeId,
          imageIds: parsed.data.orderedImageIds,
          tenantId,
        },
        locale
      )
    )
  );

  if (!result.ok) {
    if (result.conflict) {
      updateTag(episodeCacheTag(tenantId, parsed.data.episodeId));
    }

    return { message: result.message, ok: false };
  }

  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, parsed.data.episodeId));

  return { ok: true, reviewReopened: result.reviewReopened };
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
  });
};

export const deleteEpisodeImageAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await deleteImageSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      episodeId: { kind: "value", name: "episode_id" },
      imageId: { kind: "value", name: "image_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    withReviewReopened({ episodeId: parsed.data.episodeId, tenantId }, () =>
      deleteEpisodeImage({ ...parsed.data, tenantId }, locale)
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The page goes from the grid with the button in it, so success is a toast
  // rather than a message left under a form that is gone.
  updateTag(episodesCacheTag(tenantId));
  updateTag(episodeCacheTag(tenantId, parsed.data.episodeId));
  const t = await getMessagesFor(locale);

  return {
    message: result.reviewReopened
      ? t("admin.series.episodes.review.reopened")
      : t("admin.series.episodes.image_delete.deleted"),
    ok: true,
  };
};

const renewPreviewUrlsSchema = z.object({
  episodeId: requiredRecordId(),
});

/**
 * Fresh image URLs for the preview, by image id, for pages whose URLs' admin
 * media tokens expired while the screen stayed open. An empty answer leaves
 * those pages failed, with their reload control.
 */
export const renewEpisodePreviewUrlsAction = async (
  tenantIdInput: string,
  episodeId: string
): Promise<Record<string, string>> => {
  // This Server Action only reads; the same-origin check applies to mutations.
  const { tenantId } = await getActionContext(tenantIdInput);
  const parsed = renewPreviewUrlsSchema.safeParse({ episodeId });

  if (!parsed.success) {
    return {};
  }

  // The tenant comes from the client, so the session is checked against it.
  await verifyAdminSession(tenantId);

  return (await renewEpisodeImageUrls({ ...parsed.data, tenantId })) ?? {};
};
