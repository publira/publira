"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { encodePath } from "@publira/utils";
import { toFormErrorMessage } from "@publira/utils/field-errors";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { eyeCatchAspectImageInvalidMessage } from "#components/eye-catch/aspects";
import type { EyeCatchAspectActionState } from "#components/eye-catch/types";
import { getActionLocale } from "#lib/action-messages";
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
import type { CampaignBannerItem } from "#lib/campaign-banner";
import {
  CAMPAIGN_BANNER_ALT_TEXT_MAX_LENGTH,
  CAMPAIGN_BANNER_LINK_MAX_LENGTH,
  toCampaignBannerWindow,
} from "#lib/campaign-banner-schedule";
import { CROP_RECT_FIELD } from "#lib/crop-rect";
import { assertSameOrigin } from "#lib/csrf";
import {
  checkboxOnFormSchema,
  jsonRecordIdArrayFormSchema,
  optionalCropRectFormSchema,
  optionalTrimmedString,
  requiredRecordId,
  requiredSiteLinkFormSchema,
  requiredTrimmedString,
} from "#lib/form-schemas";
import { imageUploadFileSchema } from "#lib/image-upload";
import { getMessagesFor } from "#lib/messages";
import type { AdminMessageAccessor } from "#lib/messages";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import type { CampaignBannerReorderResult } from "../campaign-banner-types";

const tenantIdSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return requiredTrimmedString(
    t("admin.campaign_banners.validation.tenant_missing")
  );
};

const idSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return requiredRecordId(t("admin.campaign_banners.validation.id_missing"));
};

/** The fields a create and an update both post, held to the API's rules. */
const bannerFieldsSchema = async (locale: Locale) => {
  const [t, imageFile] = await Promise.all([
    getMessagesFor(locale),
    imageUploadFileSchema(locale),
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
    tenantId: await tenantIdSchema(locale),
  });
};

