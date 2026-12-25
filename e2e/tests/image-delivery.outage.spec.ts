import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import {
  startImageProcessor,
  stopImageProcessor,
} from "../src/image-processor";
import { seedSeriesImageId } from "../src/scenarios/ranking";
import { storefrontPath } from "../src/urls";

/** The eye-catch `db/seeds/dev/060_images.sql` deals `Seed Series 001`. */
const original = readFileSync(
  path.join(
    import.meta.dirname,
    "../../db/seeds/objects/eye-catch/card-1-square-w600.jpg"
  )
);

/**
 * That eye-catch in a box no run asked for within the hour the conversion cache
 * keeps an image, since a cached image is answered without the service. The
 * height only tells the boxes apart: it is always above the width, which alone
 * decides the size of a square image, and the seconds it is made of come round
 * again after more than four hours.
 */
const uncachedEyeCatchPath = (): string => {
  const seconds = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);

  return storefrontPath(
    `/images/series/${seedSeriesImageId(1)}/square/600?w=300&h=${1000 + (seconds % 15_000)}`
  );
};

test.describe("image delivery while the image processing service is down", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(() => {
    stopImageProcessor();
  });

  test.afterAll(() => {
    startImageProcessor();
  });

  // One test, because "the failure was not cached" is only a claim about a URL
  // this test itself failed a moment ago.
  test("answers the stored original uncached, and converts it once the service is back", async ({
    request,
  }) => {
    const eyeCatchPath = uncachedEyeCatchPath();
    const headers = { accept: "image/webp" };

    const unconverted = await request.get(eyeCatchPath, { headers });

    expect(unconverted.status()).toBe(200);
    expect(unconverted.headers()).toMatchObject({
      "cache-control": "no-store",
      "content-type": "image/jpeg",
    });
    expect(original.equals(await unconverted.body())).toBe(true);

    startImageProcessor();

    const converted = await request.get(eyeCatchPath, { headers });

    expect(converted.status()).toBe(200);
    expect(converted.headers()).toMatchObject({
      "cache-control": "public, max-age=3600",
      "content-type": "image/webp",
    });
  });
});
