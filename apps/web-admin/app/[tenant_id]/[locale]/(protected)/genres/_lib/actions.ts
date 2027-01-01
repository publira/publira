"use server";

import { getLocales, parseLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  toFormErrorMessage,
  validationErrorMessage,
} from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { z } from "zod";

import type { EyeCatchAspectActionState } from "#components/eye-catch/types";
import { uploadAspectImage } from "#components/eye-catch/upload-aspect-image";
import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { CATALOG_NAME_MAX_LENGTH } from "#lib/catalog-name";
import { assertSameOrigin } from "#lib/csrf";
import { unconfirmedImageMessage } from "#lib/eye-catch-image";
import {
  flagOneFormSchema,
  isFormText,
  optionalTrimmedString,
  requiredRecordId,
  requiredTrimmedString,
} from "#lib/form-schemas";
import {
  createGenre,
  deleteGenre,
  genresCacheTag,
  reorderGenres,
  saveGenreNames,
  updateGenre,
  uploadGenreEyeCatchAspectImage,
} from "#lib/genre";
import { artworkUploadFileSchema, readImageUpload } from "#lib/image-upload";
import { getMessagesFor } from "#lib/messages";
import type { RefusedForm } from "#lib/refused-form";
import { parseReorderForm } from "#lib/reorder-form";
import type { ReorderResult } from "#lib/reorder-form";

import {
  DEFAULT_LOCALE_FIELD,
  nameField,
  savedNameField,
} from "./genre-name-fields";

const nameSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return requiredTrimmedString(
    t("admin.genres.validation.name_required"),
    CATALOG_NAME_MAX_LENGTH,
    t("admin.genres.validation.name_too_long", {
      count: CATALOG_NAME_MAX_LENGTH,
    })
  );
};

const idSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return requiredRecordId(t("admin.genres.validation.id_missing"));
};

const optionalNameSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return optionalTrimmedString(
    CATALOG_NAME_MAX_LENGTH,
    t("admin.genres.validation.name_too_long", {
      count: CATALOG_NAME_MAX_LENGTH,
    })
  );
};

/** One language's field of a genre form, as the form posted it. */
interface PostedGenreName {
  /** Absent for the one field a form without languages posts. */
  translationLocale: Locale | undefined;
  name: string;
  /** What the field held when the form was drawn; empty for a new name. */
  savedName: string;
}

/**
 * The names a genre form posted. A form that knows the site's languages posts
 * a field per language and names the default one, whose name is required and
 * comes first; the others may be left empty. A form that does not posts one
 * field in the default language, as the list's rows do.
 */
const parseGenreNames = async (
  formData: FormData,
  locale: Locale
): Promise<{ ok: true; names: PostedGenreName[] } | RefusedForm> => {
  const read = (name: string): string => {
    const value = formData.get(name);

    return isFormText(value) ? value : "";
  };

  const defaultLocale = parseLocale(read(DEFAULT_LOCALE_FIELD));

  const fields: { translationLocale: Locale | undefined; required: boolean }[] =
    defaultLocale
      ? [
          { required: true, translationLocale: defaultLocale },
          ...getLocales().flatMap((code) =>
            code !== defaultLocale && formData.has(nameField(code))
              ? [{ required: false, translationLocale: code }]
              : []
          ),
        ]
      : [{ required: true, translationLocale: undefined }];

  const [requiredName, optionalName] = await Promise.all([
    nameSchema(locale),
    optionalNameSchema(locale),
  ]);

  const savedNameSchema = optionalTrimmedString();

  const names: PostedGenreName[] = [];
  const fieldErrors: Partial<Record<string, string>> = {};

  for (const { required, translationLocale } of fields) {
    const field = nameField(translationLocale);

    const parsed = (required ? requiredName : optionalName).safeParse(
      read(field)
    );

    if (!parsed.success) {
      fieldErrors[field] = toFormErrorMessage(parsed.error, { locale });
      continue;
    }

    names.push({
      name: parsed.data,
      // Only compared with what was typed, so one that does not parse is
      // treated as no saved name, which writes the name again.
      savedName:
        savedNameSchema.safeParse(read(savedNameField(translationLocale)))
          .data ?? "",
      translationLocale,
    });
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { fieldErrors, message: validationErrorMessage(locale), ok: false };
  }

  return { names, ok: true };
};

/** The genre a rename or a delete addresses. */
const genreRowSchema = async (locale: Locale) =>
  z.object({
    id: await idSchema(locale),
  });

const genreEyeCatchSchema = async (locale: Locale) => {
  const imageFile = await artworkUploadFileSchema(locale);

  return z.object({
    clearEyeCatchImage: flagOneFormSchema,
    currentEyeCatchImageUpdatedAt: optionalTrimmedString(),
    eyeCatchImage: imageFile.optional(),
    id: await idSchema(locale),
  });
};

const rowFormFields = {
  id: { kind: "value", name: "genre_id" },
} as const;

