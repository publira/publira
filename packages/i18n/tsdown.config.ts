import { defineConfig } from "tsdown";

export default defineConfig({
  dts: { entry: ["src/index.ts"] },
  entry: [
    "src/index.ts",
    "src/catalog.ts",
    "src/__generated__/locale-messages.ts",
  ],
  format: "esm",
});
