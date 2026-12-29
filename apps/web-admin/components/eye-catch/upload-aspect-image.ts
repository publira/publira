import type { Locale } from "@publira/i18n";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { CROP_RECT_FIELD } from "#lib/crop-rect";
import type { CropRect } from "#lib/crop-rect";
import {
  optionalCropRectFormSchema,
  requiredRecordId,
  requiredTrimmedString,
} from "#lib/form-schemas";
import { artworkUploadFileSchema, readImageUpload } from "#lib/image-upload";
import { getMessagesFor } from "#lib/messages";
import type { AdminMessageAccessor } from "#lib/messages";

import { eyeCatchAspectImageInvalidMessage } from "./aspects";
import type { EyeCatchAspectActionState } from "./types";

/** One ratio's image, as the RPC that stores it takes it. */
interface AspectImageInput {
  crop?: CropRect;
  /** The record the image belongs to. */
  id: string;
  imageContentType: string;
  imageData: Uint8Array;
  tenantId: string;
  variantType: string;
}

interface AspectImageUploadOptions {
  /** The form field that names the record. */
  idField: string;
  /** What to answer when that field holds no record id. */
  idMissingMessage: (t: AdminMessageAccessor) => string;
  /** Stores the image, and drops the cached reads that show it once it has. */
  upload: (
    input: AspectImageInput,
    locale: Locale
  ) => Promise<
    | { ok: true }
    | { imageRejected: true; ok: false }
    | { message: string; ok: false }
  >;
}

/**
 * Reads the form one ratio's slot posts, and has `upload` replace the image of
 * that ratio. The Action checks the origin with `assertSameOrigin` before it
 * calls this.
 */
export const uploadAspectImage = async (
  formData: FormData,
  { idField, idMissingMessage, upload }: AspectImageUploadOptions
): Promise<EyeCatchAspectActionState> => {
  const { locale, tenantId } = await getActionContext(formData);

  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    artworkUploadFileSchema(locale),
  ]);

  const parsed = z
    .object({
      aspectImage: imageFile.optional(),
      crop: optionalCropRectFormSchema(
        t("admin.image_crop.validation.invalid")
      ),
      id: requiredRecordId(idMissingMessage(t)),
      variantType: requiredTrimmedString(
        t("admin.eye_catch.aspect.validation.variant_type_missing")
      ),
    })
    .safeParse(
      toFormDataInput(formData, {
        aspectImage: { kind: "file", name: "aspect_image" },
        crop: { kind: "value", name: CROP_RECT_FIELD },
        id: { kind: "value", name: idField },
        variantType: { kind: "value", name: "variant_type" },
      })
    );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { aspectImage, crop, id, variantType } = parsed.data;

  if (!aspectImage) {
    return {
      message: t("admin.eye_catch.aspect.validation.image_required"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(async () => {
    const image = await readImageUpload(aspectImage);

    return upload(
      {
        imageContentType: image.contentType,
        imageData: image.data,
        crop,
        id,
        tenantId,
        variantType,
      },
      locale
    );
  });

  if (!result.ok) {
    return {
      message:
        "imageRejected" in result
          ? eyeCatchAspectImageInvalidMessage(t, variantType)
          : result.message,
      ok: false,
    };
  }

  return { message: t("admin.eye_catch.aspect.uploaded"), ok: true };
};
