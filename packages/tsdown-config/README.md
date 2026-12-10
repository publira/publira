# tsdown-config

The tsdown plugins shared by the workspace packages that tsdown builds. The modules are TypeScript that `tsdown.config.ts` loads directly, so the package has no build step.

## What it provides

- `@publira/tsdown-config/require-client-directives`: `requireClientDirectives()`, a plugin that fails the build when an emitted chunk holds a module whose source starts with `"use client"` but the chunk does not
- `@publira/tsdown-config/require-entry-declarations`: `requireEntryDeclarations()`, a plugin that emits the declaration file of every TypeScript entry, whatever order rolldown resolves the entries in, and fails the build when an entry is still emitted without one

## Usage

```ts
import { requireClientDirectives } from "@publira/tsdown-config/require-client-directives";
import { requireEntryDeclarations } from "@publira/tsdown-config/require-entry-declarations";
import { defineConfig } from "tsdown";

export default defineConfig({
  dts: true,
  entry: ["src/index.ts"],
  plugins: [requireClientDirectives(), requireEntryDeclarations()],
  unbundle: true,
});
```

A package that ships client components builds with `unbundle: true`, so every source module is emitted as a file of its own and keeps its directive; `requireClientDirectives()` catches a configuration that merges one into a chunk.

`requireEntryDeclarations()` belongs in every configuration with `dts: true`, except one that leaves an entry's declaration out on purpose through `dts.entry`: the plugin would emit that entry's declaration anyway.
