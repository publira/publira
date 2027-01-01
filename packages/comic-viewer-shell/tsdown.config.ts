import { requireClientDirectives } from "@publira/tsdown-config/require-client-directives";
import { requireEntryDeclarations } from "@publira/tsdown-config/require-entry-declarations";
import { defineConfig } from "tsdown";

export default defineConfig({
  dts: true,
  entry: ["src/index.ts", "src/page-thumbnail.tsx", "src/viewer/index.ts"],
  format: "esm",
  plugins: [requireClientDirectives(), requireEntryDeclarations()],
  // One output file per source module: a module merged into a shared chunk
  // loses its `"use client"`, and Next.js then runs its hooks in the server graph.
  unbundle: true,
});
