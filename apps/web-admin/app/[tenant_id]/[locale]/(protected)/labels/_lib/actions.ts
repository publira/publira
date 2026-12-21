"use server";

import type { Locale } from "@publira/i18n";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { eyeCatchAspectImageInvalidMessage } from "#components/eye-catch/aspects";
import type { EyeCatchAspectActionState } from "#components/eye-catch/types";
import { getActionLocale } from "#lib/action-messages";
import { verifyAdminSession, withAdminSessionReauth } from "#lib/auth-session";
import { CROP_RECT_FIELD } from "#lib/crop-rect";
import { assertSameOrigin } from "#lib/csrf";
import {
  flagOneFormSchema,
  optionalCropRectFormSchema,
  optionalTrimmedString,
  requiredRecordId,
  requiredTrimmedString,
} from "#lib/form-schemas";
import { imageUploadFileSchema } from "#lib/image-upload";
import {
  createLabel,
  deleteLabel,
  getLabelForTenant,
  saveLabelEyeCatchImage,
  updateLabel,
  uploadLabelEyeCatchAspectImage,
} from "#lib/label";
import { getMessagesFor } from "#lib/messages";
import { promotionCodesCacheTag } from "#lib/promotion-code";
import { seriesListCacheTag } from "#lib/series";

import { LABEL_NAME_MAX_LENGTH } from "../label-types";
import type {
  LabelActionState,
  LabelDeleteActionState,
  LabelMutationMode,
} from "../label-types";

const labelCommonSchema = async (locale: Locale) => {
  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    imageUploadFileSchema(locale),
  ]);

  return z.object({
    eyeCatchImage: imageFile.optional(),
    name: requiredTrimmedString(
      t("admin.labels.validation.name_required"),
      LABEL_NAME_MAX_LENGTH,
      t("admin.labels.validation.name_too_long", {
        count: String(LABEL_NAME_MAX_LENGTH),
      })
    ),
    tenantId: requiredTrimmedString(
      t("admin.labels.validation.tenant_missing")
    ),
  });
};

const labelUpdateSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    labelCommonSchema(locale),
  ]);

  return base.omit({ eyeCatchImage: true }).extend({
    id: requiredRecordId(t("admin.labels.validation.id_missing")),
  });
};

/**
 * The eye-catch tab's save: the image and the ids, and not the name, which the
 * eye-catch RPCs leave as it is stored.
 */
const labelEyeCatchSchema = async (locale: Locale) => {
  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    imageUploadFileSchema(locale),
  ]);

  return z.object({
    clearEyeCatchImage: flagOneFormSchema,
    currentEyeCatchImageUpdatedAt: optionalTrimmedString(),
    eyeCatchImage: imageFile.optional(),
    id: requiredRecordId(t("admin.labels.validation.id_missing")),
    publicId: requiredTrimmedString(t("admin.labels.validation.id_missing")),
    tenantId: requiredTrimmedString(
      t("admin.labels.validation.tenant_missing")
    ),
  });
};

const labelFormFields = {
  eyeCatchImage: { kind: "file", name: "eye_catch_image" },
  name: "value",
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

type LabelActionFailure = Extract<LabelActionState, { ok: false }>;

const toFailure = (
  message: string,
  mode: LabelMutationMode
): LabelActionFailure => ({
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
    eyeCatchImageContentType: file.type,
    eyeCatchImageData: new Uint8Array(await file.arrayBuffer()),
  };
};

export const createLabelAction = async (
  _prevState: LabelActionState,
  formData: FormData
): Promise<LabelActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await labelCommonSchema(locale);
  const parsed = schema.safeParse(toFormDataInput(formData, labelFormFields));

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }), "create");
  }

  const { eyeCatchImage, name, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(async () =>
    createLabel(
      {
        ...(await toEyeCatchImage(eyeCatchImage)),
        name,
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message, "create");
  }

  updateTag(`labels-${tenantId}`);

  redirect(`/labels/${result.label.publicId}?created=1`);
};

/** Drops every read that shows the label, its name included. */
const updateLabelTags = (tenantId: string, publicId: string) => {
  updateTag(`labels-${tenantId}`);
  updateTag(`label-${tenantId}-${publicId}`);
  // `/series` names each row's label, so a rename has to reach that list too.
  updateTag(seriesListCacheTag(tenantId));
};

export const updateLabelAction = async (
  _prevState: LabelActionState,
  formData: FormData
): Promise<LabelActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    labelUpdateSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      id: { kind: "value", name: "label_id" },
      name: "value",
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }), "update");
  }

  const { id, name, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    updateLabel({ id, name, tenantId }, locale)
  );

  if (!result.ok) {
    return toFailure(result.message, "update");
  }

  updateLabelTags(tenantId, result.label.publicId);

  return {
    message: t("admin.labels.updated"),
    mode: "update",
    ok: true,
  };
};

