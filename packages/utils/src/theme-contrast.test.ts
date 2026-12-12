import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import {
  colorContrastRatio,
  findThemeTextContrastIssues,
  THEME_TEXT_CONTRAST_MIN_RATIO,
  THEME_TEXT_CONTRAST_PAIRS,
} from "./theme-contrast";
import { DEFAULT_TENANT_THEME_COLORS } from "./theme-css-variables";

/**
 * The pairs the server checks, written by
 * `TestThemeTextContrastPairsMatchTheConsoleForm` in `server/api/adminapi` from
 * its own list, by the names of the request fields.
 */
const serverPairs: readonly { background: string; foreground: string }[] =
  JSON.parse(
    await readFile(
      new URL("../testdata/theme-text-contrast-pairs.json", import.meta.url),
      "utf-8"
    )
  );

/** `primaryForegroundColor` as the request field `primary_foreground_color`. */
const toFieldName = (key: string): string =>
  key.replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`);

describe("theme-contrast", () => {
  it("calculates the WCAG contrast ratio", () => {
    expect(colorContrastRatio("#000000", "#ffffff")).toBe(21);
    expect(colorContrastRatio("#ffffff", "#ffffff")).toBe(1);
  });

  it("accepts the default tenant theme", () => {
    expect(findThemeTextContrastIssues(DEFAULT_TENANT_THEME_COLORS)).toEqual(
      []
    );
  });

  it("identifies both tokens in an unreadable pair", () => {
    const issues = findThemeTextContrastIssues({
      ...DEFAULT_TENANT_THEME_COLORS,
      primaryForegroundColor: "#2b4c8c",
    });

    expect(issues).toEqual([
      {
        background: "primaryColor",
        foreground: "primaryForegroundColor",
        ratio: 1,
      },
    ]);
    expect(THEME_TEXT_CONTRAST_MIN_RATIO).toBe(4.5);
  });

  it("checks a color set as text against the grounds it is set on, not only its own text color", () => {
    // A pale primary with black text on it reads as a button, but its links
    // vanish into the light page, surfaces, cards, and menus.
    const issues = findThemeTextContrastIssues({
      ...DEFAULT_TENANT_THEME_COLORS,
      primaryColor: "#ffe680",
      primaryForegroundColor: "#000000",
    });

    expect(
      issues.map(({ background, foreground }) => ({ background, foreground }))
    ).toEqual([
      { background: "backgroundColor", foreground: "primaryColor" },
      { background: "surfaceColor", foreground: "primaryColor" },
      { background: "cardColor", foreground: "primaryColor" },
      { background: "popoverColor", foreground: "primaryColor" },
    ]);
  });

  it("checks the same pairs as the server, in the same order", () => {
    expect(
      THEME_TEXT_CONTRAST_PAIRS.map(({ background, foreground }) => ({
        background: toFieldName(background),
        foreground: toFieldName(foreground),
      }))
    ).toEqual(serverPairs);
  });
});
