import {
  colorContrastRatio,
  THEME_TEXT_CONTRAST_PAIRS,
  THEME_TEXT_CONTRAST_MIN_RATIO,
} from "@publira/utils/theme-contrast";
import {
  DEFAULT_TENANT_THEME_COLORS,
  resolveTenantThemeColors,
} from "@publira/utils/theme-css-variables";
import type { TenantThemeColors } from "@publira/utils/theme-css-variables";

type Hsl = readonly [hue: number, saturation: number, lightness: number];

const toHsl = (color: string): Hsl => {
  const red = Number.parseInt(color.slice(1, 3), 16) / 255;
  const green = Number.parseInt(color.slice(3, 5), 16) / 255;
  const blue = Number.parseInt(color.slice(5, 7), 16) / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const chroma = max - min;

  if (chroma === 0) {
    return [0, 0, lightness];
  }

  const saturation = chroma / (1 - Math.abs(2 * lightness - 1));
  let hue = 0;

  if (max === red) {
    hue = ((green - blue) / chroma) % 6;
  } else if (max === green) {
    hue = (blue - red) / chroma + 2;
  } else {
    hue = (red - green) / chroma + 4;
  }

  return [(hue * 60 + 360) % 360, saturation, lightness];
};

const toHex = ([hue, saturation, lightness]: Hsl): string => {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lightness - chroma / 2;
  const sector = Math.floor(hue / 60);

  const [red, green, blue] = [
    [chroma, x, 0],
    [x, chroma, 0],
    [0, chroma, x],
    [0, x, chroma],
    [x, 0, chroma],
    [chroma, 0, x],
  ][sector] ?? [0, 0, 0];

  return `#${[red, green, blue]
    .map((component) =>
      Math.round((component + m) * 255)
        .toString(16)
        .padStart(2, "0")
    )
    .join("")}`;
};

const invertLightness = (color: string): string => {
  const [hue, saturation, lightness] = toHsl(color);

  return toHex([hue, saturation, 1 - lightness]);
};

const WHITE = "#ffffff";
const BLACK = "#000000";

type ThemeColorKey = keyof TenantThemeColors;

/** The colors each text color is drawn on, from the pairs the save checks. */
const GROUNDS_OF = new Map<ThemeColorKey, ThemeColorKey[]>();

for (const { background, foreground } of THEME_TEXT_CONTRAST_PAIRS) {
  GROUNDS_OF.set(foreground, [
    ...(GROUNDS_OF.get(foreground) ?? []),
    background,
  ]);
}

/** Text colors that are grounds too, such as the primary color, a fill that is also a link. */
const isGround = (key: ThemeColorKey): boolean =>
  THEME_TEXT_CONTRAST_PAIRS.some(({ background }) => background === key);

/**
 * The text colors in the order they are made readable: a color that is also a
 * ground comes before the text drawn on it, so that text is checked against
 * the ground it ends up on.
 */
const TEXT_COLORS_IN_ORDER = [...GROUNDS_OF.keys()].toSorted(
  (first, second) => Number(isGround(second)) - Number(isGround(first))
);

const lowestContrast = (color: string, grounds: readonly string[]): number =>
  Math.min(...grounds.map((ground) => colorContrastRatio(color, ground)));

const isReadableOn = (color: string, grounds: readonly string[]): boolean =>
  lowestContrast(color, grounds) >= THEME_TEXT_CONTRAST_MIN_RATIO;

/** White or black, whichever reads better on every one of `grounds`. */
const whiteOrBlack = (grounds: readonly string[]): string =>
  lowestContrast(WHITE, grounds) >= lowestContrast(BLACK, grounds)
    ? WHITE
    : BLACK;

const LIGHTNESS_STEPS = 200;

/**
 * The shade of `color`, the same hue and saturation, nearest to it in
 * lightness that reads on every one of `grounds`; white or black when no shade
 * does.
 */
const readableShade = (color: string, grounds: readonly string[]): string => {
  const [hue, saturation, lightness] = toHsl(color);
  let nearest: string | undefined;
  let nearestDistance = Number.POSITIVE_INFINITY;

  for (let step = 0; step <= LIGHTNESS_STEPS; step += 1) {
    const candidate = step / LIGHTNESS_STEPS;
    const distance = Math.abs(candidate - lightness);
    const shade = toHex([hue, saturation, candidate]);

    if (distance < nearestDistance && isReadableOn(shade, grounds)) {
      nearest = shade;
      nearestDistance = distance;
    }
  }

  return nearest ?? whiteOrBlack(grounds);
};

/**
 * A dark palette to start from, made out of a light one.
 *
 * Every color keeps its hue and saturation and takes the opposite lightness:
 * the paper becomes as dark as it was light, the ink as light as it was dark,
 * and a pale tint of the brand becomes a deep shade of the same hue. A text
 * color the inversion leaves under the contrast the save requires on any of
 * the colors it is drawn on is then replaced, so the result can be saved as it
 * stands wherever its grounds are all dark or all light. A color that is
 * itself a fill, such as the primary color its links are set in, takes the
 * nearest shade of its hue that reads on all of them, and the text drawn on it
 * is checked after it; any other text takes white or black, whichever reads
 * better.
 *
 * A light color that is not a whole `#RRGGBB`, such as a code half typed into
 * its field, counts as the brand default the storefront would paint in its
 * place: the arithmetic below reads six hex digits, and on anything else it
 * writes `#NaNNaNNaN`.
 */
export const deriveDarkPalette = (
  input: TenantThemeColors
): TenantThemeColors => {
  const light = resolveTenantThemeColors(input);
  const dark = { ...DEFAULT_TENANT_THEME_COLORS };

  // SAFETY: `DEFAULT_TENANT_THEME_COLORS` is a `TenantThemeColors`, so its
  // keys are that type's keys and no others.
  for (const key of Object.keys(
    DEFAULT_TENANT_THEME_COLORS
  ) as ThemeColorKey[]) {
    dark[key] = invertLightness(light[key]);
  }

  for (const foreground of TEXT_COLORS_IN_ORDER) {
    const grounds = (GROUNDS_OF.get(foreground) ?? []).map(
      (background) => dark[background]
    );

    if (!isReadableOn(dark[foreground], grounds)) {
      dark[foreground] = isGround(foreground)
        ? readableShade(dark[foreground], grounds)
        : whiteOrBlack(grounds);
    }
  }

  return dark;
};
