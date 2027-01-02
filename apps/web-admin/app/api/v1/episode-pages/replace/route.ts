import { isUnauthenticatedRpcError } from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { revalidateTag } from "next/cache";
import type { NextRequest } from "next/server";
import { z } from "zod";

import {
  episodeCacheTag,
  episodesCacheTag,
  replaceEpisodeImage,
} from "#lib/episode";
import {
  EPISODE_PAGE_IMAGE_MAX_BYTES,
  EPISODE_PAGE_REPLACE_MAX_BYTES,
} from "#lib/episode-pages-upload";
import { withReviewReopened } from "#lib/episode-review";
import { requiredRecordId } from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import type { PageUploadForm } from "#lib/page-upload-request";
import {
  handlePageUpload,
  refuse,
  respond,
  signInAgain,
} from "#lib/page-upload-request";

const replaceFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    episodeId: requiredRecordId(
      t("admin.series.episodes.validation.episode_missing")
    ),
    // An empty file input is read as no file at all.
    image: z.instanceof(File, {
      error: t("admin.series.episodes.validation.image_required"),
    }),
    imageId: requiredRecordId(
      t("admin.series.episodes.validation.image_missing")
    ),
  });
};

const replacePage = async (
  request: NextRequest,
  { formData, locale, tenantId }: PageUploadForm
) => {
  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    replaceFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      episodeId: { kind: "value", name: "episode_id" },
      image: { kind: "file", name: "image" },
      imageId: { kind: "value", name: "image_id" },
    })
  );

  if (!parsed.success) {
    return refuse(toFormErrorMessage(parsed.error, { locale }), 400);
  }

  const { episodeId, image, imageId } = parsed.data;

  // The framing allowance lets a body through with an image a little over
  // what publira server takes, which would be sent for nothing.
  if (image.size > EPISODE_PAGE_IMAGE_MAX_BYTES) {
    return refuse(
      t("admin.series.episodes.image_replace.validation.too_large"),
      413
    );
  }

  let result: Awaited<ReturnType<typeof replaceEpisodeImage>> & {
    reviewReopened: boolean;
  };

  try {
    result = await withReviewReopened({ episodeId, tenantId }, () =>
      replaceEpisodeImage({ episodeId, image, imageId, tenantId }, locale)
    );
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      return signInAgain(request, locale);
    }

    throw error;
  }

  if (!result.ok) {
    return refuse(result.message, 422);
  }

  // The screen refreshes once this answers, so nothing it reads may be served
  // stale; `updateTag` would say the same, but it is for Server Actions only.
  revalidateTag(episodesCacheTag(tenantId), { expire: 0 });
  revalidateTag(episodeCacheTag(tenantId, episodeId), { expire: 0 });

  return respond(
    {
      message: result.reviewReopened
        ? t("admin.series.episodes.review.reopened")
        : t("admin.series.episodes.image_replace.replaced"),
      ok: true,
    },
    200
  );
};

/**
 * Puts the image the episode edit screen submits in the place of one of the
 * episode's pages.
 *
 * It is checked as the page upload beside it is, before the body is read, and
 * held to {@link EPISODE_PAGE_REPLACE_MAX_BYTES}: one page, which may still be
 * twice what a Server Action takes. The answer is JSON for the screen's
 * `fetch`; a success expires the episode's tags, and the screen refreshes
 * itself.
 */
export const POST = (request: NextRequest) =>
  handlePageUpload(
    request,
    {
      maxBytes: EPISODE_PAGE_REPLACE_MAX_BYTES,
      refusals: async (locale) => {
        const t = await getMessagesFor(locale);

        return {
          tooLarge: t(
            "admin.series.episodes.image_replace.validation.too_large"
          ),
          unreadable: t("admin.series.episodes.upload_failed"),
        };
      },
    },
    (form) => replacePage(request, form)
  );
