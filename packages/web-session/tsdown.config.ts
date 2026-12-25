import { requireEntryDeclarations } from "@publira/tsdown-config/require-entry-declarations";
import { defineConfig } from "tsdown";

export default defineConfig({
  clean: true,
  dts: true,
  entry: [
    "src/index.ts",
    "src/cookie-name.ts",
    "src/session-reauth.ts",
    "src/session-rejection.ts",
    "src/split-cookie.ts",
    "src/tenant-url-scheme.ts",
  ],
  format: ["esm"],
  plugins: [requireEntryDeclarations()],
});
