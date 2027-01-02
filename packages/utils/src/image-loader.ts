/**
 * `next/image` loader for the server's image routes (`/images/...`).
 *
 * The image routes read `w` / `h` / `q` off the query string and, where the
 * install runs the image processing service, pick WebP or AVIF from the
 * request's `Accept`.
 * Handing it the width `next/image` already computed is what keeps the browser
 * from downloading a full-size original, and what keeps `/_next/image` — which
 * would re-encode the converted bytes a second time — out of the path.
 *
 * The routes are reached on the page's own host (`/images/...`), or on a
 * tenant's image host, for which the public API answers absolute URLs
 * (`https://images.example.com/images/...`). Both are resized alike.
 */

export interface ImageServerLoaderParams {
  src: string;
  width: number;
  quality?: number;
}

const IMAGE_SERVER_PATH_PREFIX = "/images/";

/**
 * What every resize of the image routes is: `next/image` asks for every width in
 * `deviceSizes`, up to 3840px, and an original smaller than that is answered at
 * its own size.
 */
const RESIZE_FIT = "scale-down";

/**
 * `src` as a URL on the image routes, or `undefined` for anything else.
 *
 * A host-relative `src` is parsed against a placeholder origin, which never
 * reaches the result: {@link imageServerLoader} hands such a `src` back as a
 * path, on whatever host the page is.
 */
const parseImageServerUrl = (
  src: string,
  hostRelative: boolean
): URL | undefined => {
  let url: URL;

  try {
    url = hostRelative ? new URL(src, "http://localhost") : new URL(src);
  } catch {
    return undefined;
  }

  return url.pathname.startsWith(IMAGE_SERVER_PATH_PREFIX) ? url : undefined;
};

/**
 * `src` with its query changed by `setParams`. Object URLs for a
 * not-yet-uploaded file, and anything served by something other than the image
 * routes, have no transform to ask for and come back untouched.
 */
const withImageServerParams = (
  src: string,
  setParams: (params: URLSearchParams) => void
): string => {
  const hostRelative = src.startsWith("/") && !src.startsWith("//");
  const url = parseImageServerUrl(src, hostRelative);

  if (!url) {
    return src;
  }

  setParams(url.searchParams);

  return hostRelative ? `${url.pathname}${url.search}` : url.href;
};

export const imageServerLoader = ({
  quality,
  src,
  width,
}: ImageServerLoaderParams): string =>
  withImageServerParams(src, (params) => {
    params.set("w", String(width));
    params.set("fit", RESIZE_FIT);

    // The quality is tuned per format (WebP 90, AVIF 60), and `next/image` hands
    // the loader `undefined` when there is no `quality` prop, so leaving `q` out
    // is what lets those defaults apply. A call site that does ask for a quality
    // has to list that value in the app's `images.qualities` as well: the default
    // is `[75]`, and a value outside it warns in development (the value still
    // reaches the loader, this being a custom one).
    if (quality !== undefined) {
      params.set("q", String(quality));
    }
  });

/**
 * `src` as a client whose screen shows HDR asks the image routes for it. An
 * image without an HDR rendition is answered in SDR for the same URL, so a
 * caller needs to know nothing about the image.
 */
export const hdrImageUrl = (src: string): string =>
  withImageServerParams(src, (params) => {
    params.set("hdr", "1");
  });

/**
 * `src`, an episode page, as a client that decrypts `aes-256-ctr-v1` asks the
 * image routes for it. A server that does not know the parameter answers with the
 * algorithm it has, so the response says which one it is.
 */
export const aesImageUrl = (src: string): string =>
  withImageServerParams(src, (params) => {
    params.set("aes", "1");
  });
