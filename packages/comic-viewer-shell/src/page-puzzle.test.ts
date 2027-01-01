import { describe, expect, it } from "vitest";

import contract from "../../../crates/image-codec/fixtures/puzzle/contract.json" with { type: "json" };
import {
  atlasSize,
  isPuzzleUrl,
  parsePagePuzzle,
  puzzleTiles,
} from "./page-puzzle";

describe("isPuzzleUrl", () => {
  it.each([
    ["/images/episodes/1?puzzle=1&t=a", true],
    ["https://images.example.test/images/episodes/1?puzzle=1", true],
    ["/images/episodes/1?t=puzzle", false],
    ["https://", false],
  ])("reads %s as %s", (url, expected) => {
    expect(isPuzzleUrl(url)).toBe(expected);
  });
});

describe("parsePagePuzzle", () => {
  it.each(contract.layouts)(
    "places the tiles of $name as the contract does",
    ({ atlasHeight, atlasWidth, header, height, tiles, width }) => {
      const puzzle = parsePagePuzzle(header);

      expect(puzzle).toMatchObject({ height, width });
      expect(atlasSize(puzzle)).toEqual({
        height: atlasHeight,
        width: atlasWidth,
      });
      expect(puzzleTiles(puzzle)).toEqual(tiles);
    }
  );

  it.each(contract.invalid)("refuses a header with $reason", ({ header }) => {
    expect(() => parsePagePuzzle(header)).toThrow("image puzzle");
  });

  it.each([
    "v1;w=040;h=20;tile=16;bleed=8;columns=3;slots=1,2,3,4,5,0",
    "v1;w=40;h=20;tile=16;bleed=8;columns=3;slots=1,2,3,4,5,",
    "v1;w=40;h=20;tile=16;bleed=8;columns=3;slots=1,2,3,4,5,00",
  ])(
    "refuses a number that is not written as the server writes it: %s",
    (header) => {
      expect(() => parsePagePuzzle(header)).toThrow("image puzzle");
    }
  );
});
