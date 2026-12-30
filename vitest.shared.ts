import { defineConfig } from "vitest/config";

/**
 * The options every workspace's Vitest project inherits through `extends`.
 *
 * A workspace config declares one project that extends this file, and names
 * both itself and that project after the workspace: the config's name titles
 * the GitHub Actions job summary, the project's name labels the console output.
 * A workspace that runs its suite once per environment declares a project for
 * each, and adds the environment to that project's name.
 *
 * `turbo run test` already runs the workspaces in parallel, one Vitest per
 * workspace. Left to itself each of those sizes a worker pool from the
 * machine's core count as though it were the only thing running, so the workers
 * across all of them outnumber the cores several times over. What that costs is
 * not throughput but determinism: a timeout is wall clock, so a worker waiting
 * for a core spends the budget without running, and tests that pass in well
 * under a second on their own fail with `Test timed out`. Past a certain
 * pressure Vitest stops being able to start a worker at all.
 *
 * One worker per workspace leaves the parallelism to turbo, the layer that
 * knows how many workspaces there are. Raising `testTimeout` does not fix it —
 * at 30s the same tests still timed out — and would cost the timeout its only
 * real use, catching a test that has genuinely hung.
 */
export default defineConfig({
  plugins: [
    {
      name: "next-server-only-marker",
      enforce: "pre",
      resolveId(id) {
        return id === "server-only" ? "\0next-server-only-marker" : null;
      },
      load(id) {
        return id === "\0next-server-only-marker" ? "export {};" : null;
      },
    },
  ],
  ssr: { noExternal: ["@publira/intl", "server-only"] },
  test: {
    // Both run before a test's own `beforeEach` hooks. An environment variable
    // stubbed in `beforeAll` is therefore already gone in the first test.
    clearMocks: true,
    unstubEnvs: true,
    maxWorkers: 1,
    // Vitest renders Server Components outside Next.js, which recognizes this
    // marker at compile time.
    server: { deps: { inline: [/@publira[+/]intl|server-only/u] } },
  },
});
