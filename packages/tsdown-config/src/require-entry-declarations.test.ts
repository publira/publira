import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { build } from "tsdown";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { requireEntryDeclarations } from "./require-entry-declarations.ts";

const chunk = (
  name: string,
  fileName: string,
  facadeModuleId: string | null,
  isEntry = true
) => ({
  facadeModuleId,
  fileName,
  isEntry,
  name,
  type: "chunk" as const,
});

/** Runs the hook; it throws the message it failed the build with. */
const run = (
  outputs: (ReturnType<typeof chunk> | { type: "asset" })[]
): void => {
  requireEntryDeclarations().generateBundle.call(
    {
      error: (message: string): never => {
        throw new Error(message);
      },
    },
    {},
    Object.fromEntries(outputs.map((output, index) => [String(index), output]))
  );
};

interface EmittedChunk {
  id: string;
  name?: string;
  type: "chunk";
}

/**
 * Starts the build with `input`, resolving each source through `resolve`, then
 * transforms the modules `ids`; returns the chunks the plugin emitted.
 */
const emitDeclarations = async (
  input: string[] | Record<string, string>,
  resolve: (source: string) => string | null,
  ids: string[]
): Promise<EmittedChunk[]> => {
  const plugin = requireEntryDeclarations();
  const emitted: EmittedChunk[] = [];

  await plugin.buildStart.call(
    {
      resolve: (source) => {
        const id = resolve(source);

        return Promise.resolve(id === null ? null : { id });
      },
    },
    { input }
  );

  for (const id of ids) {
    plugin.transform.call(
      {
        emitFile: (file: EmittedChunk) => {
          emitted.push(file);

          return "";
        },
      },
      "",
      id
    );
  }

  return emitted;
};

describe("requireEntryDeclarations", () => {
  it("emits the declaration chunk of every TypeScript entry it resolves", async () => {
    await expect(
      emitDeclarations(
        {
          index: "src/index.ts",
          "public/client": "src/public/client.ts",
          styles: "src/styles.css",
          types: "src/types.d.ts",
          worker: "src/worker.js",
        },
        (source) => (source.startsWith("./") ? null : `/pkg/${source}`),
        [
          "/pkg/src/index.ts",
          "/pkg/src/public/client.ts",
          "/pkg/src/shared.ts",
          "/pkg/src/styles.css",
          "/pkg/src/types.d.ts",
          "/pkg/src/worker.js",
        ]
      )
    ).resolves.toEqual([
      { id: "/pkg/src/index.d.ts", name: "index.d", type: "chunk" },
      {
        id: "/pkg/src/public/client.d.ts",
        name: "public/client.d",
        type: "chunk",
      },
    ]);
  });

  it("keeps the declaration extension a module format implies, and leaves an unnamed entry unnamed", async () => {
    await expect(
      emitDeclarations(
        ["src/a.mts", "src/b.cts", "src/c.tsx"],
        (source) =>
          source.startsWith("./") ? `/pkg/${source.slice(2)}` : null,
        ["/pkg/src/a.mts", "/pkg/src/b.cts", "/pkg/src/c.tsx"]
      )
    ).resolves.toEqual([
      { id: "/pkg/src/a.d.mts", name: undefined, type: "chunk" },
      { id: "/pkg/src/b.d.cts", name: undefined, type: "chunk" },
      { id: "/pkg/src/c.d.ts", name: undefined, type: "chunk" },
    ]);
  });

  it("passes when every entry has its declaration", () => {
    expect(() =>
      run([
        chunk("index", "index.mjs", "/pkg/src/index.ts"),
        chunk("index.d", "index.d.mts", "/pkg/src/index.d.ts"),
        chunk(
          "public/client",
          "public/client.mjs",
          "/pkg/src/public/client.ts"
        ),
        chunk(
          "public/client.d",
          "public/client.d.mts",
          "/pkg/src/public/client.d.ts"
        ),
        { type: "asset" },
      ])
    ).not.toThrow();
  });

  it("fails the build when an entry's declaration is missing", () => {
    expect(() =>
      run([
        chunk("index", "index.mjs", "/pkg/src/index.ts"),
        chunk("index.d", "index.d.mts", "/pkg/src/index.d.ts"),
        chunk(
          "public/client",
          "public/client.mjs",
          "/pkg/src/public/client.ts"
        ),
        chunk(
          "platform/client",
          "platform/client.mjs",
          "/pkg/src/platform/client.ts"
        ),
      ])
    ).toThrow(
      "No declaration file was emitted for 2 entry chunk(s):\n/pkg/src/public/client.ts -> public/client.mjs\n/pkg/src/platform/client.ts -> platform/client.mjs"
    );
  });

  it("checks TSX entries too", () => {
    expect(() =>
      run([chunk("button", "button.mjs", "/pkg/src/button.tsx")])
    ).toThrow("/pkg/src/button.tsx -> button.mjs");
  });

  it("ignores shared chunks and entries that are not TypeScript", () => {
    expect(() =>
      run([
        chunk("client", "client-BE-m7lG2.mjs", "/pkg/src/client.ts", false),
        chunk("worker", "worker.mjs", "/pkg/src/worker.js"),
        chunk("virtual", "virtual.mjs", null),
      ])
    ).not.toThrow();
  });
});

describe("requireEntryDeclarations in a tsdown build", () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "require-entry-declarations-"));
    await writeFile(
      path.join(root, "index.ts"),
      'export { client } from "./client";\n'
    );
    await writeFile(
      path.join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          module: "esnext",
          moduleResolution: "bundler",
          strict: true,
          target: "esnext",
        },
      })
    );
    await writeFile(
      path.join(root, "client.ts"),
      'export const client = (): string => "client";\n'
    );
  });

  afterAll(async () => {
    await rm(root, { force: true, recursive: true });
  });

  it("emits the declaration of an entry another entry imports before it resolves", async () => {
    await build({
      config: false,
      cwd: root,
      dts: true,
      entry: { client: "client.ts", index: "index.ts" },
      format: "esm",
      logLevel: "silent",
      outDir: path.join(root, "dist"),
      plugins: [
        {
          // Holds the entry back until `index.ts` has loaded it as a plain
          // dependency, which is the order that loses the declaration.
          name: "delay-client-entry",
          async resolveId(
            id: string,
            importer: string | undefined,
            options: { isEntry: boolean }
          ) {
            if (options.isEntry && !importer && id.endsWith("client.ts")) {
              await sleep(500);
            }

            return null;
          },
        },
        requireEntryDeclarations(),
      ],
    });

    const files = await readdir(path.join(root, "dist"));

    expect(files.toSorted()).toEqual([
      "client.d.mts",
      "client.mjs",
      "index.d.mts",
      "index.mjs",
    ]);
  });
});
