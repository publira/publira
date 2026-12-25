#!/usr/bin/env node
/**
 * Compares the image processing service with image delivery through Manael, as
 * `publira server` answers a cache miss: the same originals, converted with the
 * same transforms on the same CPUs.
 *
 *   pnpm bench:image-delivery <image>... [--widths 640,1200] [--cpus 4]
 *     [--rounds 20] [--renditions <dir>]
 *
 * The images are JPEG and PNG files of whoever runs it, since what a converter
 * makes of one kind of picture says little about another. Each is converted at
 * every width below its own, and at its own, which takes no resize.
 *
 * `--renditions` keeps what both made, for a look at it. `--no-build` measures
 * the images a run before this one left.
 *
 * Each converter runs from its release image, so what is measured is the codecs
 * a release carries rather than those of this machine. The server's image runs
 * `TestServeImageDelivery` of `server/internal/imageserver`, which delivers
 * without the database and the object store `publira server` needs.
 */
/* oxlint-disable no-await-in-loop -- a measurement runs alone, after the one before it */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, cpus } from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import sharp from "sharp";
import type { Sharp } from "sharp";

import { downscale, meanSsim, psnr } from "./image-quality.ts";
import type { Raster } from "./image-quality.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const BUILD = `${ROOT}image-server/target/benchmark`;
const ORIGINALS = `${BUILD}/originals`;

// Tags of their own, so that a benchmark does not replace the images another
// worktree built.
const SERVER_IMAGE = "publira/publira:benchmark";
const SERVER_BUILDER = "publira/publira:benchmark-builder";
const SERVICE_IMAGE = "publira/image-processor:benchmark";

interface Conversion {
  readonly format: "avif" | "webp";
  readonly original: string;
  readonly width: number;
}

const { positionals, values: options } = parseArgs({
  allowNegative: true,
  allowPositionals: true,
  options: {
    build: { default: true, type: "boolean" },
    cpus: {
      default: String(Math.min(4, availableParallelism())),
      type: "string",
    },
    renditions: { type: "string" },
    rounds: { default: "20", type: "string" },
    widths: { default: "640,1200", type: "string" },
  },
});

// A relative path is the caller's, who runs the command at the repository's
// root, while Turborepo starts this in its package's directory.
const images = positionals.map((image) => path.resolve(ROOT, image));

const renditionsPath =
  options.renditions && path.resolve(ROOT, options.renditions);

const cpuCount = Number(options.cpus);
const rounds = Number(options.rounds);
const widths = options.widths.split(",").map(Number);

if (images.length === 0) {
  throw new Error("name the JPEG or PNG images to convert");
}

/**
 * Copies `image` to where the converters read it, and returns what the web apps
 * ask for of it: `w` alone, since nothing that builds these URLs names a height
 * or a quality, and AVIF of a JPEG, which image delivery makes of no other.
 */
const conversionsOf = async (
  image: string,
  index: number
): Promise<Conversion[]> => {
  const {
    format,
    height,
    orientation = 1,
    width,
  } = await sharp(image).metadata();

  if (format !== "jpeg" && format !== "png") {
    throw new Error(`${image} is neither a JPEG nor a PNG`);
  }

  const name = path.parse(image).name.replaceAll(/[^\w-]/gu, "_");
  const original = `${index + 1}-${name}.${format === "jpeg" ? "jpg" : "png"}`;
  copyFileSync(image, `${ORIGINALS}/${original}`);

  const own = orientation > 4 ? height : width;

  const formats =
    format === "jpeg" ? (["avif", "webp"] as const) : (["webp"] as const);

  const asked = [...widths.filter((narrower) => narrower < own), own];

  return formats.flatMap((to) =>
    asked.map((side) => ({ original, format: to, width: side }))
  );
};

rmSync(ORIGINALS, { force: true, recursive: true });

mkdirSync(ORIGINALS, { recursive: true });

const conversionsByImage = await Promise.all(images.map(conversionsOf));
const conversions: readonly Conversion[] = conversionsByImage.flat();

const command = (name: string, ...args: string[]): string => {
  const { error, status, stderr, stdout } = spawnSync(name, args, {
    cwd: ROOT,
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
  });

  if (error || status !== 0) {
    throw new Error(`${name} ${args.join(" ")} failed: ${error ?? stderr}`);
  }

  return stdout.trim();
};

const docker = (...args: string[]): string => command("docker", ...args);

const buildImage = (role: string, tag: string, ...args: string[]): void => {
  docker(
    "build",
    `--file=infra/docker/${role}/Dockerfile`,
    `--tag=${tag}`,
    ...args,
    "."
  );
};

