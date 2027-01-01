import type { Locale } from "@publira/i18n";

import type { ImageVariantItem } from "./image-variant";
import { getMessagesFor } from "./messages";

/**
 * What an eye-catch save does: give the eye-catch this image, cut into every
 * ratio from its centre, or take the eye-catch away when `null`.
 */
export type EyeCatchImageChange = {
  contentType?: string;
  data: Uint8Array;
} | null;

/** The image a record holds once a save that carried a new one has returned. */
interface SavedImage {
  updatedAt: string;
  variants: readonly ImageVariantItem[];
}

/**
 * Why a save that carried a new image cannot be reported as saved, or
 * `undefined` when it can. The API cuts the upload into its ratios, so an
 * answer without variants, or with the timestamp the record held before the
 * save (empty when it held no image), stored something other than what the
 * operator picked.
 */
export const unconfirmedImageMessage = async (
  saved: SavedImage,
  previousUpdatedAt: string,
  locale: Locale
): Promise<string | undefined> => {
  const t = await getMessagesFor(locale);

  if (saved.variants.length === 0) {
    return t("admin.eye_catch.variants_missing");
  }

  if (previousUpdatedAt !== "" && saved.updatedAt === previousUpdatedAt) {
    return t("admin.eye_catch.upload_not_reflected");
  }

  return undefined;
};
