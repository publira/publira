import { describe, expect, it } from "vitest";

import { toIconVariants, toImageVariants } from "./image-variant";

const icon = {
  contentType: "image/webp",
  fileSizeBytes: 2048n,
  height: 1600,
  label: "portrait_1200w",
  url: "https://images.example.com/portrait.webp",
  width: 1200,
};

const image = { ...icon, variantType: "portrait" };

describe("toImageVariants", () => {
  it("keeps every field of a complete variant", () => {
    expect(toImageVariants([image])).toEqual([image]);
  });

  it("reads a missing list as no variants", () => {
    expect(toImageVariants(undefined)).toEqual([]);
  });

  it("drops a variant without a label", () => {
    expect(toImageVariants([{ ...image, label: "" }, image])).toEqual([image]);
  });

  it("drops a variant without a URL", () => {
    expect(toImageVariants([{ ...image, url: "" }, image])).toEqual([image]);
  });

  it("keeps a variant without a size unless the size is required", () => {
    const unsized = { ...image, height: 0, width: 0 };

    expect(toImageVariants([unsized])).toEqual([unsized]);
  });

  it.each([{ height: 0 }, { width: 0 }])(
    "drops a variant with %o when the size is required",
    (size) => {
      expect(
        toImageVariants([{ ...image, ...size }, image], { requireSize: true })
      ).toEqual([image]);
    }
  );
});

describe("toIconVariants", () => {
  it("keeps a variant without a label", () => {
    const unlabelled = { ...icon, label: "" };

    expect(toIconVariants([icon, unlabelled])).toEqual([icon, unlabelled]);
  });

  it("drops a variant without a URL", () => {
    expect(toIconVariants([{ ...icon, url: "" }, icon])).toEqual([icon]);
  });
});