const buildConverters = (): void => {
  buildImage("server", SERVER_IMAGE);
  buildImage("server", SERVER_BUILDER, "--target=builder");
  buildImage("image-processor", SERVICE_IMAGE);
  docker(
    "run",
    "--rm",
    `--volume=${BUILD}:/benchmark`,
    SERVER_BUILDER,
    ..."go test -c -o /benchmark/image-delivery.test ./internal/imageserver".split(
      " "
    )
  );
};

const originalOf = ({ original }: Conversion): Buffer<ArrayBuffer> =>
  readFileSync(`${ORIGINALS}/${original}`);

/** A converter running in a container of its own. */
interface Converter {
  readonly convert: (conversion: Conversion) => Promise<Buffer>;
  /** The most memory its process has held, in MiB. */
  readonly peakMemory: () => number;
  readonly stop: () => void;
}

const untilReady = async (url: string, id: string): Promise<void> => {
  const deadline = performance.now() + 30_000;

  while (performance.now() < deadline) {
    try {
      const response = await fetch(`${url}/readyz`);

      if (response.ok) {
        return;
      }
    } catch {
      // Not listening yet.
    }

    await setTimeout(50);
  }

  throw new Error(`a converter did not become ready:\n${docker("logs", id)}`);
};

const start = async (
  port: number,
  args: readonly string[],
  request: (url: string, conversion: Conversion) => Promise<Response>,
  read: (body: Buffer<ArrayBuffer>) => Buffer
): Promise<Converter> => {
  const id = docker(
    "run",
    "--detach",
    `--cpuset-cpus=0-${cpuCount - 1}`,
    `--publish=127.0.0.1::${port}`,
    ...args
  );

  const url = `http://${docker("port", id, String(port))}`;
  await untilReady(url, id);

  return {
    convert: async (conversion) => {
      const response = await request(url, conversion);
      const body = Buffer.from(await response.arrayBuffer());

      if (!response.ok) {
        throw new Error(`${response.status}: ${body.toString()}`);
      }

      return read(body);
    },
    // Read from a container beside it: the service's image has no program that
    // reads a file.
    peakMemory: () => {
      const status = docker(
        "run",
        "--rm",
        "--user=0",
        `--pid=container:${id}`,
        "--entrypoint=cat",
        SERVER_IMAGE,
        "/proc/1/status"
      );

      return (
        Number(/^VmHWM:\s+(?<peak>\d+) kB$/mu.exec(status)?.groups?.peak) / 1024
      );
    },
    stop: () => {
      docker("rm", "--force", id);
    },
  };
};

const startServer = (): Promise<Converter> =>
  start(
    8000,
    [
      "--env=PUBLIRA_TEST_IMAGE_DELIVERY_ADDR=0.0.0.0:8000",
      "--env=PUBLIRA_TEST_IMAGE_DELIVERY_ORIGINALS=/originals",
      `--volume=${ORIGINALS}:/originals:ro`,
      `--volume=${BUILD}:/benchmark:ro`,
      "--entrypoint=/benchmark/image-delivery.test",
      SERVER_IMAGE,
      "-test.run=^TestServeImageDelivery$",
      "-test.timeout=0",
    ],
    (url, { format, original, width }) =>
      fetch(`${url}/images/${original}?w=${width}`, {
        headers: { accept: `image/${format}` },
      }),
    (body) => body
  );

const varint = (value: number): number[] =>
  value < 0x80
    ? [value]
    : [(value % 0x80) + 0x80, ...varint(Math.floor(value / 0x80))];

/** A `ConvertImageRequest` of `proto/publira/image/v1/converter.proto`. */
const encodeRequest = (conversion: Conversion): Buffer<ArrayBuffer> => {
  const original = originalOf(conversion);

  const contentType = Buffer.from(
    conversion.original.endsWith(".png") ? "image/png" : "image/jpeg"
  );

  return Buffer.concat([
    Buffer.from([0x0a, ...varint(original.length)]),
    original,
    Buffer.from([0x12, ...varint(contentType.length)]),
    contentType,
    Buffer.from([0x18, conversion.format === "avif" ? 2 : 1]),
    Buffer.from([0x20, ...varint(conversion.width)]),
  ]);
};

/** The image of a `ConvertImageResponse`, its first field. */
const decodeResponse = (body: Buffer): Buffer => {
  let length = 0;
  let offset = 1;

  for (let shift = 0; ; shift += 7) {
    const byte = body[offset] ?? 0;
    offset += 1;
    length += (byte % 0x80) * 2 ** shift;

    if (byte < 0x80) {
      return body.subarray(offset, offset + length);
    }
  }
};

