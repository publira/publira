import { requireClientDirectives } from "@publira/tsdown-config/require-client-directives";
import { requireEntryDeclarations } from "@publira/tsdown-config/require-entry-declarations";
import { defineConfig } from "tsdown";

export default defineConfig({
  dts: true,
  entry: [
    "src/console-locale.ts",
    "src/document-locale.tsx",
    "src/locale-cookie.ts",
    "src/locale-field.ts",
    "src/root-locale.ts",
    "src/static-params.ts",
  ],
  format: "esm",
  plugins: [requireClientDirectives(), requireEntryDeclarations()],
  // Next.js must see next/root-params in the entry that resolves the locale.
  unbundle: true,
});
