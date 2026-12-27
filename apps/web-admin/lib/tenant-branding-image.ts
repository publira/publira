import { toImageVariants } from "./image-variant";
import type { ImageVariantItem, RawImageVariant } from "./image-variant";

/** The images of the theme, in the order the branding screen lists them. */
export const TENANT_BRANDING_IMAGE_KINDS = [
  "logo",
  "icon",
  "sign_in_image",
] as const;

export type TenantBrandingImageKind =
  (typeof TENANT_BRANDING_IMAGE_KINDS)[number];

/**
 * The theme's icon, logo, and sign-in image arrive the way the eye-catch images
 * do — the image's `updated_at` plus its variants — rather than as a URL
 * string. A tenant that has not uploaded one has no variants, so an empty list
 * is how a screen tells "unset" from "set".
 */
export interface TenantBrandingImage {
  updatedAt: string;
  variants: ImageVariantItem[];
}

/** Each image of the theme, `null` for one the tenant has not uploaded. */
export type TenantBrandingImages = Record<
  TenantBrandingImageKind,
  TenantBrandingImage | null
>;

/** `null` when the tenant has not uploaded this image. */
export const toTenantBrandingImage = (
  updatedAt: string | undefined,
  variants: readonly RawImageVariant[] | undefined
): TenantBrandingImage | null => {
  // The preview lays out at the stored master's own width and height. Dropping
  // a variant that arrives without them leaves the card in its "unset" state
  // instead of showing an invisible image.
  const mapped = toImageVariants(variants, { requireSize: true });

  if (mapped.length === 0) {
    return null;
  }

  return { updatedAt: updatedAt?.trim() ?? "", variants: mapped };
};

/**
 * The variant a preview should render. `variantType` names what the image is
 * for, not a size — the image server resizes the stored master on request — so
 * a branding image has one variant and this returns it.
 */
export const tenantBrandingVariant = (
  image: TenantBrandingImage | null
): ImageVariantItem | null => image?.variants[0] ?? null;