const startService = (concurrency = cpuCount): Promise<Converter> =>
  start(
    8090,
    [`--env=PUBLIRA_IMAGE_PROCESSOR_CONCURRENCY=${concurrency}`, SERVICE_IMAGE],
    (url, conversion) =>
      fetch(`${url}/publira.image.v1.ImageConverterService/ConvertImage`, {
        body: encodeRequest(conversion),
        headers: { "content-type": "application/proto" },
        method: "POST",
      }),
    decodeResponse
  );

const CONVERTERS = [
  { name: "Manael", start: startServer },
  { name: "Service", start: () => startService() },
] as const;

type Pair<T> = readonly [manael: T, service: T];

/** What `measure` makes of each converter, one after the other. */
const each = async <T>(
  measure: (converter: Converter) => Promise<T>
): Promise<Pair<T>> => {
  const alone = async (index: 0 | 1): Promise<T> => {
    const converter = await CONVERTERS[index].start();

    try {
      return await measure(converter);
    } finally {
      converter.stop();
    }
  };

  return [await alone(0), await alone(1)];
};

const quantile = (samples: readonly number[], q: number): number => {
  const sorted = samples.toSorted((a, b) => a - b);

  return sorted[Math.ceil(q * sorted.length) - 1] ?? Number.NaN;
};

/** The pixels a reader sees on a white page. */
const decode = async (image: Sharp): Promise<Raster> => {
  const { data, info } = await image
    .toColourspace("srgb")
    .flatten({ background: "white" })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { channels, height, width } = info;

  return { channels, data, height, width };
};

const timed = async (
  converter: Converter,
  conversion: Conversion
): Promise<{ bytes: Buffer; milliseconds: number }> => {
  const started = performance.now();
  const bytes = await converter.convert(conversion);

  return { bytes, milliseconds: performance.now() - started };
};

const nameOf = ({ format, original, width }: Conversion): string =>
  `${original} ${width}w ${format}`;

const percent = (from: number, to: number): string => {
  const change = Math.round((to / from - 1) * 100);

  return `${change > 0 ? "+" : ""}${change}%`;
};

const compared = ([from, to]: Pair<number>, digits = 0): string =>
  `${from.toFixed(digits)} → ${to.toFixed(digits)} (${percent(from, to)})`;

const map = <T, U>([a, b]: Pair<T>, transform: (value: T) => U): Pair<U> => [
  transform(a),
  transform(b),
];

/**
 * One conversion at a time, the converters taking turns, so that whatever else
 * the machine does falls on both alike.
 */
const measureLatency = async (
  converters: Pair<Converter>,
  conversion: Conversion
): Promise<string[]> => {
  const samples: Pair<number[]> = [[], []];

  // The first conversion of each loads what the codecs load once.
  const renditions: Pair<Buffer> = [
    await converters[0].convert(conversion),
    await converters[1].convert(conversion),
  ];

  for (let round = 0; round < rounds; round += 1) {
    for (const index of [0, 1] as const) {
      const { milliseconds } = await timed(converters[index], conversion);
      samples[index].push(milliseconds);
    }
  }

  if (renditionsPath) {
    for (const [index, bytes] of renditions.entries()) {
      const file = `${nameOf(conversion).replaceAll(" ", "-")}`.replace(
        `-${conversion.format}`,
        `.${CONVERTERS[index]?.name.toLowerCase()}.${conversion.format}`
      );

      writeFileSync(`${renditionsPath}/${file}`, bytes);
    }
  }

  const original = await decode(sharp(originalOf(conversion)).autoOrient());

  // Each beside the original at its own size: Manael turns an AVIF of an
  // original that records an orientation twice.
  const judged = async (bytes: Buffer): Promise<[Raster, Raster]> => {
    const rendition = await decode(sharp(bytes));

    return [downscale(original, rendition.width, rendition.height), rendition];
  };

  const pairs: Pair<[Raster, Raster]> = [
    await judged(renditions[0]),
    await judged(renditions[1]),
  ];

  const ssim = map(pairs, (pair) => meanSsim(...pair));
  const signal = map(pairs, (pair) => psnr(...pair));

  return [
    nameOf(conversion),
    compared(map(samples, (values) => quantile(values, 0.5))),
    compared(map(samples, (values) => quantile(values, 0.95))),
    compared(map(renditions, (bytes) => bytes.length / 1024)),
    `${ssim[0].toFixed(4)} → ${ssim[1].toFixed(4)}`,
    `${signal[0].toFixed(1)} → ${signal[1].toFixed(1)}`,
  ];
};