const bannerFormFields = {
  altText: { kind: "value", name: "alt_text" },
  endsAt: { kind: "value", name: "ends_at" },
  image: { kind: "file", name: "eye_catch_image" },
  linkUrl: { kind: "value", name: "link_url" },
  published: "value",
  startsAt: { kind: "value", name: "starts_at" },
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

const rowFormFields = {
  id: { kind: "value", name: "campaign_banner_id" },
  tenantId: { kind: "value", name: "tenant_id" },
} as const;

/**
 * Whether a save that carried a new image came back holding it. The API cuts
 * the upload into the landscape ratio, so an answer without variants, or with
 * the timestamp the banner held before the save, stored something other than
 * what the operator picked — the same check the series, label, and genre cover
 * image forms make before they say the image was saved.
 */
const unconfirmedImageMessage = (
  t: AdminMessageAccessor,
  banner: CampaignBannerItem,
  previousImageUpdatedAt: string
): string | undefined => {
  if (banner.imageVariants.length === 0) {
    return t("admin.campaign_banners.image_variants_missing");
  }

  if (
    previousImageUpdatedAt.length > 0 &&
    banner.imageUpdatedAt === previousImageUpdatedAt
  ) {
    return t("admin.campaign_banners.image_upload_not_reflected");
  }

  return undefined;
};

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
  const locale = await getActionLocale(formData);

  const [t, schema] = await Promise.all([
    getMessagesFor(locale),
    bannerFieldsSchema(locale),
  ]);

  const parsed = schema.safeParse(toFormDataInput(formData, bannerFormFields));

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { altText, image, linkUrl, published, tenantId } = parsed.data;

  if (!image) {
    return {
      message: t("admin.campaign_banners.validation.image_required"),
      ok: false,
    };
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
    return { message: window.message, ok: false };
  }

  const result = await withAdminSessionReauth(async () =>
    createCampaignBanner(
      {
        altText,
        linkUrl,
        published,
        tenantId,
        endsAt: window.endsAt,
        imageContentType: image.type,
        imageData: new Uint8Array(await image.arrayBuffer()),
        startsAt: window.startsAt,
      },
      locale
    )
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(campaignBannersCacheTag(tenantId));

  // The banner exists either way, so staying on this form would only invite a
  // second one. A create whose image cannot be confirmed opens the banner's
  // cover image tab instead, which shows it has none and takes another upload.
  if (unconfirmedImageMessage(t, result.banner, "")) {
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
  const locale = await getActionLocale(formData);

  const [t, baseSchema, id] = await Promise.all([
    getMessagesFor(locale),
    bannerFieldsSchema(locale),
    idSchema(locale),
  ]);

  const parsed = baseSchema.extend({ id }).safeParse(
    toFormDataInput(formData, {
      ...bannerFormFields,
      id: rowFormFields.id,
    })
  );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { altText, linkUrl, published, tenantId } = parsed.data;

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
    return { message: window.message, ok: false };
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
  const locale = await getActionLocale(formData);

  const [t, id, tenantId, imageFile] = await Promise.all([
    getMessagesFor(locale),
    idSchema(locale),
    tenantIdSchema(locale),
    imageUploadFileSchema(locale),
  ]);

  const parsed = z
    .object({ id, tenantId, image: imageFile.optional() })
    .safeParse(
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
      { id: parsed.data.id, tenantId: parsed.data.tenantId },
      locale
    );

    if (!current.ok) {
      return current;
    }

    const { altText, endsAt, imageUpdatedAt, linkUrl, published, startsAt } =
      current.banner;

    const saved = await updateCampaignBanner(
      {
        altText,
        endsAt,
        linkUrl,
        published,
        startsAt,
        id: parsed.data.id,
        imageContentType: image.type,
        imageData: new Uint8Array(await image.arrayBuffer()),
        tenantId: parsed.data.tenantId,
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

  updateTag(campaignBannersCacheTag(parsed.data.tenantId));

  const unconfirmed = unconfirmedImageMessage(
    t,
    result.banner,
    result.previousImageUpdatedAt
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
  const locale = await getActionLocale(formData);

  const [t, id, tenantId] = await Promise.all([
    getMessagesFor(locale),
    idSchema(locale),
    tenantIdSchema(locale),
  ]);

  const parsed = z
    .object({ id, tenantId })
    .safeParse(toFormDataInput(formData, rowFormFields));

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    deleteCampaignBanner(parsed.data, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(campaignBannersCacheTag(parsed.data.tenantId));

  return { message: t("admin.campaign_banners.deleted"), ok: true };
};

export const reorderCampaignBannersAction = async (
  formData: FormData
): Promise<CampaignBannerReorderResult> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, tenantId] = await Promise.all([
    getMessagesFor(locale),
    tenantIdSchema(locale),
  ]);

  const parsed = z
    .object({
      expectedIds: jsonRecordIdArrayFormSchema,
      ids: jsonRecordIdArrayFormSchema,
      tenantId,
    })
    .safeParse(
      toFormDataInput(formData, {
        expectedIds: { kind: "value", name: "expected_campaign_banner_ids" },
        ids: { kind: "value", name: "campaign_banner_ids" },
        tenantId: { kind: "value", name: "tenant_id" },
      })
    );

  if (!parsed.success) {
    return {
      message: toFormErrorMessage(parsed.error, {
        fallback: t("admin.campaign_banners.reorder_failed"),
        locale,
      }),
      ok: false,
    };
  }

  const { expectedIds, ids } = parsed.data;

  if (ids.length === 0 || ids.length !== expectedIds.length) {
    return { message: t("admin.campaign_banners.reorder_failed"), ok: false };
  }

  const result = await withAdminSessionReauth(() =>
    reorderCampaignBanners(parsed.data, locale)
  );

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(campaignBannersCacheTag(parsed.data.tenantId));

  return { ok: true };
};

export const uploadCampaignBannerAspectImageAction = async (
  _prevState: EyeCatchAspectActionState,
  formData: FormData
): Promise<EyeCatchAspectActionState> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const [t, id, tenantId, imageFile] = await Promise.all([
    getMessagesFor(locale),
    idSchema(locale),
    tenantIdSchema(locale),
    imageUploadFileSchema(locale),
  ]);

  const parsed = z
    .object({
      id,
      tenantId,
      aspectImage: imageFile.optional(),
      crop: optionalCropRectFormSchema(t("admin.image_crop.invalid")),
      variantType: requiredTrimmedString(
        t("admin.eye_catch.aspect.variant_type_missing")
      ),
    })
    .safeParse(
      toFormDataInput(formData, {
        ...rowFormFields,
        aspectImage: { kind: "file", name: "aspect_image" },
        crop: { kind: "value", name: CROP_RECT_FIELD },
        variantType: { kind: "value", name: "variant_type" },
      })
    );

  if (!parsed.success) {
    return { message: toFormErrorMessage(parsed.error, { locale }), ok: false };
  }

  const { aspectImage, crop, variantType } = parsed.data;

  if (!aspectImage) {
    return { message: t("admin.eye_catch.aspect.image_required"), ok: false };
  }

  const result = await withAdminSessionReauth(async () =>
    uploadCampaignBannerAspectImage(
      {
        crop,
        variantType,
        id: parsed.data.id,
        imageContentType: aspectImage.type,
        imageData: new Uint8Array(await aspectImage.arrayBuffer()),
        tenantId: parsed.data.tenantId,
      },
      locale
    )
  );

  if (!result.ok) {
    return {
      message:
        "imageRejected" in result
          ? eyeCatchAspectImageInvalidMessage(t, variantType)
          : result.message,
      ok: false,
    };
  }

  updateTag(campaignBannersCacheTag(parsed.data.tenantId));

  return { message: t("admin.eye_catch.aspect.uploaded"), ok: true };
};
