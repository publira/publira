#!/usr/bin/env node
/**
 * Measures the image processing service at the conversions `publira server` asks
 * it for on a cache miss.
 *
 *   pnpm bench:image-delivery <image>... [--widths 640,1200] [--cpus 4]
 *     [--rounds 20] [--avif-qualities 50,60] [--renditions <dir>]
 *
 * The images are JPEG and PNG files of whoever runs it, since what the service
 * makes of one kind of picture says little about another. Each is converted at
 * every width below its own, and at its own, which takes no resize.
 *
 * `--avif-qualities` makes an AVIF at each of the qualities named, rather than at
 * the service's default alone, to choose that default by.
 *
 * `--renditions` keeps what it made, for a look at it. `--no-build` measures the
 * image a run before this one left.
 *
 * The service runs from its release image, so what is measured is the codecs a
 * release carries rather than those of this machine.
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
const BUILD = `${ROOT}target/benchmark`;
const ORIGINALS = `${BUILD}/originals`;

// Tags of their own, so that a benchmark does not replace the images another
// worktree built.
const SERVICE_IMAGE = "publira/image-processor:benchmark";
const SERVICE_BUILDER = "publira/image-processor:benchmark-builder";

interface Conversion {
  readonly format: "avif" | "webp";
  readonly original: string;
  /** From 1 to 100, or the service's default for the original and the format. */
  readonly quality?: number;
  readonly width: number;
}

