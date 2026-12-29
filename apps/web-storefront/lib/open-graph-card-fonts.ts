import type { Locale } from "@publira/i18n";
import type { ImageResponse } from "next/og";

/** One face handed to `ImageResponse`, in the shape its `fonts` option takes. */
export type OpenGraphCardFont = NonNullable<
  NonNullable<ConstructorParameters<typeof ImageResponse>[1]>["fonts"]
>[number];

type FontFamily =
  | "noto-sans"
  | "noto-sans-jp"
  | "noto-sans-kr"
  | "noto-sans-sc"
  | "noto-sans-tc";

/**
 * The faces a card in each locale draws with, its own first. Han characters
 * take a different form in each region, so a Japanese card draws them from
 * the Japanese face and a Traditional Chinese one from the Traditional; a
 * character the locale's face lacks — a Korean title on an English card —
 * comes from the first of the rest that has it, in the same order for every
 * locale so a text always draws with the same faces.
 */
const FAMILIES_BY_LOCALE: Record<Locale, readonly FontFamily[]> = {
  en: [
    "noto-sans",
    "noto-sans-jp",
    "noto-sans-kr",
    "noto-sans-sc",
    "noto-sans-tc",
  ],
  ja: [
    "noto-sans-jp",
    "noto-sans",
    "noto-sans-kr",
    "noto-sans-sc",
    "noto-sans-tc",
  ],
  ko: [
    "noto-sans-kr",
    "noto-sans",
    "noto-sans-jp",
    "noto-sans-sc",
    "noto-sans-tc",
  ],
  "zh-Hans": [
    "noto-sans-sc",
    "noto-sans",
    "noto-sans-jp",
    "noto-sans-kr",
    "noto-sans-tc",
  ],
  "zh-Hant": [
    "noto-sans-tc",
    "noto-sans",
    "noto-sans-jp",
    "noto-sans-kr",
    "noto-sans-sc",
  ],
};

/**
 * The one weight a card is set in. Fontsource ships each weight as its own
 * files, a few megabytes per CJK family, and the card tells its lines apart by
 * size and colour, so a second weight would double what the image carries for
 * nothing the card draws.
 */
const FONT_WEIGHT = 700;

// prepare-card-fonts.mjs indexes the glyphs in each TrueType subset.
// Keep only the index eager: a card imports the bytes of the faces it uses.
type FontIndex = Record<FontFamily, Record<string, number[]>>;

const indexes = import.meta.glob<{ default: FontIndex }>(
  "../card-fonts/*.json",
  {
    eager: true,
  }
);

const faces = import.meta.glob<{ default: Uint8Array }>("../card-fonts/*.ttf", {
  query: "?bytes",
});

const coverage = new Map<FontFamily, Map<number, string>>();

const familyCoverage = (family: FontFamily) => {
  const cached = coverage.get(family);

  if (cached) {
    return cached;
  }

  const index = indexes["../card-fonts/index.json"]?.default;

  if (!index) {
    throw new Error("Missing Open Graph font index");
  }

  const points = new Map<number, string>();

  for (const [name, codes] of Object.entries(index[family])) {
    for (const code of codes) {
      if (!points.has(code)) {
        points.set(code, name);
      }
    }
  }

  coverage.set(family, points);

  return points;
};

const loadFace = async (name: string): Promise<OpenGraphCardFont> => {
  const load = faces[`../card-fonts/${name}.ttf`];

  if (!load) {
    throw new Error(`Missing Open Graph font: ${name}`);
  }

  const { default: bytes } = await load();

  return {
    name,
    data: new Uint8Array(bytes).buffer,
    style: "normal",
    weight: FONT_WEIGHT,
  };
};

export interface OpenGraphCardFonts {
  /** The faces to hand `ImageResponse`, in the order its `fontFamily` lists them. */
  fonts: OpenGraphCardFont[];
  /**
   * Each text as it can be drawn: a character no shipped face draws, such as
   * an emoji, is left out. `ImageResponse` would otherwise fetch a face or an
   * image for it from a CDN while the card renders, which a self-hosted
   * install cannot count on reaching.
   */
  texts: string[];
}

/**
 * The faces a card in `locale` needs for `texts`, and nothing more. Each
 * character is drawn from the first family in the locale's order that has a
 * glyph for it.
 */
export const loadOpenGraphCardFonts = async (
  locale: Locale,
  texts: readonly string[]
): Promise<OpenGraphCardFonts> => {
  const families = FAMILIES_BY_LOCALE[locale].map((family) => ({
    points: familyCoverage(family),
    used: new Set<string>(),
  }));

  const drawn = texts.map((text) =>
    [...text]
      .filter((character) => {
        const code = character.codePointAt(0) ?? 0;

        for (const { points, used } of families) {
          const name = points.get(code);

          if (name) {
            used.add(name);

            return true;
          }
        }

        return false;
      })
      .join("")
  );

  // Preserve locale priority even when a fallback character comes first.
  const fonts = await Promise.all(
    families.flatMap(({ used }) => [...used].map(loadFace))
  );

  return { fonts, texts: drawn };
};
