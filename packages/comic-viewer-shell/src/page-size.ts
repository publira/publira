import type { ViewerPage } from "@publira/comic-viewer";
import type { CSSProperties } from "react";

import type { PageImage } from "./page-image";
import type { ImageSize } from "./page-puzzle";

const sizeOfImage = (image: PageImage | undefined): ImageSize | undefined =>
  image?.kind === "atlas" ? image.puzzle : image?.pixels;

/** The size `page` is stored at or, where that is not known, that of its image. */
export const sizeOfPage = (
  page: ViewerPage,
  image: PageImage | undefined
): ImageSize | undefined =>
  page.width && page.height
    ? { height: page.height, width: page.width }
    : sizeOfImage(image);

export const pageProportions = ({ height, width }: ImageSize): CSSProperties =>
  // SAFETY: React writes a `--` custom property onto the element's style as it
  // is; `CSSProperties` only has no key for one.
  ({
    "--page-aspect": width / height,
    "--page-width": width,
  }) as CSSProperties;