export const updateLabelEyeCatchAction = async (
  _prevState: LabelActionState,
  formData: FormData
): Promise<LabelActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    labelEyeCatchSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      clearEyeCatchImage: { kind: "value", name: "clear_eye_catch_image" },
      currentEyeCatchImageUpdatedAt: {
        kind: "value",
        name: "current_eye_catch_image_updated_at",
      },
      eyeCatchImage: { kind: "file", name: "eye_catch_image" },
      id: { kind: "value", name: "label_id" },
      publicId: { kind: "value", name: "label_public_id" },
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

  // A form submitted with neither an image nor the removal has nothing to
  // save, as the genre eye-catch tab answers it.
  if (!(eyeCatchImage || clearEyeCatchImage)) {
    return {
      message: t("admin.labels.eye_catch_updated"),
      mode: "update",
      ok: true,
    };
  }

  const upload = clearEyeCatchImage ? undefined : eyeCatchImage;

  const result = await withAdminSessionReauth(async () =>
    saveLabelEyeCatchImage(
      {
        image: upload
          ? {
              contentType: upload.type,
              data: new Uint8Array(await upload.arrayBuffer()),
            }
          : null,
        id,
        publicId,
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message, "update");
  }

  // The label is saved whatever the checks below say about its image, so every
  // read that shows it drops what it holds before either of them can return.
  updateLabelTags(tenantId, result.label.publicId);

  if (upload && (result.label.eyeCatchImageVariants?.length ?? 0) === 0) {
    return toFailure(t("admin.labels.eye_catch_variants_missing"), "update");
  }

  if (
    upload &&
    currentEyeCatchImageUpdatedAt.length > 0 &&
    result.label.eyeCatchImageUpdatedAt === currentEyeCatchImageUpdatedAt
  ) {
    return toFailure(
      t("admin.labels.eye_catch_upload_not_reflected"),
      "update"
    );
  }

  return {
    message: t("admin.labels.eye_catch_updated"),
    mode: "update",
    ok: true,
  };
};

const deleteLabelSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    id: requiredRecordId(t("admin.labels.validation.id_missing")),
    // Compared as it was typed, as the dialog compares it.
    nameConfirmation: z.string().catch(""),
    publicId: requiredTrimmedString(t("admin.labels.validation.id_missing")),
    tenantId: requiredTrimmedString(
      t("admin.labels.validation.tenant_missing")
    ),
  });
};

/**
 * Deletes the label once the name typed into the dialog is the one it has,
 * then leaves for the label list. The list names the label in its toast from
 * the query string, since no label is left to read it from.
 */
export const deleteLabelAction = async (
  _prevState: LabelDeleteActionState,
  formData: FormData
): Promise<LabelDeleteActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await deleteLabelSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      id: { kind: "value", name: "label_id" },
      nameConfirmation: { kind: "value", name: "name_confirmation" },
      publicId: { kind: "value", name: "label_public_id" },
      tenantId: { kind: "value", name: "tenant_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { id, nameConfirmation, publicId, tenantId } = parsed.data;
  await verifyAdminSession(tenantId);

  const [t, target] = await Promise.all([
    getMessagesFor(locale),
    getLabelForTenant({ publicId, tenantId }, locale),
  ]);

  if (!target.ok) {
    return {
      message: target.notFound
        ? t("admin.labels.delete.not_found")
        : target.message,
      ok: false,
    };
  }

  if (target.label.id !== id) {
    return { message: t("admin.labels.validation.id_missing"), ok: false };
  }

  const { name } = target.label;

  if (nameConfirmation !== name) {
    return { message: t("admin.labels.delete.name_mismatch"), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    deleteLabel({ id, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false, reference: result.reference };
  }

  updateTag(`labels-${tenantId}`);
  updateTag(`label-${tenantId}-${publicId}`);
  // The promotion codes for the label that were deleted before anyone redeemed
  // them went with it.
  updateTag(promotionCodesCacheTag(tenantId));

  redirect("/labels?deleted=1");
};

const eyeCatchAspectSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    crop: optionalCropRectFormSchema(t("admin.image_crop.invalid")),
    id: requiredRecordId(t("admin.labels.validation.id_missing")),
    tenantId: requiredTrimmedString(
      t("admin.labels.validation.tenant_missing")
    ),
    variantType: requiredTrimmedString(
      t("admin.eye_catch.aspect.variant_type_missing")
    ),
  });
};

const eyeCatchAspectFormFields = {
  crop: { kind: "value", name: CROP_RECT_FIELD },
  id: { kind: "value", name: "label_id" },
  tenantId: { kind: "value", name: "tenant_id" },
  variantType: { kind: "value", name: "variant_type" },
} as const;

const toAspectFailure = (message: string): EyeCatchAspectActionState => ({
  message,
  ok: false,
});

export const uploadLabelEyeCatchAspectImageAction = async (
  _prevState: EyeCatchAspectActionState,
  formData: FormData
): Promise<EyeCatchAspectActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema, imageFile] = await Promise.all([
    getMessagesFor(locale),
    eyeCatchAspectSchema(locale),
    imageUploadFileSchema(locale),
  ]);

  const parsed = schema.extend({ aspectImage: imageFile.optional() }).safeParse(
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

  const result = await withAdminSessionReauth(async () =>
    uploadLabelEyeCatchAspectImage(
      {
        imageContentType: aspectImage.type,
        imageData: new Uint8Array(await aspectImage.arrayBuffer()),
        crop,
        id,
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

  updateTag(`labels-${tenantId}`);
  updateTag(`label-${tenantId}-${result.label.publicId}`);

  return {
    message: t("admin.eye_catch.aspect.uploaded"),
    ok: true,
  };
};
