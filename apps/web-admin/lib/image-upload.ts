import type { Locale } from "@publira/i18n";

import { imageFileFormSchema } from "./form-schemas";
import { getMessagesFor } from "./messages";

/**
 * The most one image a console form uploads may weigh: publira server holds a
 * branding image, an eye-catch, a cover, a banner, an author icon, and a reader
 * icon preset each to 10 MiB. `next.config.ts` admits a Server Action body one
 * MiB larger, for the multipart framing and the fields sent beside the image.
 */
export const IMAGE_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

/** The formats every image input of the console offers in its `accept`. */
export const IMAGE_UPLOAD_CONTENT_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

/** The one image a console form uploads, held to the limits above. */
export const imageUploadFileSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return imageFileFormSchema({
    contentTypes: IMAGE_UPLOAD_CONTENT_TYPES,
    maxBytes: IMAGE_UPLOAD_MAX_BYTES,
    messages: {
      required: t("admin.settings.image.validation.file_required"),
      tooLarge: t("admin.settings.image.validation.too_large"),
      unsupportedType: t("admin.settings.image.validation.unsupported_type"),
    },
  });
};

/**
 * The bytes of an uploaded image and the type to send with them. Called inside
 * `withAdminSessionReauth`, so a caller without a session never gets an upload
 * buffered on its behalf.
 */
export const readImageUpload = async (file: File) => ({
  contentType: file.type,
  data: new Uint8Array(await file.arrayBuffer()),
});
