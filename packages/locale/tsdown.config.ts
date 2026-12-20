import { requireEntryDeclarations } from "@publira/tsdown-config/require-entry-declarations";
import { defineConfig } from "tsdown";

export default defineConfig({
  dts: true,
  entry: [
    "src/console-locale.ts",
    "src/locale-cookie.ts",
    "src/locale-field.ts",
    "src/root-locale.ts",
    "src/static-params.ts",
  ],
  format: "esm",
  plugins: [requireEntryDeclarations()],
  // Next.js must see next/root-params in the entry that resolves the locale.
  unbundle: true,
});
