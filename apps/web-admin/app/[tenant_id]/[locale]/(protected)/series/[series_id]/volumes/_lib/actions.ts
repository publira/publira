"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";
import { toFieldErrors, toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { unconfirmedImageMessage } from "#lib/eye-catch-image";
import {
  flagOneFormSchema,
  isFormText,
  jsonRecordIdArrayFormSchema,
  optionalAbsoluteUrlFormSchema,
  optionalTrimmedString,
  requiredPublicId,
  requiredRecordId,
  requiredTrimmedString,
} from "#lib/form-schemas";
import { artworkUploadFileSchema, readImageUpload } from "#lib/image-upload";
import { getMessagesFor } from "#lib/messages";
import {
  parseTenantPrice,
  rawPriceFormSchema,
  refusedPrice,
} from "#lib/price-action";
import { promotionCodesCacheTag } from "#lib/promotion-code";
import { purchasesCacheTag } from "#lib/purchase";
import { refusedField, refusedForm } from "#lib/refused-form";
import type { RefusedForm } from "#lib/refused-form";
import { parseReorderForm } from "#lib/reorder-form";
import type { ReorderResult } from "#lib/reorder-form";
import {
  createVolume,
  deleteVolumeCoverImage,
  publishVolume,
  reorderVolumes,
  setVolumeBookstoreLinks,
  setVolumeEpisodes,
  updateVolume,
  uploadVolumeCoverImage,
  volumesCacheTag,
} from "#lib/volume";
import {
  bookstoreLinkFieldName,
  MAX_BOOKSTORE_LINK_LABEL_LENGTH,
  MAX_BOOKSTORE_LINK_URL_LENGTH,
  MAX_VOLUME_BOOKSTORE_LINKS,
} from "#lib/volume-bookstore-links";

/** The fields every volume form posts: whose series, and which tenant's. */
const seriesFieldsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    seriesId: requiredRecordId(
      t("admin.series.volumes.validation.series_missing")
    ),
  });
};

const seriesFormFields = {
  seriesId: { kind: "value", name: "series_id" },
} as const;

/** {@link seriesFieldsSchema} and the volume a form on its screen writes. */
const volumeFieldsSchema = async (locale: Locale) => {
  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    seriesFieldsSchema(locale),
  ]);

  return base.extend({
    id: requiredRecordId(t("admin.series.volumes.validation.id_missing")),
  });
};

const volumeFormFields = {
  ...seriesFormFields,
  id: { kind: "value", name: "volume_id" },
} as const;

/** The title and the price a create and an update both post. */
const detailsFieldsSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return z.object({
    price: rawPriceFormSchema,
    priceCurrency: optionalTrimmedString(),
    title: requiredTrimmedString(
      t("admin.series.volumes.validation.title_required"),
      255,
      t("admin.series.volumes.validation.title_invalid")
    ),
  });
};

const detailsFormFields = {
  price: "value",
  priceCurrency: { kind: "value", name: "price_currency" },
  title: "value",
} as const;

/**
 * The price a details form posted, read in the tenant's currency. A volume is
 * never free, which the API refuses too: an episode that should cost nothing
 * is made free itself.
 */
const parseVolumePrice = async (
  input: { price: string; priceCurrency: string; tenantId: string },
  locale: Locale
): Promise<
  | { currency: string; ok: true; value: number }
  | RefusedForm
  | { message: string; ok: false }
> => {
  const parsed = await parseTenantPrice(
    input.price,
    input.priceCurrency,
    input.tenantId,
    locale
  );

  if (!parsed.ok) {
    return refusedPrice(parsed, "price", locale);
  }

  if (parsed.value <= 0) {
    const t = await getMessagesFor(locale);

    return refusedField(
      "price",
      t("admin.series.volumes.validation.price_invalid"),
      locale
    );
  }

  return parsed;
};

/**
 * Creates the volume the Volumes tab submitted and opens it, since a new
 * volume holds no episodes and the next thing the editor does is give it some.
 */
