import {
  colorContrastRatio,
  findThemeTextContrastIssues,
} from "@publira/utils/theme-contrast";
import { DEFAULT_TENANT_THEME_COLORS } from "@publira/utils/theme-css-variables";
import { describe, expect, it } from "vitest";

import { deriveDarkPalette } from "./dark-palette";

const HEX_COLOR = /^#[0-9a-f]{6}$/u;

/** One channel of a #rrggbb color, from 0 to 1. */
const channelOf = (color: string, start: number): number =>
  Number.parseInt(color.slice(start, start + 2), 16) / 255;

/** The hue of a #rrggbb color, in degrees. */
const hueOf = (color: string): number => {
  const red = channelOf(color, 1);
  const green = channelOf(color, 3);
  const blue = channelOf(color, 5);
  const max = Math.max(red, green, blue);
  const chroma = max - Math.min(red, green, blue);

  if (max === red) {
    return (((green - blue) / chroma) * 60 + 360) % 360;
  }

  return max === green
    ? ((blue - red) / chroma + 2) * 60
    : ((red - green) / chroma + 4) * 60;
};

describe("deriveDarkPalette", () => {
  it("turns the paper dark and the ink light", () => {
    const dark = deriveDarkPalette(DEFAULT_TENANT_THEME_COLORS);

    expect(dark.backgroundColor).toBe("#0d0d0a");
    expect(dark.foregroundColor).toBe("#e5e3e0");
  });

  it("keeps the hue of a color while it inverts its lightness", () => {
    const dark = deriveDarkPalette({
      ...DEFAULT_TENANT_THEME_COLORS,
      accentColor: "#e3e9f5",
    });

    // A pale blue tint becomes a deep blue shade, not a gray or another hue.
    expect(dark.accentColor).toBe("#0a101c");
  });

  it("gives a palette every contrast pair of which the save accepts", () => {
    const dark = deriveDarkPalette(DEFAULT_TENANT_THEME_COLORS);

    expect(findThemeTextContrastIssues(dark)).toEqual([]);

    for (const color of Object.values(dark)) {
      expect(color).toMatch(HEX_COLOR);
    }
  });

  it("gives a pair the inversion leaves unreadable white or black text", () => {
    // Mid gray inverts to itself, so text and background stay one color.
    const dark = deriveDarkPalette({
      ...DEFAULT_TENANT_THEME_COLORS,
      primaryColor: "#808080",
      primaryForegroundColor: "#808080",
    });

    expect(dark.primaryForegroundColor).toBe("#000000");
    expect(
      colorContrastRatio(dark.primaryColor, dark.primaryForegroundColor)
    ).toBeGreaterThanOrEqual(4.5);
  });

  it("gives a brand color the inversion leaves too dark to read as a link a lighter shade of its hue", () => {
    // A pale blue primary turns into a navy as dark as the dark page, on which
    // its links could not be read.
    const light = {
      ...DEFAULT_TENANT_THEME_COLORS,
      primaryColor: "#c0d0f0",
      primaryForegroundColor: "#1f1d1a",
    };

    const dark = deriveDarkPalette(light);

    expect(findThemeTextContrastIssues(dark)).toEqual([]);
    expect(
      colorContrastRatio(dark.primaryColor, dark.backgroundColor)
    ).toBeGreaterThanOrEqual(4.5);
    expect(dark.primaryColor).not.toBe("#ffffff");
    expect(hueOf(dark.primaryColor)).toBeCloseTo(hueOf(light.primaryColor), 0);
  });

  it("derives a light color that is not a whole code as the brand default", () => {
    const dark = deriveDarkPalette({
      ...DEFAULT_TENANT_THEME_COLORS,
      backgroundColor: "#12",
      primaryColor: " #C0D0F0 ",
    });

    expect(dark).toEqual(
      deriveDarkPalette({
        ...DEFAULT_TENANT_THEME_COLORS,
        primaryColor: "#c0d0f0",
      })
    );

    for (const color of Object.values(dark)) {
      expect(color).toMatch(HEX_COLOR);
    }
  });
});
