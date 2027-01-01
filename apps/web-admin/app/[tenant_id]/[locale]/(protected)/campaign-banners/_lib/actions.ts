"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { EyeCatchAspectActionState } from "#components/eye-catch/types";
import { uploadAspectImage } from "#components/eye-catch/upload-aspect-image";
import { getActionContext } from "#lib/action-messages";
import { withAdminSessionReauth } from "#lib/auth-session";
import {
  campaignBannersCacheTag,
  createCampaignBanner,
  deleteCampaignBanner,
  readCampaignBannerForWrite,
  reorderCampaignBanners,
  updateCampaignBanner,
  uploadCampaignBannerAspectImage,
} from "#lib/campaign-banner";
import {
  CAMPAIGN_BANNER_ALT_TEXT_MAX_LENGTH,
  CAMPAIGN_BANNER_LINK_MAX_LENGTH,
  toCampaignBannerWindow,
} from "#lib/campaign-banner-schedule";
import { assertSameOrigin } from "#lib/csrf";
import { unconfirmedImageMessage } from "#lib/eye-catch-image";
import {
  checkboxOnFormSchema,
  optionalTrimmedString,
  requiredRecordId,
  requiredSiteLinkFormSchema,
} from "#lib/form-schemas";
import { artworkUploadFileSchema, readImageUpload } from "#lib/image-upload";
import { getMessagesFor } from "#lib/messages";
import { refusedField, refusedForm } from "#lib/refused-form";
import { parseReorderForm } from "#lib/reorder-form";
import type { ReorderResult } from "#lib/reorder-form";
import { readTenantTimeZone } from "#lib/tenant-timezone";

const idSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return requiredRecordId(t("admin.campaign_banners.validation.id_missing"));
};

/** The fields a create and an update both post, held to the API's rules. */
const bannerFieldsSchema = async (locale: Locale) => {
  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    artworkUploadFileSchema(locale),
  ]);

  return z.object({
    altText: optionalTrimmedString(
      CAMPAIGN_BANNER_ALT_TEXT_MAX_LENGTH,
      t("admin.campaign_banners.validation.alt_text_too_long")
    ),
    endsAt: optionalTrimmedString(),
    image: imageFile.optional(),
    linkUrl: requiredSiteLinkFormSchema(
      t("admin.campaign_banners.validation.link_required"),
      CAMPAIGN_BANNER_LINK_MAX_LENGTH,
      t("admin.campaign_banners.validation.link_invalid")
    ),
    published: checkboxOnFormSchema,
    startsAt: optionalTrimmedString(),
  });
};

const bannerFormFields = {
  altText: { kind: "value", name: "alt_text" },
  endsAt: { kind: "value", name: "ends_at" },
  image: { kind: "file", name: "eye_catch_image" },
  linkUrl: { kind: "value", name: "link_url" },
  published: "value",
  startsAt: { kind: "value", name: "starts_at" },
} as const;

const rowFormFields = {
  id: { kind: "value", name: "campaign_banner_id" },
} as const;

/**
 * Creates the banner the new screen submitted and opens it. The form posts an
 * image and a link, both of which the API requires: a banner with neither is
 * a band that shows nothing, so it is refused here before it is sent.
 */
export const createCampaignBannerAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    bannerFieldsSchema(locale),
  ]);

  const parsed = schema.safeParse(toFormDataInput(formData, bannerFormFields));

  if (!parsed.success) {
    return refusedForm(parsed.error, bannerFormFields, { locale });
  }

  const { altText, image, linkUrl, published } = parsed.data;

  if (!image) {
    return refusedField(
      "eye_catch_image",
      t("admin.campaign_banners.validation.image_required"),
      locale
    );
  }

  const timeZone = await readTenantTimeZone(tenantId);

  if (!timeZone) {
    return { message: t("admin.common.time_zone_unavailable.save"), ok: false };
  }

  const window = await toCampaignBannerWindow(
    parsed.data,
    { requireFutureEnd: true, timeZone },
    locale
  );

  if (!window.ok) {
    return window;
  }

  const result = await withAdminSessionReauth(async () => {
    const { contentType, data } = await readImageUpload(image);

    return createCampaignBanner(
      {
        altText,
        linkUrl,
        published,
        tenantId,
        endsAt: window.endsAt,
        imageContentType: contentType,
        imageData: data,
        startsAt: window.startsAt,
      },
      locale
    );
  });

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(campaignBannersCacheTag(tenantId));

  // The banner exists either way, so staying on this form would only invite a
  // second one. A create whose image cannot be confirmed opens the banner's
  // cover image tab instead, which shows it has none and takes another upload.
  const unconfirmed = await unconfirmedImageMessage(
    {
      updatedAt: result.banner.imageUpdatedAt,
      variants: result.banner.imageVariants,
    },
    "",
    locale
  );

  if (unconfirmed) {
    redirect(
      `${encodePath("campaign-banners", result.banner.publicId)}?tab=eye-catch`
    );
  }

  redirect(
    `${encodePath("campaign-banners", result.banner.publicId)}?created=1`
  );
};

