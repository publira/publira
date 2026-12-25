import { randomInt } from "node:crypto";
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
 * That eye-catch at a width drawn per run, because the conversion cache of an
 * earlier run on the same stack would answer without the service.
 */
const eyeCatchPath = storefrontPath(
  `/images/series/${seedSeriesImageId(1)}/square/600?w=${randomInt(100, 600)}`
);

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
