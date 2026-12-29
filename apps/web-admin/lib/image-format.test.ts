import { describe, expect, it } from "vitest";

import { imageContentType } from "./image-format";

const file = (name: string, type: string) => new File(["x"], name, { type });

describe("imageContentType", () => {
  it("keeps the image type the browser gives", () => {
    expect(imageContentType(file("cover.png", "image/png"))).toBe("image/png");
    expect(imageContentType(file("cover.heif", "image/heif"))).toBe(
      "image/heif"
    );
  });

  it.each([
    ["cover.heic", "", "image/heic"],
    ["cover.HEIF", "application/octet-stream", "image/heic"],
    ["cover.avif", "", "image/avif"],
    ["cover.jxl", "application/octet-stream", "image/jxl"],
  ])("reads %s with the type %o by its extension", (name, type, expected) => {
    expect(imageContentType(file(name, type))).toBe(expected);
  });

  it("leaves any other file to the type it came with", () => {
    expect(imageContentType(file("notes.txt", "text/plain"))).toBe(
      "text/plain"
    );
    expect(imageContentType(file("cover", ""))).toBe(
      "application/octet-stream"
    );
  });
});
