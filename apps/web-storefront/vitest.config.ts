import { readFile } from "node:fs/promises";

import { defineConfig } from "vitest/config";

import woff2Loader from "./loaders/woff2";

const name = "@publira/web-storefront";

const TTF_QUERY = "?ttf";

export default defineConfig({
  test: {
    name,
    projects: [
      {
        extends: "../../vitest.shared.ts",
        plugins: [
          {
            enforce: "pre",
            async load(id) {
              if (!id.endsWith(TTF_QUERY)) {
                return null;
              }

              const data = await readFile(id.slice(0, -TTF_QUERY.length));

              return woff2Loader(data);
            },
            name: "woff2-to-ttf",
          },
        ],
        test: {
          name,
          css: { include: [/@fontsource/u] },
          environment: "node",
          setupFiles: ["../../vitest.resize-observer.ts"],
        },
      },
    ],
  },
});
