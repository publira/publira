import type { ViewerPage } from "@publira/comic-viewer";

import { pageSrcset } from "./page-renditions";

/**
 * The fields of an episode body image the viewer reads, as both the public and
 * the admin API answer them.
 */
export interface ViewerPageImage {
  contentType: string;
  height: number;
  id: string;
  imageUrl: string;
  width: number;
}

/**
 * A stored dimension of `0` means the record predates the size columns, not
 * that the page is zero pixels wide. The viewer sizes a page from the
 * image it loads when the page carries no dimensions, so drop them instead of
 * handing it a page with no area.
 */
const positiveOrUndefined = (value: number): number | undefined =>
  value > 0 ? value : undefined;

/**
 * One episode body image as a page of the viewer, which offers image-server's
 * renditions of it as `srcset`, so that it is fetched at the one nearest the
 * size it is drawn at. `src` stays the stored image, which the viewer falls back
 * to and keys the page's load by.
 *
 * No `placeholder`: image-server resizes a page only while converting it, and
 * it decides to convert from the request's `Accept`. A browser
 * loads a placeholder without that header, so a narrow `w` on a placeholder URL
 * is ignored and the stand-in downloads the full-size original a second time. A
 * page with nothing on screen yet shows the viewer's own loading state instead.
 */
export const toViewerPage = (
  image: ViewerPageImage,
  title: string
): ViewerPage => {
  const width = positiveOrUndefined(image.width);

  return {
    height: positiveOrUndefined(image.height),
    id: image.id,
    mimeType: image.contentType || undefined,
    src: image.imageUrl,
    srcset: pageSrcset(image.imageUrl, width),
    title,
    width,
  };
};

/**
 * Map episode body images onto the viewer's page list. `images` is already in
 * display order, and that order is the reading order the viewer paginates.
 */
export const toViewerPages = (
  episodeTitle: string,
  images: readonly ViewerPageImage[],
  /** Titles one page, e.g. `{$title}, page {$page}`, from the caller's catalog. */
  formatPageTitle: (values: { page: number; title: string }) => string
): ViewerPage[] =>
  images.map((image, index) =>
    toViewerPage(
      image,
      formatPageTitle({ page: index + 1, title: episodeTitle })
    )
  );
