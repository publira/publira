import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { ttfCodePoints } from "./ttf-character-map";

const face = (file: string) =>
  readFile(new URL(`../card-fonts/${file}.ttf`, import.meta.url));

describe("ttfCodePoints", () => {
  it("reads the characters a subset maps with format 4", async () => {
    const codePoints = ttfCodePoints(await face("noto-sans-latin"));

    expect(codePoints.has(0x20)).toBe(true);
    expect(codePoints.has("A".codePointAt(0) ?? 0)).toBe(true);
    expect(codePoints.has(0x30_42)).toBe(false);
  });

  it("distinguishes characters in a Traditional Chinese subset", async () => {
    const codePoints = ttfCodePoints(
      await face("noto-sans-tc-chinese-traditional-6")
    );

    expect(codePoints.has("籤".codePointAt(0) ?? 0)).toBe(true);
    expect(codePoints.has("简".codePointAt(0) ?? 0)).toBe(false);
  });

  it("reads the characters beyond the BMP a format 12 subtable maps", async () => {
    const codePoints = ttfCodePoints(await face("noto-sans-jp-japanese-118"));

    expect([...codePoints].some((codePoint) => codePoint > 0xff_ff)).toBe(true);
  });

  it("refuses a file that is not TrueType", () => {
    expect(() => ttfCodePoints(new Uint8Array(64))).toThrow(
      "not a TrueType font"
    );
  });
});