export const createVolumeAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, base, details] = await Promise.all([
    getMessagesFor(locale),
    seriesFieldsSchema(locale),
    detailsFieldsSchema(locale),
  ]);

  const fields = {
    ...seriesFormFields,
    ...detailsFormFields,
    seriesPublicId: { kind: "value", name: "series_public_id" },
  } as const;

  const parsed = base
    .extend({
      ...details.shape,
      seriesPublicId: requiredPublicId(
        t("admin.series.volumes.validation.series_missing")
      ),
    })
    .safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["seriesId", "seriesPublicId"],
      locale,
    });
  }

  const { seriesId, seriesPublicId, title } = parsed.data;
  const price = await parseVolumePrice({ ...parsed.data, tenantId }, locale);

  if (!price.ok) {
    return price;
  }

  const result = await withAdminSessionReauth(() =>
    createVolume(
      {
        currency: price.currency,
        price: price.value,
        seriesId,
        tenantId,
        title,
      },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(volumesCacheTag(tenantId, seriesId));

  redirect(
    `${encodePath("series", seriesPublicId, "volumes", result.volume.publicId)}?created=1`
  );
};

export const updateVolumeAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, base, details] = await Promise.all([
    getMessagesFor(locale),
    volumeFieldsSchema(locale),
    detailsFieldsSchema(locale),
  ]);

  const fields = {
    ...volumeFormFields,
    ...detailsFormFields,
  } as const;

  const parsed = base
    .extend(details.shape)
    .safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, {
      hidden: ["id", "seriesId"],
      locale,
    });
  }

  const { id, seriesId, title } = parsed.data;
  const price = await parseVolumePrice({ ...parsed.data, tenantId }, locale);

  if (!price.ok) {
    return price;
  }

  const result = await withAdminSessionReauth(() =>
    updateVolume(
      { currency: price.currency, price: price.value, id, tenantId, title },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(volumesCacheTag(tenantId, seriesId));
  // The purchases name the volume bought, and the promotion codes the volume
  // they apply to.
  updateTag(purchasesCacheTag(tenantId));
  updateTag(promotionCodesCacheTag(tenantId));

  return { message: t("admin.series.volumes.updated"), ok: true };
};

/** Puts the volume on sale when `published` is `"1"`, and takes it off otherwise. */
export const publishVolumeAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    volumeFieldsSchema(locale),
  ]);

  const parsed = base.extend({ published: flagOneFormSchema }).safeParse(
    toFormDataInput(formData, {
      ...volumeFormFields,
      published: "value",
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { id, published, seriesId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    publishVolume({ id, published, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(volumesCacheTag(tenantId, seriesId));

  return {
    message: result.volume.published
      ? t("admin.series.volumes.sale.published")
      : t("admin.series.volumes.sale.unpublished"),
    ok: true,
  };
};

/**
 * Replaces the episodes the volume holds with the list the editor arranged.
 * The list is posted whole, in its order, because `SetVolumeEpisodes` takes it
 * that way; an emptied list is sent as well, and the API refuses it for a
 * volume that has been on sale.
 */
export const setVolumeEpisodesAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    volumeFieldsSchema(locale),
  ]);

  const parsed = base
    .extend({ episodeIds: jsonRecordIdArrayFormSchema })
    .safeParse(
      toFormDataInput(formData, {
        ...volumeFormFields,
        episodeIds: { kind: "value", name: "episode_ids" },
      })
    );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, {
        fallback: t("admin.series.volumes.episodes.save_failed"),
        locale,
      }),
      ok: false,
    };
  }

  const { episodeIds, id, seriesId } = parsed.data;

  if (new Set(episodeIds).size !== episodeIds.length) {
    return {
      message: t("admin.series.volumes.episodes.validation.invalid"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(() =>
    setVolumeEpisodes({ episodeIds, id, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(volumesCacheTag(tenantId, seriesId));

  return { message: t("admin.series.volumes.episodes.saved"), ok: true };
};

/**
 * The links the editor posts, as a JSON array of `{ label, url }`. Anything
 * else is a form the editor did not write, and reads as `null`.
 */
const postedBookstoreLinksSchema = z.preprocess(
  (value) => {
    if (!isFormText(value)) {
      return null;
    }

    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  },
  z.array(z.object({ label: z.string(), url: z.string() }))
);

/**
 * One posted link held to what the API stores, each refusal worded with the
 * row's number so that the form-level message still says which row it is.
 */
const bookstoreLinkSchema = async (number: number, locale: Locale) => {
  const t = await getMessagesFor(locale);

  const labelInvalid = t(
    "admin.series.volumes.bookstore_links.validation.label_invalid",
    { max: MAX_BOOKSTORE_LINK_LABEL_LENGTH, number }
  );

  const urlInvalid = t(
    "admin.series.volumes.bookstore_links.validation.url_invalid",
    { max: MAX_BOOKSTORE_LINK_URL_LENGTH, number }
  );

  // The API counts both lengths in code points, so a character outside the
  // BMP is one character here too rather than the two UTF-16 units zod's own
  // bound would count; the shared schemas are left unbounded for that.
  return z.object({
    label: requiredTrimmedString(labelInvalid, Number.POSITIVE_INFINITY).refine(
      (value) => [...value].length <= MAX_BOOKSTORE_LINK_LABEL_LENGTH,
      labelInvalid
    ),
    // Required here, where the shared schema lets a blank through.
    url: optionalAbsoluteUrlFormSchema(
      ["https"],
      urlInvalid,
      Number.POSITIVE_INFINITY
    ).refine(
      (value) =>
        value !== "" && [...value].length <= MAX_BOOKSTORE_LINK_URL_LENGTH,
      urlInvalid
    ),
  });
};

/**
 * Replaces the volume's bookstore links with the list the editor arranged,
 * posted whole and in its order because `SetVolumeBookstoreLinks` takes it
 * that way; an emptied list leaves the volume with none. Each row is checked
 * here first, so a link the API would refuse is reported on its row without a
 * round trip.
 */
export const setVolumeBookstoreLinksAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, base] = await Promise.all([
    getMessagesFor(locale),
    volumeFieldsSchema(locale),
  ]);

  const parsed = base
    .extend({ bookstoreLinks: postedBookstoreLinksSchema })
    .safeParse(
      toFormDataInput(formData, {
        ...volumeFormFields,
        bookstoreLinks: { kind: "value", name: "bookstore_links" },
      })
    );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, {
        fallback: t("admin.series.volumes.bookstore_links.validation.invalid"),
        locale,
      }),
      ok: false,
    };
  }

  const { id, seriesId } = parsed.data;

  if (parsed.data.bookstoreLinks.length > MAX_VOLUME_BOOKSTORE_LINKS) {
    return {
      message: t("admin.series.volumes.bookstore_links.validation.limit", {
        max: MAX_VOLUME_BOOKSTORE_LINKS,
      }),
      ok: false,
    };
  }

  const fieldErrors: Record<string, string> = {};
  const bookstoreLinks: { label: string; url: string }[] = [];

  const rows = await Promise.all(
    parsed.data.bookstoreLinks.map(async (link, index) => {
      const schema = await bookstoreLinkSchema(index + 1, locale);

      return schema.safeParse(link);
    })
  );

  for (const [index, row] of rows.entries()) {
    if (row.success) {
      bookstoreLinks.push(row.data);
      continue;
    }

    const rowErrors = toFieldErrors(row.error);

    for (const field of ["label", "url"] as const) {
      const message = rowErrors[field];

      if (message) {
        fieldErrors[bookstoreLinkFieldName(index, field)] = message;
      }
    }
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { fieldErrors, message: t("errors.validation"), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    setVolumeBookstoreLinks({ bookstoreLinks, id, tenantId }, locale)
  );

  if (!result.ok) {
    return {
      fieldErrors: result.fieldErrors,
      message: result.message,
      ok: false,
    };
  }

  updateTag(volumesCacheTag(tenantId, seriesId));

  return {
    message: t("admin.series.volumes.bookstore_links.saved"),
    ok: true,
  };
};

export const reorderVolumesAction = async (
  formData: FormData
): Promise<ReorderResult> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    seriesFieldsSchema(locale),
  ]);

  const parsed = schema.safeParse(toFormDataInput(formData, seriesFormFields));

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const order = parseReorderForm(
    formData,
    t("admin.series.volumes.reorder_failed")
  );

  if (!order.ok) {
    return order;
  }

  const { seriesId } = parsed.data;

  const result = await withAdminSessionReauth(() =>
    reorderVolumes({ ...order.value, seriesId, tenantId }, locale)
  );

  if (!result.ok) {
    if (result.conflict) {
      updateTag(volumesCacheTag(tenantId, seriesId));
    }

    return { message: result.message, ok: false };
  }

  updateTag(volumesCacheTag(tenantId, seriesId));

  return { ok: true };
};