/**
 * Saves the details the edit screen submitted: the link, the alternative text,
 * the window, and the published flag, which `UpdateCampaignBanner` replaces
 * together. No image is sent, so the banner keeps the one it has; the cover
 * image tab replaces it through {@link updateCampaignBannerImageAction}.
 */
export const updateCampaignBannerAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, baseSchema, id] = await Promise.all([
    getMessagesFor(locale),
    bannerFieldsSchema(locale),
    idSchema(locale),
  ]);

  const fields = {
    ...bannerFormFields,
    id: rowFormFields.id,
  } as const;

  const parsed = baseSchema
    .extend({ id })
    .safeParse(toFormDataInput(formData, fields));

  if (!parsed.success) {
    return refusedForm(parsed.error, fields, { hidden: ["id"], locale });
  }

  const { altText, linkUrl, published } = parsed.data;

  const timeZone = await readTenantTimeZone(tenantId);

  if (!timeZone) {
    return { message: t("admin.common.time_zone_unavailable.save"), ok: false };
  }

  const window = await toCampaignBannerWindow(
    parsed.data,
    { requireFutureEnd: false, timeZone },
    locale
  );

  if (!window.ok) {
    return window;
  }

  const result = await withAdminSessionReauth(() =>
    updateCampaignBanner(
      {
        altText,
        linkUrl,
        published,
        tenantId,
        endsAt: window.endsAt,
        id: parsed.data.id,
        startsAt: window.startsAt,
      },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(campaignBannersCacheTag(tenantId));

  return { message: t("admin.campaign_banners.updated"), ok: true };
};

/**
 * Replaces the banner's whole image and nothing else. `UpdateCampaignBanner`
 * replaces the link, the alternative text, the window, and the published flag
 * along with it, so they are sent as the API holds them when the image is
 * saved, read here rather than posted by the form: the cover image tab is
 * rendered from a cached read, and what it showed would undo a change saved
 * since — a banner just unpublished would go live again.
 */
export const updateCampaignBannerImageAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, id, imageFile] = await Promise.all([
    getMessagesFor(locale),
    idSchema(locale),
    artworkUploadFileSchema(locale),
  ]);

  const parsed = z.object({ id, image: imageFile.optional() }).safeParse(
    toFormDataInput(formData, {
      ...rowFormFields,
      image: bannerFormFields.image,
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { image } = parsed.data;

  if (!image) {
    return {
      message: t("admin.campaign_banners.validation.image_required"),
      ok: false,
    };
  }

  const result = await withAdminSessionReauth(async () => {
    const current = await readCampaignBannerForWrite(
      { id: parsed.data.id, tenantId },
      locale
    );

    if (!current.ok) {
      return current;
    }

    const { altText, endsAt, imageUpdatedAt, linkUrl, published, startsAt } =
      current.banner;

    const { contentType, data } = await readImageUpload(image);

    const saved = await updateCampaignBanner(
      {
        altText,
        endsAt,
        linkUrl,
        published,
        startsAt,
        tenantId,
        id: parsed.data.id,
        imageContentType: contentType,
        imageData: data,
      },
      locale
    );

    return saved.ok
      ? { ...saved, previousImageUpdatedAt: imageUpdatedAt }
      : saved;
  });

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(campaignBannersCacheTag(tenantId));

  const unconfirmed = await unconfirmedImageMessage(
    {
      updatedAt: result.banner.imageUpdatedAt,
      variants: result.banner.imageVariants,
    },
    result.previousImageUpdatedAt,
    locale
  );

  if (unconfirmed) {
    return { message: unconfirmed, ok: false };
  }

  return { message: t("admin.campaign_banners.image_updated"), ok: true };
};

export const deleteCampaignBannerAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);

  const [t, id] = await Promise.all([getMessagesFor(locale), idSchema(locale)]);

  const parsed = z
    .object({ id })
    .safeParse(toFormDataInput(formData, rowFormFields));

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    deleteCampaignBanner({ ...parsed.data, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(campaignBannersCacheTag(tenantId));

  return { message: t("admin.campaign_banners.deleted"), ok: true };
};

export const reorderCampaignBannersAction = async (
  formData: FormData
): Promise<ReorderResult> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  const parsed = parseReorderForm(
    formData,
    t("admin.campaign_banners.reorder_failed")
  );

  if (!parsed.ok) {
    return parsed;
  }

  const result = await withAdminSessionReauth(() =>
    reorderCampaignBanners({ ...parsed.value, tenantId }, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(campaignBannersCacheTag(tenantId));

  return { ok: true };
};

export const uploadCampaignBannerAspectImageAction = async (
  _prevState: EyeCatchAspectActionState,
  formData: FormData
): Promise<EyeCatchAspectActionState> => {
  await assertSameOrigin();
  const { locale, tenantId } = await getActionContext(formData);
  const t = await getMessagesFor(locale);

  return uploadAspectImage(formData, {
    locale,
    tenantId,
    idField: "campaign_banner_id",
    idMissingMessage: t("admin.campaign_banners.validation.id_missing"),
    upload: async (input) => {
      const result = await uploadCampaignBannerAspectImage(input, locale);

      if (result.ok) {
        updateTag(campaignBannersCacheTag(input.tenantId));
      }

      return result;
    },
  });
};
