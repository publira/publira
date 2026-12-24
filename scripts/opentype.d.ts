/**
 * The package ships no types, and `@types/opentype.js` describes version 1 at
 * the package's root. This declares what `generate-logo-mark.ts` uses.
 */
declare module "opentype.js/dist/opentype.mjs" {
  /** The `name` table as opentype.js 2 parses it, one record per platform. */
  export type NameTable = Record<
    "macintosh" | "windows",
    Record<string, Record<string, string> | undefined> | undefined
  >;

  /** One drawing command of an opentype.js path, in absolute coordinates. */
  export type PathCommand =
    | { type: "M" | "L"; x: number; y: number }
    | { type: "Q"; x: number; x1: number; y: number; y1: number }
    | {
        type: "C";
        x: number;
        x1: number;
        x2: number;
        y: number;
        y1: number;
        y2: number;
      }
    | { type: "Z" };

  interface Path {
    commands: PathCommand[];
    getBoundingBox: () => { x1: number; x2: number; y1: number; y2: number };
  }

  interface Glyph {
    getPath: (x: number, y: number, fontSize: number) => Path;
    index: number;
  }

  interface Font {
    charToGlyph: (character: string) => Glyph;
    names: NameTable;
    tables: { os2?: { usWeightClass: number } };
    unitsPerEm: number;
  }

  export const parse: (buffer: ArrayBuffer) => Font;
}
