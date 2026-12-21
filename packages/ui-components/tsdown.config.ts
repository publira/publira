import { requireClientDirectives } from "@publira/tsdown-config/require-client-directives";
import { requireEntryDeclarations } from "@publira/tsdown-config/require-entry-declarations";
import { defineConfig } from "tsdown";

export default defineConfig({
  dts: true,
  entry: [
    "src/action-form/index.ts",
    "src/badge/index.ts",
    "src/button/index.ts",
    "src/card/index.ts",
    "src/chart/index.ts",
    "src/checkbox/index.ts",
    "src/combobox/index.ts",
    "src/confirm-dialog/index.ts",
    "src/dialog/index.ts",
    "src/drawer/index.ts",
    "src/empty-state/index.ts",
    "src/field/index.ts",
    "src/fieldset/index.ts",
    "src/figure-line/index.ts",
    "src/form-actions/index.ts",
    "src/form-message/index.ts",
    "src/help-link/index.ts",
    "src/identifier/index.ts",
    "src/input/index.ts",
    "src/locale-switcher/index.ts",
    "src/multi-combobox/index.ts",
    "src/offline-notice/index.ts",
    "src/password-input/index.ts",
    "src/popover/index.ts",
    "src/qr-code/index.ts",
    "src/radio-group/index.ts",
    "src/section-error/index.ts",
    "src/section-error-fallback/index.ts",
    "src/select/index.ts",
    "src/skeleton/index.ts",
    "src/switch/index.ts",
    "src/table/index.ts",
    "src/tabs/index.ts",
    "src/textarea/index.ts",
    "src/toast/index.ts",
  ],
  format: "esm",
  plugins: [requireClientDirectives(), requireEntryDeclarations()],
  // One output file per source module: a module merged into a shared chunk
  // loses its `"use client"`, and Next.js then runs its hooks in the server graph.
  unbundle: true,
});
