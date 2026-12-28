// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { prerender } from "react-dom/static";
import { afterEach, describe, expect, it } from "vitest";

import type { EyeCatchVariant } from "./eye-catch-picture";
import { EyeCatchPicture } from "./eye-catch-picture";

afterEach(cleanup);

const variant = (width: number, height: number): EyeCatchVariant => ({
  contentType: "image/jpeg",
  url: `/images/series/SERIES01/landscape/${width}?v=1`,
  variantType: "landscape",
  height,
  width,
});

const variants = [variant(1600, 900), variant(800, 450)];

const srcSet =
  "/images/series/SERIES01/landscape/800?v=1 800w, /images/series/SERIES01/landscape/1600?v=1 1600w";

const hdrSrcSet =
  "/images/series/SERIES01/landscape/800?v=1&hdr=1 800w, /images/series/SERIES01/landscape/1600?v=1&hdr=1 1600w";

/** The preloads of the HTML a reader's browser is sent. */
const prerenderedPreloads = async (loading: "eager" | "lazy") => {
  const { prelude } = await prerender(
    <html lang="en">
      <body>
        <EyeCatchPicture
          alt=""
          fetchPriority="high"
          loading={loading}
          sizes="50vw"
          variants={variants}
        />
      </body>
    </html>
  );

  const html = await new Response(prelude).text();
  const parsed = new DOMParser().parseFromString(html, "text/html");

  return [...parsed.querySelectorAll('link[rel="preload"]')].map((link) => ({
    fetchPriority: link.getAttribute("fetchpriority"),
    media: link.getAttribute("media"),
    sizes: link.getAttribute("imagesizes"),
    srcSet: link.getAttribute("imagesrcset"),
  }));
};

describe("EyeCatchPicture", () => {
  it("offers the HDR renditions to a screen that shows HDR and the SDR ones to any other", () => {
    render(<EyeCatchPicture alt="Cover" sizes="50vw" variants={variants} />);

    const image = screen.getByRole("img", { name: "Cover" });
    const source = image.parentElement?.querySelector("source");

    expect(source?.getAttribute("media")).toBe("(dynamic-range: high)");
    expect(source?.getAttribute("sizes")).toBe("50vw");
    expect(source?.getAttribute("srcset")).toBe(hdrSrcSet);
    expect(image.getAttribute("srcset")).toBe(srcSet);
    expect(image.getAttribute("src")).toBe(
      "/images/series/SERIES01/landscape/1600?v=1"
    );
  });

  it("preloads an eager image in the rendition the screen takes, and only that one", async () => {
    await expect(prerenderedPreloads("eager")).resolves.toEqual([
      {
        fetchPriority: "high",
        media: "not (dynamic-range: high)",
        sizes: "50vw",
        srcSet,
      },
      {
        fetchPriority: "high",
        media: "(dynamic-range: high)",
        sizes: "50vw",
        srcSet: hdrSrcSet,
      },
    ]);
  });

  it("leaves a lazy image to the browser", async () => {
    await expect(prerenderedPreloads("lazy")).resolves.toEqual([]);
  });
});
