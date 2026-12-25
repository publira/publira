/** How much of an image a conversion kept, measured against its original. */

/** Pixels of 8 bits a channel, `channels` of them interleaved. */
export interface Raster {
  readonly channels: number;
  readonly data: Uint8Array;
  readonly height: number;
  readonly width: number;
}

const LANCZOS_LOBES = 3;

const lanczos = (x: number): number => {
  if (x === 0) {
    return 1;
  }

  if (Math.abs(x) >= LANCZOS_LOBES) {
    return 0;
  }

  const t = Math.PI * x;

  return (LANCZOS_LOBES * Math.sin(t) * Math.sin(t / LANCZOS_LOBES)) / (t * t);
};

interface Taps {
  readonly first: number;
  readonly weights: readonly number[];
}

/** The source samples each target sample is made of, and their weights. */
const taps = (source: number, target: number): Taps[] => {
  const scale = source / target;

  return Array.from({ length: target }, (_, index) => {
    const center = (index + 0.5) * scale;
    const first = Math.max(0, Math.floor(center - LANCZOS_LOBES * scale));
    const last = Math.min(source, Math.ceil(center + LANCZOS_LOBES * scale));

    const weights = Array.from({ length: last - first }, (_unused, offset) =>
      lanczos((first + offset + 0.5 - center) / scale)
    );

    const sum = weights.reduce((total, weight) => total + weight, 0);

    return { first, weights: weights.map((weight) => weight / sum) };
  });
};

/**
 * Scales an image down with a Lanczos-3 filter in floating point. Neither
 * converter's resize is the reference for the other this way: both use this
 * filter, each with shortcuts and rounding of its own.
 */
export const downscale = (
  image: Raster,
  width: number,
  height: number
): Raster => {
  if (width === image.width && height === image.height) {
    return image;
  }

  const { channels } = image;
  const rows = new Float64Array(width * image.height * channels);

  for (const [x, { first, weights }] of taps(image.width, width).entries()) {
    for (let y = 0; y < image.height; y += 1) {
      for (let channel = 0; channel < channels; channel += 1) {
        const start = (y * image.width + first) * channels + channel;
        let sum = 0;

        for (let tap = 0; tap < weights.length; tap += 1) {
          sum +=
            (image.data[start + tap * channels] ?? 0) * (weights[tap] ?? 0);
        }

        rows[(y * width + x) * channels + channel] = sum;
      }
    }
  }

  const stride = width * channels;
  const data = new Uint8Array(stride * height);

  for (const [y, { first, weights }] of taps(image.height, height).entries()) {
    for (let x = 0; x < stride; x += 1) {
      let sum = 0;

      for (let tap = 0; tap < weights.length; tap += 1) {
        sum += (rows[(first + tap) * stride + x] ?? 0) * (weights[tap] ?? 0);
      }

      data[y * stride + x] = Math.min(255, Math.max(0, Math.round(sum)));
    }
  }

  return { channels, data, height, width };
};

const luma = ({ channels, data, height, width }: Raster): Float64Array => {
  const plane = new Float64Array(width * height);

  for (let pixel = 0; pixel < plane.length; pixel += 1) {
    const start = pixel * channels;
    const red = data[start] ?? 0;
    plane[pixel] =
      channels < 3
        ? red
        : 0.299 * red +
          0.587 * (data[start + 1] ?? 0) +
          0.114 * (data[start + 2] ?? 0);
  }

  return plane;
};

const requireSameSize = (a: Raster, b: Raster): void => {
  if (
    a.width !== b.width ||
    a.height !== b.height ||
    a.channels !== b.channels
  ) {
    throw new Error(
      `cannot compare ${a.width}x${a.height}x${a.channels} with ${b.width}x${b.height}x${b.channels}`
    );
  }
};

const SSIM_WINDOW = 8;
const SSIM_STEP = 4;
const SSIM_C1 = (0.01 * 255) ** 2;
const SSIM_C2 = (0.03 * 255) ** 2;

/**
 * The mean structural similarity of two images' luma, 1 for the same image. It
 * is taken over windows of 8x8 pixels, the size at which a halftone or a pen
 * line that is lost shows.
 */
export const meanSsim = (a: Raster, b: Raster): number => {
  requireSameSize(a, b);
  const [ours, theirs] = [luma(a), luma(b)];
  const samples = SSIM_WINDOW * SSIM_WINDOW;
  let total = 0;
  let windows = 0;

  for (let top = 0; top + SSIM_WINDOW <= a.height; top += SSIM_STEP) {
    for (let left = 0; left + SSIM_WINDOW <= a.width; left += SSIM_STEP) {
      let [sumA, sumB, sumAA, sumBB, sumAB] = [0, 0, 0, 0, 0];

      for (let y = top; y < top + SSIM_WINDOW; y += 1) {
        for (let x = left; x < left + SSIM_WINDOW; x += 1) {
          const valueA = ours[y * a.width + x] ?? 0;
          const valueB = theirs[y * a.width + x] ?? 0;
          sumA += valueA;
          sumB += valueB;
          sumAA += valueA * valueA;
          sumBB += valueB * valueB;
          sumAB += valueA * valueB;
        }
      }

      const [meanA, meanB] = [sumA / samples, sumB / samples];
      const varianceA = sumAA / samples - meanA * meanA;
      const varianceB = sumBB / samples - meanB * meanB;
      const covariance = sumAB / samples - meanA * meanB;
      total +=
        ((2 * meanA * meanB + SSIM_C1) * (2 * covariance + SSIM_C2)) /
        ((meanA * meanA + meanB * meanB + SSIM_C1) *
          (varianceA + varianceB + SSIM_C2));
      windows += 1;
    }
  }

  return total / windows;
};

/** The peak signal-to-noise ratio over every channel, in dB. */
export const psnr = (a: Raster, b: Raster): number => {
  requireSameSize(a, b);
  let squares = 0;

  for (let index = 0; index < a.data.length; index += 1) {
    squares += ((a.data[index] ?? 0) - (b.data[index] ?? 0)) ** 2;
  }

  return 10 * Math.log10((255 * 255 * a.data.length) / squares);
};
