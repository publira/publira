import { requireEntryDeclarations } from "@publira/tsdown-config/require-entry-declarations";
import { defineConfig } from "tsdown";

export default defineConfig({
  dts: true,
  entry: [
    "src/index.ts",
    "src/cached-read.ts",
    "src/client-address.ts",
    "src/cn.ts",
    "src/content-security-policy.ts",
    "src/field-errors.ts",
    "src/form-data.ts",
    "src/format-date-time.ts",
    "src/health.ts",
    "src/image-loader.ts",
    "src/next-static-params.ts",
    "src/password.ts",
    "src/request-host.ts",
    "src/resolved-locale.ts",
    "src/revalidate.ts",
    "src/route-params.ts",
    "src/search-params.ts",
    "src/static-param-placeholder.ts",
    "src/strict-transport-security.ts",
    "src/suspended-tenant.ts",
    "src/tenant-origin.ts",
    "src/theme-css-variables.ts",
    "src/theme-contrast.ts",
  ],
  format: "esm",
  plugins: [requireEntryDeclarations()],
});
