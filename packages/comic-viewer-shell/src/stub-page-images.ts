import { vi } from "vitest";
import type { Mock } from "vitest";

interface PageImageStubs {
  closeBitmap: Mock<() => void>;
  createBitmap: Mock<typeof createImageBitmap>;
  revokeObjectURL: Mock<typeof URL.revokeObjectURL>;
}

/**
 * Stands in for what jsdom has no images for: every atlas decodes to an image of
 * `size` at `blob:1`, `blob:2`, and so on, and every page delivered whole to a
 * bitmap.
 */
export const stubPageImages = (size: {
  height: number;
  width: number;
}): PageImageStubs => {
  const closeBitmap = vi.fn<() => void>();

  const createBitmap = vi.fn<typeof createImageBitmap>(() =>
    Promise.resolve({ close: closeBitmap, height: 1, width: 1 })
  );

  const revokeObjectURL = vi.fn<typeof URL.revokeObjectURL>();
  let urls = 0;

  vi.stubGlobal("createImageBitmap", createBitmap);
  Object.assign(URL, {
    createObjectURL: () => {
      urls += 1;

      return `blob:${urls}`;
    },
    revokeObjectURL,
  });
  Object.assign(HTMLImageElement.prototype, {
    decode: () => Promise.resolve(),
  });
  vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(
    size.height
  );
  vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(
    size.width
  );

  return { closeBitmap, createBitmap, revokeObjectURL };
};
