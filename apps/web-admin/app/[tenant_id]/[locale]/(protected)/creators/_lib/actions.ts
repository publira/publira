"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { verifyAdminSession, withAdminSessionReauth } from "#lib/auth-session";
import { deleteConfirmedRecord } from "#lib/confirmed-deletion";
import {
  createCreator,
  creatorCacheTag,
  creatorsCacheTag,
  deleteCreator,
  getCreator,
  linkCreatorAccount,
  unlinkCreatorAccount,
  updateCreator,
} from "#lib/creator";
import { CROP_RECT_FIELD } from "#lib/crop-rect";
import { assertSameOrigin } from "#lib/csrf";
import {
  flagOneFormSchema,
  optionalCropRectFormSchema,
  optionalTrimmedString,
  requiredPublicId,
  requiredRecordId,
  requiredTrimmedString,
} from "#lib/form-schemas";
import { imageUploadFileSchema, readImageUpload } from "#lib/image-upload";
import { getMessagesFor } from "#lib/messages";
import { refusedForm } from "#lib/refused-form";

import { CREATOR_NAME_MAX_LENGTH } from "../creator-types";
import type { CreatorDeleteActionState } from "../creator-types";

const creatorCommonSchema = async (locale: Locale) => {
  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    imageUploadFileSchema(locale),
  ]);

  return z.object({
    clearIconImage: flagOneFormSchema,
    iconImage: imageFile.optional(),
    iconImageCrop: optionalCropRectFormSchema(
      t("admin.image_crop.validation.invalid")
    ),
    name: requiredTrimmedString(
      t("admin.creators.validation.name_required"),
      CREATOR_NAME_MAX_LENGTH,
      t("admin.creators.validation.name_too_long", {
        count: CREATOR_NAME_MAX_LENGTH,
      })
    ),
    profileText: optionalTrimmedString(10_000),
  });
};

const creatorUpdateSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    creatorCommonSchema(locale),
  ]);

  return base.extend({
    id: requiredRecordId(t("admin.creators.validation.id_missing")),
  });
};

const creatorFormFields = {
  clearIconImage: { kind: "value", name: "clear_icon_image" },
  iconImage: { kind: "file", name: "icon_image" },
  iconImageCrop: { kind: "value", name: CROP_RECT_FIELD },
  name: "value",
  profileText: { kind: "value", name: "profile_text" },
} as const;

const toFailure = (message: string): ActionForm.State => ({
  message,
  ok: false,
});

export const createCreatorAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await creatorCommonSchema(locale);
  const parsed = schema.safeParse(toFormDataInput(formData, creatorFormFields));

  if (!parsed.success) {
    return refusedForm(parsed.error, creatorFormFields, { locale });
  }

  const { iconImage, iconImageCrop, name, profileText } = parsed.data;

  const result = await withAdminSessionReauth(async () => {
    const icon = iconImage && (await readImageUpload(iconImage));

    return createCreator(
      {
        iconImageContentType: icon?.contentType,
        iconImageData: icon?.data,
        iconImageCrop,
        name,
        profileText,
        tenantId,
      },
      locale
    );
  });

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(creatorsCacheTag(tenantId));

  redirect(`${encodePath("creators", result.creator.publicId)}?created=1`);
};

export const updateCreatorAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    creatorUpdateSchema(locale),
  ]);

  const fields = {
    ...creatorFormFields,
    id: { kind: "value", name: "creator_id" },
  } as const;

  const parsed = schema.safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { hidden: ["id"], locale });
  }

  const { clearIconImage, iconImage, iconImageCrop, id, name, profileText } =
    parsed.data;

  const result = await withAdminSessionReauth(async () => {
    const icon = iconImage && (await readImageUpload(iconImage));

    return updateCreator(
      {
        iconImageContentType: icon?.contentType,
        iconImageData: icon?.data,
        clearIconImage,
        iconImageCrop,
        id,
        name,
        profileText,
        tenantId,
      },
      locale
    );
  });

  if (!result.ok) {
    return toFailure(result.message);
  }

  updateTag(creatorsCacheTag(tenantId));
  updateTag(creatorCacheTag(tenantId, result.creator.publicId));

  return {
    message: t("admin.creators.updated"),
    ok: true,
  };
};

const deleteCreatorSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    id: requiredRecordId(t("admin.creators.validation.id_missing")),
    // Compared as it was typed, as the dialog compares it.
    nameConfirmation: z.string().catch(""),
    publicId: requiredPublicId(t("admin.creators.validation.id_missing")),
  });
};

/**
 * Deletes the Author once the name typed into the dialog is the one they
 * have, then leaves for the Author list.
 */
export const deleteCreatorAction = async (
  _prevState: CreatorDeleteActionState,
  formData: FormData
): Promise<CreatorDeleteActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const schema = await deleteCreatorSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      id: { kind: "value", name: "creator_id" },
      nameConfirmation: { kind: "value", name: "name_confirmation" },
      publicId: { kind: "value", name: "creator_public_id" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { id, nameConfirmation, publicId } = parsed.data;
  await verifyAdminSession(tenantId);

  const t = await getMessagesFor(locale);

  const refusal = await deleteConfirmedRecord({
    id,
    nameConfirmation,
    idMismatchMessage: t("admin.creators.validation.id_missing"),
    nameMismatchMessage: t("admin.creators.delete.validation.name_mismatch"),
    read: async () => {
      const result = await getCreator({ publicId, tenantId }, locale);

      if (!result.ok) {
        return {
          message: result.notFound
            ? t("admin.creators.delete.errors.not_found")
            : result.message,
          ok: false,
        };
      }

      return {
        ok: true,
        target: { id: result.creator.id, name: result.creator.name },
      };
    },
    remove: () => deleteCreator({ id, tenantId }, locale),
  });

  if (refusal) {
    return refusal;
  }

  updateTag(creatorsCacheTag(tenantId));
  updateTag(creatorCacheTag(tenantId, publicId));

  redirect("/creators?deleted=1");
};

const creatorAccountSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    creatorId: requiredRecordId(
      t("admin.creators.accounts.validation.creator_missing")
    ),
    creatorPublicId: requiredPublicId(
      t("admin.creators.accounts.validation.creator_missing")
    ),
    readerId: requiredRecordId(
      t("admin.creators.accounts.validation.reader_required")
    ),
  });
};

const creatorAccountFormFields = {
  creatorId: { kind: "value", name: "creator_id" },
  creatorPublicId: { kind: "value", name: "creator_public_id" },
  readerId: { kind: "value", name: "reader_id" },
} as const;

export const linkCreatorAccountAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    creatorAccountSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, creatorAccountFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { creatorId, creatorPublicId, readerId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    linkCreatorAccount({ creatorId, readerId, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(creatorCacheTag(tenantId, creatorPublicId));

  const account = result.accounts.find((item) => item.id === readerId);

  return {
    message: t("admin.creators.accounts.linked", {
      name: account?.name || account?.email || "",
    }),
    ok: true,
  };
};

export const unlinkCreatorAccountAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    creatorAccountSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, creatorAccountFormFields)
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { creatorId, creatorPublicId, readerId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    unlinkCreatorAccount({ creatorId, readerId, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(creatorCacheTag(tenantId, creatorPublicId));

  return { message: t("admin.creators.accounts.unlinked"), ok: true };
};