/**
 * Replaces the volume's cover with the image the form picked, or removes it
 * when the form's delete toggle was set.
 */
export const updateVolumeCoverAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, base, imageFile] = await Promise.all([
    getMessagesFor(locale),
    volumeFieldsSchema(locale),
    artworkUploadFileSchema(locale),
  ]);

  const parsed = base
    .extend({
      clearCoverImage: flagOneFormSchema,
      coverImage: imageFile.optional(),
      currentCoverImageUpdatedAt: optionalTrimmedString(),
    })
    .safeParse(
      toFormDataInput(formData, {
        ...volumeFormFields,
        clearCoverImage: { kind: "value", name: "clear_eye_catch_image" },
        coverImage: { kind: "file", name: "eye_catch_image" },
        currentCoverImageUpdatedAt: {
          kind: "value",
          name: "current_eye_catch_image_updated_at",
        },
      })
    );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const {
    clearCoverImage,
    coverImage,
    currentCoverImageUpdatedAt,
    id,
    seriesId,
  } = parsed.data;

  if (clearCoverImage) {
    const result = await withAdminSessionReauth(() =>
      deleteVolumeCoverImage({ id, tenantId }, locale)
    );

    if (!result.ok) {
      return { message: result.message, ok: false };
    }

    updateTag(volumesCacheTag(tenantId, seriesId));

    return { message: t("admin.series.volumes.cover.deleted"), ok: true };
  }

  if (!coverImage) {
    return {
      message: t("admin.series.volumes.cover.validation.choice_required"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(async () => {
    const image = await readImageUpload(coverImage);

    return uploadVolumeCoverImage(
      {
        imageContentType: image.contentType,
        imageData: image.data,
        id,
        tenantId,
      },
      locale
    );
  });

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(volumesCacheTag(tenantId, seriesId));

  const unconfirmed = await unconfirmedImageMessage(
    {
      updatedAt: result.volume.coverImageUpdatedAt,
      variants: result.volume.coverImageVariants,
    },
    currentCoverImageUpdatedAt,
    locale
  );

  if (unconfirmed) {
    return { message: unconfirmed, ok: false };
  }

  return { message: t("admin.series.volumes.cover.updated"), ok: true };
};
