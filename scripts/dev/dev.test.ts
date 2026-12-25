import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const repository = path.resolve(import.meta.dirname, "../..");

// Stands in for both `go` and `cargo`: what a service leaves behind is named
// after the subcommand of publira, or after the one service cargo runs.
const fakeTool = `#!/usr/bin/env bash
set -eu
service="$3"
if [[ "\${0##*/}" == cargo ]]; then service=image-processor; fi
sleep 60 &
child=$!
cleanup() {
  kill "$child" 2>/dev/null || true
  wait "$child" 2>/dev/null || true
}
trap 'cleanup; exit 0' INT TERM
printf '%s\n%s\n%s\n' "$PWD" "$child" "$PUBLIRA_IMAGE_PROCESSOR_URL" > "$PUBLIRA_DEV_TEST_STATE/$service.tmp"
mv "$PUBLIRA_DEV_TEST_STATE/$service.tmp" "$PUBLIRA_DEV_TEST_STATE/$service"
if [[ "$service" == worker && "$PUBLIRA_DEV_TEST_FAIL" == 1 ]]; then
  for other in server image-processor; do
    while [[ ! -s "$PUBLIRA_DEV_TEST_STATE/$other" ]]; do sleep 0.01; done
  done
  cleanup
  exit 39
fi
wait "$child"
`;

for (const scenario of [
  {
    name: "preserves a service failure and stops the other services",
    status: 39,
  },
  { name: "stops every service on a terminal interrupt", signal: "SIGINT" },
  { name: "stops every service when bootstrap sends TERM", signal: "SIGTERM" },
] as const) {
  test(
    scenario.name,
    { skip: process.platform === "win32", timeout: 20_000 },
    async (context) => {
      const directory = await mkdtemp(path.join(tmpdir(), "publira-dev-test-"));

      context.after(() => rm(directory, { recursive: true, force: true }));

      await Promise.all(
        ["go", "cargo"].map((tool) =>
          writeFile(path.join(directory, tool), fakeTool, { mode: 0o755 })
        )
      );

      // Use the entry point itself so the test covers pnpm's shell and cwd too.
      // oxlint-disable-next-line sonarjs/no-os-command-from-path
      const runner = spawn("pnpm", ["dev:server"], {
        cwd: repository,
        detached: true,
        env: {
          ...process.env,
          PATH: `${directory}${path.delimiter}${process.env.PATH}`,
          PUBLIRA_DEV_TEST_FAIL: "status" in scenario ? "1" : "0",
          PUBLIRA_DEV_TEST_STATE: directory,
          PUBLIRA_IMAGE_PROCESSOR_URL: undefined,
        },
        stdio: ["ignore", "ignore", "ignore"],
      });

      const done = once(runner, "exit");

      context.after(() => {
        if (
          runner.exitCode === null &&
          runner.signalCode === null &&
          runner.pid !== undefined
        ) {
          process.kill(-runner.pid, "SIGTERM");
        }
      });

      const services = [
        { cwd: "server", name: "server" },
        { cwd: "server", name: "worker" },
        { cwd: "image-server", name: "image-processor" },
      ].map((service) => ({
        cwd: path.join(repository, service.cwd),
        file: path.join(directory, service.name),
      }));

      await context.waitFor(
        () => assert.ok(services.every(({ file }) => existsSync(file))),
        {
          timeout: 10_000,
        }
      );

      const descendants = await Promise.all(
        services.map(async (service) => {
          const record = await readFile(service.file, "utf-8");
          const [cwd, pid, processorUrl] = record.trimEnd().split("\n");

          assert.equal(cwd, service.cwd);
          assert.equal(processorUrl, "http://127.0.0.1:8090");

          return Number(pid);
        })
      );

      if ("signal" in scenario) {
        assert.ok(runner.pid);
        process.kill(-runner.pid, scenario.signal);
      }

      const [code, signal] = await done;

      if ("signal" in scenario) {
        assert.equal(signal, scenario.signal);
      } else {
        assert.equal(code, scenario.status);
      }

      // The pnpm wrapper can exit before the supervisor stops its services.
      await context.waitFor(
        () => {
          for (const pid of descendants) {
            assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
          }
        },
        { timeout: 7000 }
      );
    }
  );
}
