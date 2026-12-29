/**
 * The formats publira server reads only through the image processing service,
 * by file extension. An install without it refuses them, naming the field of
 * the content type.
 */
const SERVICE_CONTENT_TYPES: ReadonlyMap<string, string> = new Map([
  ["avif", "image/avif"],
  ["heic", "image/heic"],
  ["heif", "image/heic"],
  ["jxl", "image/jxl"],
]);

/**
 * What an `accept` offers of those formats. The extensions stand beside the
 * types because a file picker matches a type only when the system maps the
 * extension to it, which few do for JPEG XL.
 */
const SERVICE_ACCEPT = [
  "image/heic",
  "image/heif",
  "image/avif",
  "image/jxl",
  ...[...SERVICE_CONTENT_TYPES.keys()].map((extension) => `.${extension}`),
].join(",");

/** The formats an eye-catch, a volume cover, or a campaign banner may be in. */
export const ARTWORK_CONTENT_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heif",
  ...SERVICE_CONTENT_TYPES.values(),
]);

export const ARTWORK_IMAGE_ACCEPT = `image/jpeg,image/png,image/webp,${SERVICE_ACCEPT}`;

/**
 * The image formats a page may be in: what publira server decodes, and refuses
 * any other image for.
 */
export const EPISODE_PAGE_IMAGE_ACCEPT = `image/jpeg,image/png,image/gif,image/webp,${SERVICE_ACCEPT}`;

/** The content type of a page a series import names, by its file extension. */
export const PAGE_CONTENT_TYPES: ReadonlyMap<string, string> = new Map([
  ["gif", "image/gif"],
  ["jpeg", "image/jpeg"],
  ["jpg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
  ...SERVICE_CONTENT_TYPES,
]);

export const fileExtension = (name: string): string =>
  name.slice(name.lastIndexOf(".") + 1).toLowerCase();

/**
 * The content type of a picked file. A browser that has no type for a HEIC, an
 * AVIF, or a JPEG XL posts it as `application/octet-stream`, which the server
 * would refuse, so its extension names the format then.
 */
export const imageContentType = (file: File): string =>
  file.type.startsWith("image/")
    ? file.type
    : (SERVICE_CONTENT_TYPES.get(fileExtension(file.name)) ??
      (file.type || "application/octet-stream"));
