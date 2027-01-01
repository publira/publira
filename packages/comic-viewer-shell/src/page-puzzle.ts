import { parseImageUrl } from "./image-url";

/**
 * How the tiles of an atlas go together into the page they were cut from. The
 * section "Episode pages as puzzles" of `server/README.md` is the contract.
 */
export interface PagePuzzle {
  bleed: number;
  columns: number;
  height: number;
  /** The slot of the atlas each tile of the page is in. */
  slots: readonly number[];
  tile: number;
  width: number;
}

export interface ImageSize {
  height: number;
  width: number;
}

/** Where a tile is in the page, and where its pixels begin in the atlas. */
export interface PuzzleTile {
  atlasX: number;
  atlasY: number;
  height: number;
  width: number;
  x: number;
  y: number;
}

const PUZZLE_QUERY_PARAM = "puzzle";

/**
 * Whether `imageUrl` is the URL of a page whose tenant has its pages delivered as
 * atlases, which an `img` element would show with the tiles shuffled. It does not
 * say that the response is one, which only its header does.
 */
export const isPuzzleUrl = (imageUrl: string): boolean =>
  parseImageUrl(imageUrl)?.searchParams.has(PUZZLE_QUERY_PARAM) ?? false;

const MAX_SIDE = 65_535;
const MAX_TILES = 64;

const PUZZLE_PATTERN =
  /^v1;w=(?<width>\d+);h=(?<height>\d+);tile=(?<tile>\d+);bleed=(?<bleed>\d+);columns=(?<columns>\d+);slots=(?<slots>[\d,]+)$/u;

const formatPagePuzzle = ({
  bleed,
  columns,
  height,
  slots,
  tile,
  width,
}: PagePuzzle): string =>
  `v1;w=${width};h=${height};tile=${tile};bleed=${bleed};columns=${columns};slots=${slots.join(",")}`;

const isPermutation = (slots: readonly number[]): boolean =>
  new Set(slots).size === slots.length &&
  slots.every((slot) => slot < slots.length);

/**
 * Reads the header of an atlas, and throws for one that breaks the contract: a
 * page composed by a layout that was misread would be wrong, not missing.
 */
export const parsePagePuzzle = (header: string): PagePuzzle => {
  const fields = PUZZLE_PATTERN.exec(header)?.groups;

  if (fields === undefined) {
    throw new Error("unsupported image puzzle");
  }

  const puzzle: PagePuzzle = {
    bleed: Number(fields.bleed),
    columns: Number(fields.columns),
    height: Number(fields.height),
    slots: fields.slots.split(",").map(Number),
    tile: Number(fields.tile),
    width: Number(fields.width),
  };

  const { bleed, columns, height, slots, tile, width } = puzzle;
  const tiles = Math.ceil(width / tile) * Math.ceil(height / tile);

  if (
    // Writing the numbers back is what finds one with a leading zero, or none.
    formatPagePuzzle(puzzle) !== header ||
    Math.min(width, height, tile, columns) < 1 ||
    Math.max(width, height, tile, bleed) > MAX_SIDE ||
    tiles > MAX_TILES ||
    slots.length !== tiles ||
    columns > tiles ||
    !isPermutation(slots)
  ) {
    throw new Error("invalid image puzzle");
  }

  return puzzle;
};

/** The size of the atlas `puzzle` describes. */
export const atlasSize = ({
  bleed,
  columns,
  slots,
  tile,
}: PagePuzzle): ImageSize => {
  const side = tile + 2 * bleed;

  return {
    height: Math.ceil(slots.length / columns) * side,
    width: columns * side,
  };
};

/** The tiles of the page, in rows from its top left. */
export const puzzleTiles = ({
  bleed,
  columns,
  height,
  slots,
  tile,
  width,
}: PagePuzzle): PuzzleTile[] => {
  const across = Math.ceil(width / tile);
  const side = tile + 2 * bleed;

  return slots.map((slot, index) => {
    const x = (index % across) * tile;
    const y = Math.floor(index / across) * tile;

    return {
      atlasX: (slot % columns) * side + bleed,
      atlasY: Math.floor(slot / columns) * side + bleed,
      height: Math.min(tile, height - y),
      width: Math.min(tile, width - x),
      x,
      y,
    };
  });
};
