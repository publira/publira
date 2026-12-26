import { defineConfig } from "vitest/config";

const name = "@publira/cookie-name";

export default defineConfig({
  test: {
    name,
    projects: [{ extends: "../../vitest.shared.ts", test: { name } }],
  },
});
