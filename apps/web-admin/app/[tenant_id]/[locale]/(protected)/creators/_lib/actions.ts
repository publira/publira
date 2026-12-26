"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionLocale } from "#lib/action-messages";
import { verifyAdminSession, withAdminSessionReauth } from "#lib/auth-session";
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
import { imageUploadFileSchema } from "#lib/image-upload";
import { getMessagesFor } from "#lib/messages";

import { CREATOR_NAME_MAX_LENGTH } from "../creator-types";
import type {
  CreatorActionState,
  CreatorDeleteActionState,
  CreatorMutationMode,
} from "../creator-types";

const creatorCommonSchema = async (locale: Locale) => {
  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    imageUploadFileSchema(locale),
  ]);

  return z.object({
    clearIconImage: flagOneFormSchema,
    iconImage: imageFile.optional(),
    iconImageCrop: optionalCropRectFormSchema(t("admin.image_crop.invalid")),
    name: requiredTrimmedString(
      t("admin.creators.validation.name_required"),
      CREATOR_NAME_MAX_LENGTH,
      t("admin.creators.validation.name_too_long", {
        count: CREATOR_NAME_MAX_LENGTH,
      })
    ),
    profileText: optionalTrimmedString(10_000),
    tenantId: requiredTrimmedString(
      t("admin.creators.validation.tenant_missing")
    ),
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
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

const toFailure = (
  message: string,
  mode: CreatorMutationMode
): CreatorActionState => ({
  message,
  mode,
  ok: false,
});

const toIconImage = async (file: File | undefined) => {
  if (!file) {
    return { iconImageContentType: undefined, iconImageData: undefined };
  }

  return {
    iconImageContentType: file.type,
    iconImageData: new Uint8Array(await file.arrayBuffer()),
  };
};

export const createCreatorAction = async (
  _prevState: CreatorActionState,
  formData: FormData
): Promise<CreatorActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await creatorCommonSchema(locale);
  const parsed = schema.safeParse(toFormDataInput(formData, creatorFormFields));

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }), "create");
  }

  const { iconImage, iconImageCrop, name, profileText, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(async () =>
    createCreator(
      {
        ...(await toIconImage(iconImage)),
        iconImageCrop,
        name,
        profileText,
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message, "create");
  }

  updateTag(creatorsCacheTag(tenantId));

  redirect(`${encodePath("creators", result.creator.publicId)}?created=1`);
};

export const updateCreatorAction = async (
  _prevState: CreatorActionState,
  formData: FormData
): Promise<CreatorActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    creatorUpdateSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...creatorFormFields,
      id: { kind: "value", name: "creator_id" },
    })
  );

  if (!parsed.success) {
    return toFailure(toFormErrorMessage(parsed.error, { locale }), "update");
  }

  const {
    clearIconImage,
    iconImage,
    iconImageCrop,
    id,
    name,
    profileText,
    tenantId,
  } = parsed.data;

  const result = await withAdminSessionReauth(async () =>
    updateCreator(
      {
        ...(await toIconImage(iconImage)),
        clearIconImage,
        iconImageCrop,
        id,
        name,
        profileText,
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return toFailure(result.message, "update");
  }

  updateTag(creatorsCacheTag(tenantId));
  updateTag(creatorCacheTag(tenantId, result.creator.publicId));

  return {
    creator: result.creator,
    message: t("admin.creators.updated"),
    mode: "update",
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
    tenantId: requiredTrimmedString(
      t("admin.creators.validation.tenant_missing")
    ),
  });
};

/**
 * Deletes the Author once the name typed into the dialog is the one they
 * have, then leaves for the Author list. The list names them in its toast from
 * the query string, since no Author is left to read it from.
 */
export const deleteCreatorAction = async (
  _prevState: CreatorDeleteActionState,
  formData: FormData
): Promise<CreatorDeleteActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);
  const schema = await deleteCreatorSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      id: { kind: "value", name: "creator_id" },
      nameConfirmation: { kind: "value", name: "name_confirmation" },
      publicId: { kind: "value", name: "creator_public_id" },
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
    getCreator({ publicId, tenantId }, locale),
  ]);

  if (!target.ok) {
    return {
      message: target.notFound
        ? t("admin.creators.delete.not_found")
        : target.message,
      ok: false,
    };
  }

  if (target.creator.id !== id) {
    return { message: t("admin.creators.validation.id_missing"), ok: false };
  }

  const { name } = target.creator;

  if (nameConfirmation !== name) {
    return { message: t("admin.creators.delete.name_mismatch"), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    deleteCreator({ id, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false, reference: result.reference };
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
    tenantId: requiredTrimmedString(
      t("admin.creators.validation.tenant_missing")
    ),
  });
};

const creatorAccountFormFields = {
  creatorId: { kind: "value", name: "creator_id" },
  creatorPublicId: { kind: "value", name: "creator_public_id" },
  readerId: { kind: "value", name: "reader_id" },
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

export const linkCreatorAccountAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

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

  const { creatorId, creatorPublicId, readerId, tenantId } = parsed.data;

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
  const locale = await getActionLocale(formData);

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

  const { creatorId, creatorPublicId, readerId, tenantId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    unlinkCreatorAccount({ creatorId, readerId, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(creatorCacheTag(tenantId, creatorPublicId));

  return { message: t("admin.creators.accounts.unlinked"), ok: true };
};
