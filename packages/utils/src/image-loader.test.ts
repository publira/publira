import { describe, expect, it } from "vitest";

import { aesImageUrl, hdrImageUrl, imageServerLoader } from "./image-loader";

describe("imageServerLoader", () => {
  it("asks the image routes for the requested width", () => {
    const url = new URL(
      imageServerLoader({
        src: "/images/creators/6f4bba7c-5d8a-4bb3-8e0f-3e94985f14e8",
        width: 96,
      }),
      "https://example.test"
    );

    expect(url.pathname).toBe(
      "/images/creators/6f4bba7c-5d8a-4bb3-8e0f-3e94985f14e8"
    );
    expect(url.searchParams.get("w")).toBe("96");
    expect(url.searchParams.get("fit")).toBe("scale-down");
  });

  it("leaves quality to the per-format defaults when none is asked for", () => {
    const url = new URL(
      imageServerLoader({ src: "/images/episodes/page-1", width: 640 }),
      "https://example.test"
    );

    expect(url.searchParams.has("q")).toBe(false);
  });

  it("passes an explicit 75 through rather than treating it as unset", () => {
    // `next/image` hands the loader `undefined`, not 75, when the prop is
    // absent, so 75 here is a real choice by the call site.
    const url = new URL(
      imageServerLoader({
        quality: 75,
        src: "/images/episodes/page-1",
        width: 640,
      }),
      "https://example.test"
    );

    expect(url.searchParams.get("q")).toBe("75");
  });

  it("passes a requested quality through as q", () => {
    const url = new URL(
      imageServerLoader({
        quality: 60,
        src: "/images/episodes/page-1",
        width: 640,
      }),
      "https://example.test"
    );

    expect(url.searchParams.get("q")).toBe("60");
  });

  it("keeps query parameters the source URL already carried", () => {
    const url = new URL(
      imageServerLoader({ src: "/images/series/cover?v=3", width: 828 }),
      "https://example.test"
    );

    expect(url.searchParams.get("v")).toBe("3");
    expect(url.searchParams.get("w")).toBe("828");
  });

  it("asks an image host for the requested width, on that host", () => {
    expect(
      imageServerLoader({
        src: "https://images.example.test/images/series/cover?v=3",
        width: 828,
      })
    ).toBe(
      "https://images.example.test/images/series/cover?v=3&w=828&fit=scale-down"
    );
  });

  it("keeps a host-relative image path host-relative", () => {
    expect(
      imageServerLoader({ src: "/images/series/cover?v=3", width: 828 })
    ).toBe("/images/series/cover?v=3&w=828&fit=scale-down");
  });

  it.each([
    "blob:https://example.test/2f1b1e6a-1c5f-4a34-9f2f-2b3a0a4a0d1e",
    "data:image/png;base64,iVBORw0KGgo=",
    "https://cdn.example.test/assets/images/cover.png",
    "https://cdn.example.test/cover.png",
    "//cdn.example.test/images/cover.png",
    "images/cover.png",
    "/logo.svg",
  ])("returns %s untouched", (src) => {
    expect(imageServerLoader({ src, width: 640 })).toBe(src);
  });
});

describe("hdrImageUrl", () => {
  it.each([
    ["/images/series/cover/landscape/800", "?hdr=1"],
    ["/images/series/cover/landscape/800?v=3", "?v=3&hdr=1"],
    ["https://images.example.test/images/series/cover?v=3", "?v=3&hdr=1"],
  ])("asks the image routes for the HDR rendition of %s", (src, query) => {
    expect(hdrImageUrl(src)).toBe(`${src.split("?")[0]}${query}`);
  });

  it.each([
    "blob:https://example.test/2f1b1e6a-1c5f-4a34-9f2f-2b3a0a4a0d1e",
    "https://cdn.example.test/cover.png",
    "/logo.svg",
  ])("returns %s untouched", (src) => {
    expect(hdrImageUrl(src)).toBe(src);
  });
});

describe("aesImageUrl", () => {
  it.each([
    ["/images/episodes/page-1?t=token", "?t=token&aes=1"],
    [
      "https://images.example.test/images/episodes/page-1?t=token&w=720",
      "?t=token&w=720&aes=1",
    ],
  ])("asks the image routes for %s encrypted with AES", (src, query) => {
    expect(aesImageUrl(src)).toBe(`${src.split("?")[0]}${query}`);
  });

  it.each([
    "blob:https://example.test/2f1b1e6a-1c5f-4a34-9f2f-2b3a0a4a0d1e",
    "https://cdn.example.test/cover.png",
    "/logo.svg",
  ])("returns %s untouched", (src) => {
    expect(aesImageUrl(src)).toBe(src);
  });
});
