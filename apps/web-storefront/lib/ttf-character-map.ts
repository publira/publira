const TTF_SIGNATURE = 0x00_01_00_00;
const TTF_HEADER_LENGTH = 12;
const TTF_TABLE_ENTRY_LENGTH = 16;
const CMAP_TAG = 0x63_6d_61_70;

/** Inclusive `[first, last]` code points. */
type Segment = readonly [first: number, last: number];

/** Every code point a format 4 subtable maps to a glyph other than `.notdef`. */
const format4CodePoints = (table: DataView, at: number): number[] => {
  const segmentCount = table.getUint16(at + 6) / 2;
  const endCodes = at + 14;
  const startCodes = endCodes + segmentCount * 2 + 2;
  const deltas = startCodes + segmentCount * 2;
  const rangeOffsets = deltas + segmentCount * 2;

  const codePoints: number[] = [];

  for (let segment = 0; segment < segmentCount; segment += 1) {
    const first = table.getUint16(startCodes + segment * 2);
    const last = table.getUint16(endCodes + segment * 2);
    const delta = table.getUint16(deltas + segment * 2);
    const rangeOffsetAt = rangeOffsets + segment * 2;
    const rangeOffset = table.getUint16(rangeOffsetAt);

    for (
      let codePoint = first;
      codePoint <= last && codePoint < 0xff_ff;
      codePoint += 1
    ) {
      const index =
        rangeOffset === 0
          ? codePoint
          : table.getUint16(
              rangeOffsetAt + rangeOffset + (codePoint - first) * 2
            );

      if (index !== 0 && (index + delta) % 0x1_00_00 !== 0) {
        codePoints.push(codePoint);
      }
    }
  }

  return codePoints;
};

/** The ranges a format 12 subtable maps, which fonts use beyond the BMP. */
const format12Segments = (table: DataView, at: number): Segment[] => {
  const groupCount = table.getUint32(at + 12);
  const segments: Segment[] = [];

  for (let group = 0; group < groupCount; group += 1) {
    const groupAt = at + 16 + group * 12;
    segments.push([table.getUint32(groupAt), table.getUint32(groupAt + 4)]);
  }

  return segments;
};

/**
 * Read actual glyph coverage from the decoded Noto font. A CSS unicode-range
 * can include characters the subset lacks, especially across CJK families.
 * Formats 4 and 12 map individual characters. Format 14 maps variation sequences.
 */
export const ttfCodePoints = (bytes: Uint8Array): ReadonlySet<number> => {
  const file = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (file.getUint32(0) !== TTF_SIGNATURE) {
    throw new Error("not a TrueType font");
  }

  const codePoints = new Set<number>();
  const tableCount = file.getUint16(4);

  for (let entry = 0; entry < tableCount; entry += 1) {
    const entryAt = TTF_HEADER_LENGTH + entry * TTF_TABLE_ENTRY_LENGTH;

    if (file.getUint32(entryAt) !== CMAP_TAG) {
      continue;
    }

    const offset = file.getUint32(entryAt + 8);

    const table = new DataView(
      bytes.buffer,
      bytes.byteOffset + offset,
      file.getUint32(entryAt + 12)
    );

    const subtableCount = table.getUint16(2);

    for (let subtable = 0; subtable < subtableCount; subtable += 1) {
      const at = table.getUint32(4 + subtable * 8 + 4);
      const format = table.getUint16(at);

      if (format === 4) {
        for (const codePoint of format4CodePoints(table, at)) {
          codePoints.add(codePoint);
        }
      } else if (format === 12) {
        for (const [first, last] of format12Segments(table, at)) {
          for (let codePoint = first; codePoint <= last; codePoint += 1) {
            codePoints.add(codePoint);
          }
        }
      }
    }
  }

  return codePoints;
};
