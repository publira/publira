import { describe, expect, it } from "vitest";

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

describe("requireEntryDeclarations", () => {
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
