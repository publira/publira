import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";
import { decompress } from "woff2-encoder";

import { ttfCodePoints } from "./ttf-character-map";

const face = async (file: string) =>
  decompress(
    await readFile(new URL(import.meta.resolve(`@fontsource/${file}.woff2`)))
  );

describe("ttfCodePoints", () => {
  it("reads the characters a subset maps with format 4", async () => {
    const codePoints = ttfCodePoints(
      await face("noto-sans/files/noto-sans-latin-700-normal")
    );

    expect(codePoints.has(0x20)).toBe(true);
    expect(codePoints.has("A".codePointAt(0) ?? 0)).toBe(true);
    expect(codePoints.has(0x30_42)).toBe(false);
  });

  it("distinguishes characters in a Traditional Chinese subset", async () => {
    const codePoints = ttfCodePoints(
      await face(
        "noto-sans-tc/files/noto-sans-tc-chinese-traditional-700-normal-6"
      )
    );

    expect(codePoints.has("籤".codePointAt(0) ?? 0)).toBe(true);
    expect(codePoints.has("简".codePointAt(0) ?? 0)).toBe(false);
  });

  it("reads the characters beyond the BMP a format 12 subtable maps", async () => {
    const codePoints = ttfCodePoints(
      await face("noto-sans-jp/files/noto-sans-jp-japanese-700-normal-118")
    );

    expect([...codePoints].some((codePoint) => codePoint > 0xff_ff)).toBe(true);
  });

  it("refuses a file that is not TrueType", () => {
    expect(() => ttfCodePoints(new Uint8Array(64))).toThrow(
      "not a TrueType font"
    );
  });
});
