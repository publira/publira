import type {
  SeriesEyeCatchVariant,
  TenantImageVariant,
  UserIconVariant,
} from "@publira/api-client/admin/types";

/** One stored rendition of an icon. */
export interface IconVariantItem {
  contentType: string;
  fileSizeBytes: bigint;
  height: number;
  label: string;
  url: string;
  width: number;
}

/** One stored rendition of an uploaded image. */
export interface ImageVariantItem extends IconVariantItem {
  /** What the image is for: an aspect such as `portrait`, or `logo`. */
  variantType: string;
}

/** The generated `UserIconVariant` fields {@link toIconVariants} reads. */
type RawIconVariant = Pick<
  UserIconVariant,
  "contentType" | "fileSizeBytes" | "height" | "label" | "url" | "width"
>;

/**
 * The generated `SeriesEyeCatchVariant` and `TenantImageVariant` fields
 * {@link toImageVariants} reads. Both are named, so a rename in either message
 * fails here instead of leaving a field empty and every variant dropped.
 */
export type RawImageVariant = Pick<
  SeriesEyeCatchVariant | TenantImageVariant,
  | "contentType"
  | "fileSizeBytes"
  | "height"
  | "label"
  | "url"
  | "variantType"
  | "width"
>;

/** What a variant needs, besides the URL every variant needs, to be kept. */
interface VariantRequirements {
  label: boolean;
  size: boolean;
}

const toIconVariant = (variant: RawIconVariant): IconVariantItem => ({
  contentType: variant.contentType ?? "",
  fileSizeBytes: variant.fileSizeBytes ?? 0n,
  height: variant.height ?? 0,
  label: variant.label ?? "",
  url: variant.url ?? "",
  width: variant.width ?? 0,
});

const isUsable = (
  variant: IconVariantItem,
  required: VariantRequirements
): boolean =>
  variant.url.length > 0 &&
  (!required.label || variant.label.length > 0) &&
  (!required.size || (variant.width > 0 && variant.height > 0));

/**
 * The variants a screen can use: those with a label and a URL.
 *
 * `requireSize` also drops a variant without a width and a height, for a screen
 * that lays the image out at its stored size and would render it at 0x0.
 */
export const toImageVariants = (
  variants: readonly RawImageVariant[] | undefined,
  { requireSize = false }: { requireSize?: boolean } = {}
): ImageVariantItem[] =>
  (variants ?? []).flatMap((variant) => {
    const mapped = {
      ...toIconVariant(variant),
      variantType: variant.variantType ?? "",
    };

    return isUsable(mapped, { label: true, size: requireSize }) ? [mapped] : [];
  });

/** The icon variants a screen can draw: those with a URL, labelled or not. */
export const toIconVariants = (
  variants: readonly RawIconVariant[] | undefined
): IconVariantItem[] =>
  (variants ?? []).flatMap((variant) => {
    const mapped = toIconVariant(variant);

    return isUsable(mapped, { label: false, size: false }) ? [mapped] : [];
  });
