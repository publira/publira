import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { downscale, meanSsim, psnr } from "./image-quality.ts";
import type { Raster } from "./image-quality.ts";

const image = (
  width: number,
  height: number,
  value: (x: number, y: number) => number
): Raster => ({
  channels: 1,
  data: Uint8Array.from({ length: width * height }, (_, index) =>
    value(index % width, Math.floor(index / width))
  ),
  height,
  width,
});

describe("downscale", () => {
  it("keeps an image that has the size already", () => {
    const original = image(8, 8, (x) => x);
    assert.equal(downscale(original, 8, 8), original);
  });

  it("keeps a flat image flat up to its edges", () => {
    const { data } = downscale(
      image(37, 23, () => 200),
      11,
      7
    );

    assert.deepEqual(new Set(data), new Set([200]));
  });

  it("averages a pattern finer than the target", () => {
    const checks = image(64, 64, (x, y) => ((x + y) % 2) * 255);
    const { data } = downscale(checks, 16, 16);
    // Away from the edges, where the filter is cut off.
    assert.ok(Math.abs((data[8 * 16 + 8] ?? 0) - 127.5) <= 1);
  });
});

describe("meanSsim", () => {
  const dots = image(32, 32, (x, y) => (x % 4 < 2 && y % 4 < 2 ? 0 : 255));

  it("is 1 for the same image", () => {
    assert.equal(meanSsim(dots, dots), 1);
  });

  it("falls when a halftone is smeared into a flat gray", () => {
    assert.ok(
      meanSsim(
        dots,
        image(32, 32, () => 191)
      ) < 0.1
    );
  });

  it("refuses images of different sizes", () => {
    assert.throws(
      () =>
        meanSsim(
          dots,
          image(32, 31, () => 0)
        ),
      /cannot compare/u
    );
  });
});

describe("psnr", () => {
  it("is measured from the mean squared error", () => {
    const black = image(4, 4, () => 0);
    assert.equal(psnr(black, black), Number.POSITIVE_INFINITY);
    assert.ok(
      Math.abs(
        psnr(
          black,
          image(4, 4, () => 255)
        )
      ) < 1e-9
    );
    assert.ok(
      Math.abs(
        psnr(
          black,
          image(4, 4, () => 1)
        ) - 48.13
      ) < 0.01
    );
  });
});
