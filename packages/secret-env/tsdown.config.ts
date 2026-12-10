import { requireEntryDeclarations } from "@publira/tsdown-config/require-entry-declarations";
import { defineConfig } from "tsdown";

export default defineConfig({
  clean: true,
  dts: true,
  entry: ["src/index.ts"],
  format: ["esm"],
  plugins: [requireEntryDeclarations()],
});
