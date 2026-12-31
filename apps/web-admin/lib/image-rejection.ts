import {
  RPC_ERROR_REASON,
  RPC_FIELD_VIOLATION_REASON,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";

import type { AdminMessageAccessor } from "./messages";

/**
 * Whether an `invalid_argument` rejection is about the eye-catch image.
 *
 * Series and label forms both submit metadata and an eye-catch image in one
 * request, and the server answers either kind of problem with
 * `invalid_argument`. The server identifies image failures with a
 * `google.rpc.BadRequest` field violation, so the form can choose the right
 * wording without reading its message. The RPCs that save a whole eye-catch
 * on its own carry the image in `image_data` instead, and are answered the
 * same way.
 *
 * The message itself stays per-form: the size requirements differ.
 */
export const mentionsImageRejection = (cause: unknown): boolean =>
  rpcErrorHasFieldViolation(cause, "eye_catch_image_data") ||
  rpcErrorHasFieldViolation(cause, "image_data");

/**
 * Whether an upload was refused for its format alone. The console admits only
 * formats publira server knows, so this is an install without the image
 * processing service refusing a HEIC, an AVIF, or a JPEG XL.
 */
const mentionsImageFormatRejection = (cause: unknown): boolean =>
  rpcErrorHasFieldViolation(cause, "eye_catch_image_content_type") ||
  rpcErrorHasFieldViolation(cause, "image_content_type");

/** The fields the admin API takes an image in. */
const IMAGE_FIELDS = [
  "data",
  "eye_catch_image_data",
  "icon_data",
  "icon_image_data",
  "image_data",
  "logo_data",
] as const;

/** Whether an image was refused because it holds more than one frame. */
export const mentionsAnimatedImage = (cause: unknown): boolean =>
  IMAGE_FIELDS.some((field) =>
    rpcErrorHasFieldViolation(
      cause,
      field,
      RPC_FIELD_VIOLATION_REASON.imageAnimated
    )
  );

/**
 * The copy of a refusal that reads the same on every form, or `undefined` for
 * one the form words itself, such as an image that is too small for it.
 */
export const imageRefusalMessage = (
  cause: unknown,
  t: AdminMessageAccessor
): string | undefined => {
  if (mentionsAnimatedImage(cause)) {
    return t("admin.errors.image_animated");
  }

  return mentionsImageFormatRejection(cause)
    ? t("admin.errors.image_format_refused")
    : undefined;
};

/** Whether an `invalid_argument` rejection is about the uploaded icon. */
export const mentionsIconRejection = (cause: unknown): boolean =>
  rpcErrorHasFieldViolation(cause, "icon_data");

/**
 * Whether an `invalid_argument` rejection is about the image sent for a single
 * aspect ratio. Those RPCs carry the image in `image_data`, so the whole
 * eye-catch fields above never name it, and the minimum the image missed is
 * the ratio's own — the slot that submitted writes the wording.
 *
 * `crop` counts as the same failure. The console never lets a frame go below
 * the ratio's minimum, so a rectangle the API refuses for its size is one the
 * console could not make any larger: the image behind it is the small one, and
 * that is what the slot's wording tells the editor to replace.
 *
 * An animation does not count, because no size of it is taken.
 */
export const mentionsAspectImageRejection = (cause: unknown): boolean =>
  !mentionsAnimatedImage(cause) &&
  (rpcErrorHasFieldViolation(cause, "image_data") ||
    rpcErrorHasFieldViolation(cause, "crop"));

/**
 * Whether an upload was refused because the platform has no object store saved
 * yet. Only a platform operator can fix that, so every upload surface words it
 * apart from the "try again later" failure a retry could clear.
 */
export const mentionsStorageNotConfigured = (cause: unknown): boolean =>
  rpcErrorHasReason(cause, RPC_ERROR_REASON.storageNotConfigured);
