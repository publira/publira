import type { TenantThemeColors } from "./theme-css-variables";

/** WCAG AA minimum contrast ratio for normal-size text. */
export const THEME_TEXT_CONTRAST_MIN_RATIO = 4.5;

export interface ThemeContrastPair {
  background: keyof TenantThemeColors;
  foreground: keyof TenantThemeColors;
}

/**
 * The grounds the screens lay running text on: the page, the surfaces and
 * cards set on it, and the menus and dialogs that open over them. Each comes
 * with a text color of its own, and every color below is set as text on all
 * four.
 */
const THEME_TEXT_GROUNDS = [
  "backgroundColor",
  "surfaceColor",
  "cardColor",
  "popoverColor",
] as const satisfies readonly (keyof TenantThemeColors)[];

/**
 * The colors the screens set as text on those grounds besides each ground's
 * own text color: muted text for secondary lines, the primary color for links
 * and emphasis, and the secondary and status colors for counts, notices, and
 * error messages.
 */
const THEME_TEXT_COLORS_ON_GROUNDS = [
  "mutedForegroundColor",
  "primaryColor",
  "secondaryColor",
  "successColor",
  "warningColor",
  "destructiveColor",
  "infoColor",
] as const satisfies readonly (keyof TenantThemeColors)[];

/**
 * Every pair of theme colors the screens render as text over a ground, in the
 * order the check reports them. The settings form checks this list and the
 * server checks its own copy, `themeTextContrastPairs` in
 * `server/api/adminapi/theme_handlers.go`; both are compared with
 * `testdata/theme-text-contrast-pairs.json`, so the two refuse the same
 * palettes.
 *
 * The list is each filled color with the text color drawn on it, the text and
 * muted text drawn on the muted fill, and the colors above on each of the
 * grounds above. Left out on purpose:
 *
 * - the accent color as text, and the border, input, and ring colors: the
 *   screens draw no text in them;
 * - a filled color as a ground for any text but its own text color, and the
 *   muted fill for any but the text and muted text colors: the screens set no
 *   other text on them.
 */
export const THEME_TEXT_CONTRAST_PAIRS: readonly ThemeContrastPair[] = [
  { background: "primaryColor", foreground: "primaryForegroundColor" },
  { background: "secondaryColor", foreground: "secondaryForegroundColor" },
  { background: "accentColor", foreground: "accentForegroundColor" },
  { background: "backgroundColor", foreground: "foregroundColor" },
  { background: "surfaceColor", foreground: "surfaceForegroundColor" },
  { background: "cardColor", foreground: "cardForegroundColor" },
  { background: "popoverColor", foreground: "popoverForegroundColor" },
  { background: "mutedColor", foreground: "mutedForegroundColor" },
  { background: "successColor", foreground: "successForegroundColor" },
  { background: "warningColor", foreground: "warningForegroundColor" },
  {
    background: "destructiveColor",
    foreground: "destructiveForegroundColor",
  },
  { background: "infoColor", foreground: "infoForegroundColor" },
  { background: "mutedColor", foreground: "foregroundColor" },
  ...THEME_TEXT_COLORS_ON_GROUNDS.flatMap((foreground) =>
    THEME_TEXT_GROUNDS.map((background) => ({ background, foreground }))
  ),
];

export interface ThemeContrastIssue extends ThemeContrastPair {
  ratio: number;
}

const parseHexColor = (color: string): readonly [number, number, number] => [
  Number.parseInt(color.slice(1, 3), 16),
  Number.parseInt(color.slice(3, 5), 16),
  Number.parseInt(color.slice(5, 7), 16),
];

const linearizeColorComponent = (component: number): number => {
  const normalized = component / 255;

  return normalized <= 0.03928
    ? normalized / 12.92
    : ((normalized + 0.055) / 1.055) ** 2.4;
};

const relativeLuminance = (color: string): number => {
  const [red, green, blue] = parseHexColor(color);

  return (
    0.2126 * linearizeColorComponent(red) +
    0.7152 * linearizeColorComponent(green) +
    0.0722 * linearizeColorComponent(blue)
  );
};

/** Returns the WCAG contrast ratio for two validated #RRGGBB colors. */
export const colorContrastRatio = (
  firstColor: string,
  secondColor: string
): number => {
  const first = relativeLuminance(firstColor);
  const second = relativeLuminance(secondColor);

  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
};

/** Finds text colors that cannot be read reliably against their background. */
export const findThemeTextContrastIssues = (
  theme: TenantThemeColors
): ThemeContrastIssue[] =>
  THEME_TEXT_CONTRAST_PAIRS.flatMap((pair) => {
    const ratio = colorContrastRatio(
      theme[pair.background],
      theme[pair.foreground]
    );

    return ratio >= THEME_TEXT_CONTRAST_MIN_RATIO ? [] : [{ ...pair, ratio }];
  });
