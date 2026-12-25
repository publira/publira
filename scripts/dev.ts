import { spawn } from "node:child_process";
import { constants } from "node:os";
import { setTimeout } from "node:timers/promises";

const scripts = ["dev:api", "dev:worker", "dev:image-processor"];

if (process.argv[2] === "all") {
  scripts.unshift("dev");
}

// The server converts images through the service started beside it, on the
// address that service listens on unless it is told another.
const env = {
  ...process.env,
  PUBLIRA_IMAGE_PROCESSOR_URL:
    process.env.PUBLIRA_IMAGE_PROCESSOR_URL ?? "http://127.0.0.1:8090",
};

const { promise: stopped, resolve: stop } = Promise.withResolvers<number>();

process.on("SIGINT", () => stop(128 + constants.signals.SIGINT));

process.on("SIGTERM", () => stop(128 + constants.signals.SIGTERM));

const groups: number[] = [];

const exited = scripts.map((script) => {
  // Turbopack and go run have children of their own. A process group lets
  // shutdown reach them even when their pnpm wrapper has already exited.
  // oxlint-disable-next-line sonarjs/no-os-command-from-path
  const child = spawn("pnpm", ["run", script], {
    env,
    detached: true,
    stdio: ["ignore", "inherit", "inherit"],
  });

  if (child.pid !== undefined) {
    groups.push(child.pid);
  }

  const { promise, resolve } = Promise.withResolvers<null>();

  child.once("exit", (code, signal) => {
    if (signal !== null) {
      stop(128 + constants.signals[signal]);
    } else if (code !== null && code !== 0) {
      stop(code);
    }

    resolve(null);
  });

  child.once("error", (error) => {
    console.error(`Could not start ${script}:`, error);
    stop(1);
    resolve(null);
  });

  return promise;
});

const signalGroup = (pid: number, signal: NodeJS.Signals | 0): boolean => {
  try {
    process.kill(-pid, signal);

    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH") {
      return false;
    }

    throw error;
  }
};

const finished = Promise.all(exited);

process.exitCode = await Promise.race([stopped, finished.then(() => 0)]);

let remaining = groups.filter((pid) => signalGroup(pid, "SIGTERM"));

const deadline = performance.now() + 5000;

while (remaining.length > 0 && performance.now() < deadline) {
  // Poll until every group has stopped or its shutdown grace period expires.
  // oxlint-disable-next-line eslint/no-await-in-loop
  await setTimeout(100);
  remaining = remaining.filter((pid) => signalGroup(pid, 0));
}

for (const pid of remaining) {
  signalGroup(pid, "SIGKILL");
}

await finished;
