import { atlasSize } from "./page-puzzle";
import type { PagePuzzle } from "./page-puzzle";
import type { FetchedPage } from "./viewer-fetch";

/**
 * A page ready to be drawn. One that was delivered whole is held as pixels, for
 * a canvas, and has no URL a reader could save it from. One that was delivered
 * as an atlas is held as the atlas alone: the page is composed on screen, and
 * exists in no canvas, blob, or URL.
 */
export type PageImage =
  | {
      /** Kept so that the browser keeps the atlas decoded while no tile is mounted. */
      element: HTMLImageElement;
      kind: "atlas";
      puzzle: PagePuzzle;
      url: string;
    }
  | { kind: "whole"; pixels: HTMLImageElement | ImageBitmap };

const decodeElement = async (url: string): Promise<HTMLImageElement> => {
  const element = new Image();
  element.src = url;
  await element.decode();

  return element;
};

const decodeWhole = async (
  blob: Blob
): Promise<HTMLImageElement | ImageBitmap> => {
  try {
    return await createImageBitmap(blob);
  } catch {
    // Some browsers show formats that `createImageBitmap` does not decode.
    const url = URL.createObjectURL(blob);

    try {
      return await decodeElement(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
};

const decodeAtlas = async (
  blob: Blob,
  puzzle: PagePuzzle
): Promise<PageImage> => {
  // oxlint-disable-next-line react-doctor/no-create-object-url-without-revoke -- releasePageImage revokes it, once no tile is drawn from it any more.
  const url = URL.createObjectURL(blob);

  try {
    const element = await decodeElement(url);
    const { height, width } = atlasSize(puzzle);

    if (element.naturalWidth !== width || element.naturalHeight !== height) {
      throw new Error("the image puzzle is not one of the image it came with");
    }

    return { kind: "atlas", element, puzzle, url };
  } catch (error) {
    URL.revokeObjectURL(url);

    throw error;
  }
};

export const decodePageImage = async ({
  body,
  contentType,
  puzzle,
}: FetchedPage): Promise<PageImage> => {
  const blob = new Blob([body], { type: contentType });

  return puzzle === undefined
    ? { kind: "whole", pixels: await decodeWhole(blob) }
    : await decodeAtlas(blob, puzzle);
};

/** Releases what the browser holds of an image that nothing draws any more. */
export const releasePageImage = (image: PageImage): void => {
  if (image.kind === "atlas") {
    URL.revokeObjectURL(image.url);
  } else if ("close" in image.pixels) {
    image.pixels.close();
  }
};
