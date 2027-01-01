import { describe, expect, it } from "vitest";

import { pageRenditionUrl } from "./page-renditions";
import { toViewerPages } from "./viewer-pages";

const [page] = toViewerPages(
  "Episode 1",
  [
    {
      contentType: "image/webp",
      height: 1500,
      id: "page-1",
      imageUrl: "/images/episodes/page-1?puzzle=1&t=token",
      width: 1000,
    },
  ],
  ({ page: number, title }) => `${title}, page ${number}`
);

describe("pageRenditionUrl", () => {
  it.each([
    { expected: 480, width: 0 },
    { expected: 480, width: 480 },
    { expected: 720, width: 480.5 },
    { expected: 1000, width: 721 },
    { expected: 1000, width: 4000 },
  ])(
    "asks for $expected pixels for a page drawn $width wide",
    ({ expected, width }) => {
      const url = new URL(pageRenditionUrl(page, width), "http://localhost");

      expect(url.searchParams.get("w")).toBe(String(expected));
      expect(url.searchParams.get("puzzle")).toBe("1");
      expect(url.searchParams.get("t")).toBe("token");
    }
  );

  it("falls back to the page's own URL where it is offered at one size", () => {
    expect(pageRenditionUrl({ ...page, srcset: undefined }, 720)).toBe(
      page.src
    );
  });
});
