import { requireEntryDeclarations } from "@publira/tsdown-config/require-entry-declarations";
import { defineConfig } from "tsdown";

export default defineConfig({
  dts: true,
  entry: [
    "src/jws.ts",
    "src/sign-in.ts",
    "src/sign-in-testing.ts",
    "src/signing-key.ts",
    "src/stand-in.ts",
    "src/testing.ts",
  ],
  format: "esm",
  platform: "node",
  plugins: [requireEntryDeclarations()],
});
