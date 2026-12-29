import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";

import { decompress } from "woff2-encoder";

import { ttfCodePoints } from "./lib/ttf-character-map.ts";

// ImageResponse cannot read Fontsource v6's WOFF2 files. Convert them once
// before bundling and keep the decoder out of the standalone server.
const output = new URL("card-fonts/", import.meta.url);

const prepareSubset = async (directory, file) => {
  const name = file.replace("-700-normal", "").replace(".woff2", "");
  const bytes = await decompress(await readFile(new URL(file, directory)));

  await writeFile(new URL(`${name}.ttf`, output), bytes);

  return [name, [...ttfCodePoints(bytes)]];
};

const prepareFamily = async (family) => {
  const directory = new URL(
    "files/",
    import.meta.resolve(`@fontsource/${family}/700.css`)
  );

  const entries = await readdir(directory);

  const files = entries.filter((file) =>
    /-700-normal(?:-\d+)?\.woff2$/u.test(file)
  );

  if (!files.length) {
    throw new Error(`Missing bold subsets for ${family}`);
  }

  // Several subsets include spaces and punctuation. Prefer the small Latin
  // subset so an ASCII title needs only one face.
  const latin = `${family}-latin-700-normal.woff2`;

  const ordered = files.toSorted(
    (a, b) => Number(b === latin) - Number(a === latin)
  );

  const coverage = [];

  for (const file of ordered) {
    // Limit concurrent reads and writes to one subset per family.
    // oxlint-disable-next-line no-await-in-loop
    coverage.push(await prepareSubset(directory, file));
  }

  return [family, Object.fromEntries(coverage)];
};

await mkdir(output, { recursive: true });

const families = [
  "noto-sans",
  "noto-sans-jp",
  "noto-sans-kr",
  "noto-sans-sc",
  "noto-sans-tc",
];

const index = await Promise.all(families.map(prepareFamily));

await writeFile(
  new URL("index.json", output),
  JSON.stringify(Object.fromEntries(index))
);
