import { defineConfig } from "vitest/config";

const name = "@publira/secret-env";

export default defineConfig({
  test: {
    name,
    projects: [{ extends: "../../vitest.shared.ts", test: { name } }],
  },
});