export const createGenreAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, posted] = await Promise.all([
    getMessagesFor(locale),
    parseGenreNames(formData, locale),
  ]);

  if (!posted.ok) {
    return posted;
  }

  // The first name is the default language's, which creates the genre; the
  // others are added to it.
  const [first, ...others] = posted.names;

  const created = await withAdminSessionReauth(() =>
    createGenre(
      {
        tenantId,
        name: first.name,
        translationLocale: first.translationLocale,
      },
      locale
    )
  );

  if (!created.ok) {
    return { message: created.message, ok: false };
  }

  updateTag(genresCacheTag(tenantId));

  const result = await withAdminSessionReauth(() =>
    saveGenreNames(
      {
        id: created.genre.id,
        names: others.flatMap(({ name, translationLocale }) =>
          name === "" ? [] : [{ name, translationLocale }]
        ),
        removedLocales: [],
        tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    // The genre exists, so creating it again would only be refused as taken.
    return {
      message: t("admin.genres.created_names_failed", {
        reason: result.message,
      }),
      ok: false,
    };
  }

  return { message: t("admin.genres.created"), ok: true };
};

export const renameGenreAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    genreRowSchema(locale),
  ]);

  const parsed = schema.safeParse(toFormDataInput(formData, rowFormFields));

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const posted = await parseGenreNames(formData, locale);

  if (!posted.ok) {
    return posted;
  }

  const { id } = parsed.data;

  // A name left as it was is not written again, so a save records only the
  // languages it changed.
  const names = posted.names.flatMap(({ name, savedName, translationLocale }) =>
    name === "" || name === savedName ? [] : [{ name, translationLocale }]
  );

  const removedLocales = posted.names.flatMap(
    ({ name, savedName, translationLocale }) =>
      name === "" && savedName !== "" && translationLocale
        ? [translationLocale]
        : []
  );

  // The names are written one request at a time, so a save that stops part
  // way — refused, or thrown by an error the Action passes on — may already
  // have written the ones before it. The list is cleared however it ends.
  let result: Awaited<ReturnType<typeof saveGenreNames>>;

  try {
    result = await withAdminSessionReauth(() =>
      saveGenreNames({ id, names, removedLocales, tenantId }, locale)
    );
  } finally {
    updateTag(genresCacheTag(tenantId));
  }

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  return {
    message: t("admin.genres.updated"),
    ok: true,
  };
};

export const deleteGenreAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    genreRowSchema(locale),
  ]);

  const parsed = schema.safeParse(toFormDataInput(formData, rowFormFields));

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { id } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    deleteGenre({ id, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(genresCacheTag(tenantId));

  return {
    message: t("admin.genres.deleted"),
    ok: true,
  };
};

export const reorderGenresAction = async (
  formData: FormData
): Promise<ReorderResult> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const parsed = parseReorderForm(formData, t("admin.genres.reorder_failed"));

  if (!parsed.ok) {
    return parsed;
  }

  const result = await withAdminSessionReauth(() =>
    reorderGenres({ ...parsed.value, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(genresCacheTag(tenantId));

  return { ok: true };
};

/**
 * Saves the eye-catch the genre screen submitted: a new image for every ratio,
 * or the removal of the one the genre has. It sends no name, which leaves
 * every name the genre has as it is.
 */
export const updateGenreEyeCatchAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    genreEyeCatchSchema(locale),
  ]);

  const parsed = schema.safeParse(
    toFormDataInput(formData, {
      ...rowFormFields,
      clearEyeCatchImage: { kind: "value", name: "clear_eye_catch_image" },
      currentEyeCatchImageUpdatedAt: {
        kind: "value",
        name: "current_eye_catch_image_updated_at",
      },
      eyeCatchImage: { kind: "file", name: "eye_catch_image" },
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const {
    clearEyeCatchImage,
    currentEyeCatchImageUpdatedAt,
    eyeCatchImage,
    id,
  } = parsed.data;

  if (!(eyeCatchImage || clearEyeCatchImage)) {
    return {
      message: t("admin.genres.validation.eye_catch_choice_required"),
      ok: false,
    };
  }

  const upload = clearEyeCatchImage ? undefined : eyeCatchImage;

  const result = await withAdminSessionReauth(async () => {
    const image = upload && (await readImageUpload(upload));

    return updateGenre(
      {
        eyeCatchImageContentType: image?.contentType,
        eyeCatchImageData: image?.data,
        clearEyeCatchImage,
        id,
        tenantId,
      },
      locale
    );
  });

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  // The genre is saved whatever the check below says about its image, so the
  // list drops what it holds before the check can return.
  updateTag(genresCacheTag(tenantId));

  const unconfirmed =
    upload &&
    (await unconfirmedImageMessage(
      {
        updatedAt: result.genre.eyeCatchImageUpdatedAt,
        variants: result.genre.eyeCatchImageVariants,
      },
      currentEyeCatchImageUpdatedAt,
      locale
    ));

  if (unconfirmed) {
    return { message: unconfirmed, ok: false };
  }

  return { message: t("admin.genres.eye_catch_updated"), ok: true };
};

export const uploadGenreEyeCatchAspectImageAction = async (
  _prevState: EyeCatchAspectActionState,
  formData: FormData
): Promise<EyeCatchAspectActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  return uploadAspectImage(formData, {
    locale,
    tenantId,
    idField: "genre_id",
    idMissingMessage: t("admin.genres.validation.id_missing"),
    upload: async (input) => {
      const result = await uploadGenreEyeCatchAspectImage(input, locale);

      if (result.ok) {
        updateTag(genresCacheTag(input.tenantId));
      }

      return result;
    },
  });
};
