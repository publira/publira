"use client";

import { memo, useLayoutEffect, useRef } from "react";
import type { JSX } from "react";

import type { PageImage } from "../page-image";
import { atlasSize, puzzleTiles } from "../page-puzzle";
import type { PagePuzzle } from "../page-puzzle";

/**
 * How many pixels of its surroundings a tile is drawn with, past its right and
 * its bottom edge. The tile after it is drawn over them, so nothing shines
 * through where the edge between the two falls inside a pixel of the screen. It
 * is a half of the bleed the server cuts, which leaves the other half to the
 * filter that scales the atlas down.
 */
const MAX_OVERLAP = 4;

/**
 * The page, composed of the tiles of its atlas as the browser paints. The tiles
 * are laid out in whole pixels of the page and scaled together, because tiles
 * scaled one by one would each be rounded to the screen and no longer meet.
 */
const PuzzleDrawing = memo(
  ({ puzzle, url }: { puzzle: PagePuzzle; url: string }): JSX.Element => {
    const atlas = atlasSize(puzzle);
    const overlap = Math.min(puzzle.bleed, MAX_OVERLAP);

    return (
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 size-full overflow-visible"
        preserveAspectRatio="none"
        viewBox={`0 0 ${puzzle.width} ${puzzle.height}`}
      >
        {puzzleTiles(puzzle).map(({ atlasX, atlasY, height, width, x, y }) => {
          // The outermost tiles reach past the page on the other sides too,
          // where the box of the page cuts them off at a pixel of the screen.
          const left = x === 0 ? overlap : 0;
          const top = y === 0 ? overlap : 0;
          const drawnHeight = top + height + overlap;
          const drawnWidth = left + width + overlap;

          return (
            <svg
              aria-hidden="true"
              height={drawnHeight}
              key={`${x}-${y}`}
              viewBox={`${atlasX - left} ${atlasY - top} ${drawnWidth} ${drawnHeight}`}
              width={drawnWidth}
              x={x - left}
              y={y - top}
            >
              {/* A page can be translucent, and the strip two tiles share would
                  show it twice. Each tile therefore lies on the mat, and hides
                  what is beneath it. The opacity, which is too near 1 to be seen,
                  has the browser paint the mat and the tile as one before it cuts
                  them off at the edge, where the mat would show otherwise. */}
              <g className="opacity-[0.999]">
                <rect
                  className="fill-viewer-mat"
                  height={atlas.height}
                  width={atlas.width}
                />
                <image height={atlas.height} href={url} width={atlas.width} />
              </g>
            </svg>
          );
        })}
      </svg>
    );
  }
);

PuzzleDrawing.displayName = "PuzzleDrawing";

const WholeDrawing = ({
  pixels,
}: {
  pixels: HTMLImageElement | ImageBitmap;
}): JSX.Element => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const { height, width } = pixels;

    // A route that is shown again runs this before the page is read from the
    // store again, which let go of its pixels while the route was hidden.
    if (canvas === null || width === 0) {
      return;
    }

    canvas.height = height;
    canvas.width = width;
    canvas.getContext("2d")?.drawImage(pixels, 0, 0);
  }, [pixels]);

  return (
    <canvas
      aria-hidden="true"
      className="absolute inset-0 size-full"
      ref={canvasRef}
    />
  );
};

/** Draws what was delivered of a page over the whole of the box it is in. */
export const PageDrawing = ({ image }: { image: PageImage }): JSX.Element =>
  image.kind === "atlas" ? (
    <PuzzleDrawing puzzle={image.puzzle} url={image.url} />
  ) : (
    <WholeDrawing pixels={image.pixels} />
  );
