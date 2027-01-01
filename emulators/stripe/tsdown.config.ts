import { defineConfig } from "tsdown";

export default defineConfig({
  entry: { index: "src/server.ts" },
  platform: "node",
});