const { positionals, values: options } = parseArgs({
  allowNegative: true,
  allowPositionals: true,
  options: {
    "avif-qualities": { type: "string" },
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

const avifQualities = options["avif-qualities"]?.split(",").map(Number) ?? [
  undefined,
];

if (images.length === 0) {
  throw new Error("name the JPEG or PNG images to convert");
}

/**
 * Copies `image` to where the benchmark reads it, and returns what the web apps
 * ask for of it: `w` alone, since nothing that builds these URLs names a height
 * or a quality.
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

  const asked = [...widths.filter((narrower) => narrower < own), own];

  return [
    ...avifQualities.flatMap((quality) =>
      asked.map((side) => ({
        original,
        quality,
        format: "avif" as const,
        width: side,
      }))
    ),
    ...asked.map((side) => ({
      original,
      format: "webp" as const,
      width: side,
    })),
  ];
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

const buildImage = (tag: string, ...args: string[]): void => {
  docker(
    "build",
    "--file=infra/docker/image-processor/Dockerfile",
    `--tag=${tag}`,
    ...args,
    "."
  );
};

const originalOf = ({ original }: Conversion): Buffer<ArrayBuffer> =>
  readFileSync(`${ORIGINALS}/${original}`);

/** The service running in a container of its own. */
interface Service {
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

  throw new Error(`the service did not become ready:\n${docker("logs", id)}`);
};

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
    Buffer.from([0x30, ...varint(conversion.quality ?? 0)]),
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

const startService = async (concurrency = cpuCount): Promise<Service> => {
  const id = docker(
    "run",
    "--detach",
    `--cpuset-cpus=0-${cpuCount - 1}`,
    "--publish=127.0.0.1::8090",
    `--env=PUBLIRA_IMAGE_PROCESSOR_CONCURRENCY=${concurrency}`,
    SERVICE_IMAGE
  );

  const url = `http://${docker("port", id, "8090")}`;
  await untilReady(url, id);

  return {
    convert: async (conversion) => {
      const response = await fetch(
        `${url}/publira.image.v1.ImageConverterService/ConvertImage`,
        {
          body: encodeRequest(conversion),
          headers: { "content-type": "application/proto" },
          method: "POST",
        }
      );

      const body = Buffer.from(await response.arrayBuffer());

      if (!response.ok) {
        throw new Error(`${response.status}: ${body.toString()}`);
      }

      return decodeResponse(body);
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
        SERVICE_BUILDER,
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

/** What `measure` makes of a service started for it alone. */
const alone = async <T>(
  measure: (service: Service) => Promise<T>,
  concurrency?: number
): Promise<T> => {
  const service = await startService(concurrency);

  try {
    return await measure(service);
  } finally {
    service.stop();
  }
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
  service: Service,
  conversion: Conversion
): Promise<{ bytes: Buffer; milliseconds: number }> => {
  const started = performance.now();
  const bytes = await service.convert(conversion);

  return { bytes, milliseconds: performance.now() - started };
};

const nameOf = ({ format, original, quality, width }: Conversion): string =>
  [original, `${width}w`, quality ? `q${quality}` : "", format]
    .filter(Boolean)
    .join(" ");

/** One conversion at a time. */
const measureLatency = async (
  service: Service,
  conversion: Conversion
): Promise<string[]> => {
  const samples: number[] = [];

  // The first conversion loads what the codecs load once.
  const bytes = await service.convert(conversion);

  for (let round = 0; round < rounds; round += 1) {
    const { milliseconds } = await timed(service, conversion);
    samples.push(milliseconds);
  }

  if (renditionsPath) {
    const file = nameOf(conversion)
      .replaceAll(" ", "-")
      .replace(`-${conversion.format}`, `.${conversion.format}`);

    writeFileSync(`${renditionsPath}/${file}`, bytes);
  }

  const original = await decode(sharp(originalOf(conversion)).autoOrient());
  const rendition = await decode(sharp(bytes));

  const pair = [
    downscale(original, rendition.width, rendition.height),
    rendition,
  ] as const;

  return [
    nameOf(conversion),
    quantile(samples, 0.5).toFixed(0),
    quantile(samples, 0.95).toFixed(0),
    (bytes.length / 1024).toFixed(0),
    meanSsim(...pair).toFixed(4),
    psnr(...pair).toFixed(1),
  ];
};

interface Throughput {
  readonly latency: readonly number[];
  readonly memory: number;
  readonly perSecond: number;
}

/** Every conversion in turn, `clients` of them at any time. */
const measureThroughput = async (
  service: Service,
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
        const { milliseconds } = await timed(service, next);
        latency.push(milliseconds);
      }
    })
  );
  const seconds = (performance.now() - started) / 1000;

  return {
    latency,
    memory: service.peakMemory(),
    perSecond: total / seconds,
  };
};

const table = (header: string[], rows: string[][]): void => {
  const lines = [header, header.map(() => "---"), ...rows];
  const drawn = lines.map((row) => `| ${row.join(" | ")} |`);
  console.log(`${drawn.join("\n")}\n`);
};

if (options.build) {
  buildImage(SERVICE_IMAGE);
  buildImage(SERVICE_BUILDER, "--target=builder");
}

if (renditionsPath) {
  mkdirSync(renditionsPath, { recursive: true });
}

console.log(
  `linux/${process.arch}, ${cpus()[0]?.model.trim() || "unknown CPU"}, ${cpuCount} CPUs, ${rounds} rounds.\n`
);

const latencies = await alone(async (service) => {
  const rows: string[][] = [];

  for (const conversion of conversions) {
    rows.push(await measureLatency(service, conversion));
  }

  return rows;
});

table(
  ["One at a time", "Median ms", "p95 ms", "KiB", "SSIM", "PSNR dB"],
  latencies
);

const memory: string[][] = [];

for (const conversion of conversions) {
  memory.push(
    await alone(async (service) => {
      const { milliseconds } = await timed(service, conversion);

      return [
        nameOf(conversion),
        milliseconds.toFixed(0),
        service.peakMemory().toFixed(0),
      ];
    })
  );
}

table(["One conversion in a new process", "ms", "Peak RSS MiB"], memory);

/** The places `PUBLIRA_IMAGE_PROCESSOR_QUEUE_DEPTH` leaves beyond the running. */
const QUEUE_DEPTH = 32;

// What the defaults cost under load, every conversion in turn: as many clients as
// CPUs and more, another concurrency on the same CPUs, and a queue that is full.
const settings: string[][] = [];

for (const [concurrency, clients] of [
  [cpuCount, cpuCount],
  [Math.max(1, Math.floor(cpuCount / 2)), cpuCount * 2],
  [cpuCount, cpuCount * 2],
  [cpuCount * 2, cpuCount * 2],
  [cpuCount, cpuCount + QUEUE_DEPTH],
] as const) {
  const result = await alone(
    (service) => measureThroughput(service, clients),
    concurrency
  );

  settings.push([
    String(concurrency),
    String(clients),
    result.perSecond.toFixed(1),
    quantile(result.latency, 0.5).toFixed(0),
    quantile(result.latency, 0.95).toFixed(0),
    quantile(result.latency, 1).toFixed(0),
    result.memory.toFixed(0),
  ]);
}

table(
  [
    "`CONCURRENCY`",
    "Clients",
    "Conversions/s",
    "Median ms",
    "p95 ms",
    "Longest ms",
    "Peak RSS MiB",
  ],
  settings
);
