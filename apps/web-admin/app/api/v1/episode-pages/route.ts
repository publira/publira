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
  uploadEpisodePages,
} from "#lib/episode";
import {
  EPISODE_PAGES_UPLOAD_BODY_MAX_BYTES,
  EPISODE_PAGES_UPLOAD_MAX_BYTES,
} from "#lib/episode-pages-upload";
import { withReviewReopened } from "#lib/episode-review";
import {
  fileListFormSchema,
  optionalFileFormSchema,
  optionalRecordId,
  requiredRecordId,
} from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";
import type { PageUploadForm } from "#lib/page-upload-request";
import {
  handlePageUpload,
  refuse,
  respond,
  signInAgain,
} from "#lib/page-upload-request";

const uploadFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    archive: optionalFileFormSchema,
    episodeId: requiredRecordId(
      t("admin.series.episodes.validation.episode_missing")
    ),
    pages: fileListFormSchema,
    // An archive is unpacked against its series, which the API cannot infer.
    seriesId: optionalRecordId(),
    uploadMode: z.preprocess(
      (value) => (value === "zip" || value === "epub" ? value : "pages"),
      z.enum(["pages", "zip", "epub"])
    ),
  });
};

const isArchiveOfMode = (archive: File, mode: "epub" | "zip") => {
  const name = archive.name.toLowerCase();
  const type = archive.type.toLowerCase();

  return mode === "zip"
    ? type === "application/zip" || name.endsWith(".zip")
    : type.includes("application/epub+zip") || name.endsWith(".epub");
};

type UploadInput = Parameters<typeof uploadEpisodePages>[0];

/** What the form asks to upload, or why it cannot be. */
const readUpload = async (
  formData: FormData,
  tenantId: string,
  locale: Locale
): Promise<{ input: UploadInput } | { refusal: string }> => {
  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    uploadFormSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      archive: { kind: "file", name: "archive" },
      episodeId: { kind: "value", name: "episode_id" },
      pages: { kind: "files", name: "pages" },
      seriesId: { kind: "value", name: "series_id" },
      uploadMode: { kind: "value", name: "upload_mode" },
    })
  );

  if (!parsed.success) {
    return { refusal: toFormErrorMessage(parsed.error, { locale }) };
  }

  const { archive, episodeId, pages, seriesId, uploadMode } = parsed.data;

  if (uploadMode === "pages") {
    return pages.length === 0
      ? { refusal: t("admin.series.episodes.validation.pages_required") }
      : { input: { episodeId, pages, tenantId } };
  }

  if (seriesId === "") {
    return { refusal: t("admin.series.episodes.validation.series_missing") };
  }

  if (!archive) {
    return {
      refusal:
        uploadMode === "zip"
          ? t("admin.series.episodes.validation.zip_required")
          : t("admin.series.episodes.validation.epub_required"),
    };
  }

  if (!isArchiveOfMode(archive, uploadMode)) {
    return {
      refusal:
        uploadMode === "zip"
          ? t("admin.series.episodes.validation.zip_invalid")
          : t("admin.series.episodes.validation.epub_invalid"),
    };
  }

  return { input: { archive, episodeId, seriesId, tenantId } };
};

const uploadedBytes = ({ archive, pages }: UploadInput) =>
  (archive?.size ?? 0) +
  (pages ?? []).reduce((total, page) => total + page.size, 0);

const addPages = async (
  request: NextRequest,
  { formData, locale, tenantId }: PageUploadForm
) => {
  const [t, upload] = await Promise.all([
    getMessagesFor(locale),
    readUpload(formData, tenantId, locale),
  ]);

  if ("refusal" in upload) {
    return refuse(upload.refusal, 400);
  }

  const { input } = upload;

  // The framing allowance lets a body through with files a little over what
  // publira server takes, which would be sent for nothing.
  if (uploadedBytes(input) > EPISODE_PAGES_UPLOAD_MAX_BYTES) {
    return refuse(t("admin.series.episodes.validation.upload_too_large"), 413);
  }

  let result: Awaited<ReturnType<typeof uploadEpisodePages>> & {
    reviewReopened: boolean;
  };

  try {
    result = await withReviewReopened(
      { episodeId: input.episodeId, tenantId },
      () => uploadEpisodePages(input, locale)
    );
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      return signInAgain(request, locale);
    }

    throw error;
  }

  if (!result.ok && !result.outcomeUnknown) {
    return refuse(result.message, 422);
  }

  // The screen refreshes once this answers, so nothing it reads may be served
  // stale; `updateTag` would say the same, but it is for Server Actions only.
  revalidateTag(episodesCacheTag(tenantId), { expire: 0 });
  revalidateTag(episodeCacheTag(tenantId, input.episodeId), { expire: 0 });

  if (!result.ok) {
    return respond(
      { message: result.message, ok: false, outcomeUnknown: true },
      422
    );
  }

  return respond(
    {
      message: result.reviewReopened
        ? t("admin.series.episodes.review.reopened")
        : t("admin.series.episodes.pages_uploaded"),
      ok: true,
    },
    200
  );
};

/**
 * Adds the page images, ZIP, or ePub the episode edit screen submits.
 *
 * The tenant is the one the host names, the operator must be able to edit it,
 * and the declared length must be within
 * {@link EPISODE_PAGES_UPLOAD_BODY_MAX_BYTES} — all before the body is read,
 * which is what this route is for. The answer is JSON for the screen's `fetch`;
 * a success expires the episode's tags, and so does a call to the API that
 * failed without an answer, since the pages may be in; the screen refreshes
 * itself after either.
 */
export const POST = (request: NextRequest) =>
  handlePageUpload(
    request,
    {
      maxBytes: EPISODE_PAGES_UPLOAD_BODY_MAX_BYTES,
      refusals: async (locale) => {
        const t = await getMessagesFor(locale);

        return {
          tooLarge: t("admin.series.episodes.validation.upload_too_large"),
          unreadable: t("admin.series.episodes.upload_failed"),
        };
      },
    },
    (form) => addPages(request, form)
  );