interface Throughput {
  readonly latency: readonly number[];
  readonly memory: number;
  readonly perSecond: number;
}

/** Every conversion in turn, `clients` of them at any time. */
const measureThroughput = async (
  converter: Converter,
  clients: number
): Promise<Throughput> => {
  // Enough that every client is busy for most of the time.
  const passes = Math.max(rounds / 2, (3 * clients) / conversions.length);

  const queue = Array.from(
    { length: Math.ceil(passes) },
    () => conversions
  ).flat();

  const total = queue.length;
  const latency: number[] = [];
  const started = performance.now();
  await Promise.all(
    Array.from({ length: clients }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { milliseconds } = await timed(converter, next);
        latency.push(milliseconds);
      }
    })
  );
  const seconds = (performance.now() - started) / 1000;

  return {
    latency,
    memory: converter.peakMemory(),
    perSecond: total / seconds,
  };
};

const table = (header: string[], rows: string[][]): void => {
  const lines = [header, header.map(() => "---"), ...rows];
  const drawn = lines.map((row) => `| ${row.join(" | ")} |`);
  console.log(`${drawn.join("\n")}\n`);
};

if (options.build) {
  buildConverters();
}

if (renditionsPath) {
  mkdirSync(renditionsPath, { recursive: true });
}

console.log(
  `linux/${process.arch}, ${cpus()[0]?.model.trim() || "unknown CPU"}, ${cpuCount} CPUs, ${rounds} rounds. Each cell is Manael → the service.\n`
);

const latencies: string[][] = [];
const converters: Pair<Converter> = [await startServer(), await startService()];

try {
  for (const conversion of conversions) {
    latencies.push(await measureLatency(converters, conversion));
  }
} finally {
  for (const converter of converters) {
    converter.stop();
  }
}

table(
  ["One at a time", "Median ms", "p95 ms", "KiB", "SSIM", "PSNR dB"],
  latencies
);

const memory: string[][] = [];

for (const conversion of conversions) {
  const results = await each(async (converter) => {
    const { milliseconds } = await timed(converter, conversion);

    return { memory: converter.peakMemory(), milliseconds };
  });

  memory.push([
    nameOf(conversion),
    compared(map(results, ({ milliseconds }) => milliseconds)),
    compared(map(results, (result) => result.memory)),
  ]);
}

table(["One conversion in a new process", "ms", "Peak RSS MiB"], memory);

const loads: string[][] = [];

for (const clients of [cpuCount, cpuCount * 2]) {
  const results = await each((converter) =>
    measureThroughput(converter, clients)
  );

  loads.push([
    String(clients),
    compared(
      map(results, ({ perSecond }) => perSecond),
      1
    ),
    compared(map(results, ({ latency }) => quantile(latency, 0.5))),
    compared(map(results, ({ latency }) => quantile(latency, 0.95))),
    compared(map(results, (result) => result.memory)),
  ]);
}

table(
  [
    "Clients, every conversion in turn",
    "Conversions/s",
    "Median ms",
    "p95 ms",
    "Peak RSS MiB",
  ],
  loads
);

/** The places `PUBLIRA_IMAGE_PROCESSOR_QUEUE_DEPTH` leaves beyond the running. */
const QUEUE_DEPTH = 32;

// What the service's own defaults cost: another concurrency on the same CPUs,
// and a queue that is full.
const settings: string[][] = [];

for (const [concurrency, clients] of [
  [Math.max(1, Math.floor(cpuCount / 2)), cpuCount * 2],
  [cpuCount, cpuCount * 2],
  [cpuCount * 2, cpuCount * 2],
  [cpuCount, cpuCount + QUEUE_DEPTH],
] as const) {
  const converter = await startService(concurrency);

  try {
    const result = await measureThroughput(converter, clients);
    settings.push([
      String(concurrency),
      String(clients),
      result.perSecond.toFixed(1),
      quantile(result.latency, 0.5).toFixed(0),
      quantile(result.latency, 0.95).toFixed(0),
      quantile(result.latency, 1).toFixed(0),
      result.memory.toFixed(0),
    ]);
  } finally {
    converter.stop();
  }
}

table(
  [
    "Service `CONCURRENCY`",
    "Clients",
    "Conversions/s",
    "Median ms",
    "p95 ms",
    "Longest ms",
    "Peak RSS MiB",
  ],
  settings
);
