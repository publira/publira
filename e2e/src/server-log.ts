import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Next.js prefixes every line it prints on purpose, so a line that carries no
 * prefix reached the log through `console.error` — an error reported outside
 * the request boundary, where the `⨯` marker never appears.
 */
const ALLOWED_OUTPUT = [
  // The empty line the file's trailing newline leaves.
  /^$/u,
  // A stack frame, an inspected property, or a `next dev` request line, each
  // indented under the line it belongs to.
  /^\s/u,
  // The close of an error object Next.js inspected across several lines.
  /^\}$/u,
  // The startup banner and the details listed under it.
  /^▲ Next\.js /u,
  /^- /u,
  // The prefixes Next.js gives output that is not an error: done, pending,
  // warning, trace.
  /^[✓○⚠»] /u,
];

/** A line that belongs to the entry above it rather than opening one. */
const ENTRY_CONTINUATION = /^(?:\s|\}$)/u;

/**
 * The `digest` of the error an entry inspects. A nested object, such as a
 * `cause`, indents its own properties further, so only the entry's own
 * property sits two spaces in.
 */
const ENTRY_DIGEST = /^ {2}digest: '(?<digest>[^']+)'$/u;

const entryDigest = (
  lines: readonly string[],
  header: number
): string | undefined => {
  const rest = lines.slice(header + 1);
  const end = rest.findIndex((line) => !ENTRY_CONTINUATION.test(line));

  for (const line of end === -1 ? rest : rest.slice(0, end)) {
    const digest = ENTRY_DIGEST.exec(line)?.groups?.digest;

    if (digest) {
      return digest;
    }
  }

  return undefined;
};

/** The directory of this run's PID files and logs, `e2e/.run/` by default. */
export const e2eRunDir = (): string => {
  const runDir = process.env.PUBLIRA_E2E_RUN_DIR;

  if (!runDir) {
    throw new Error(
      "PUBLIRA_E2E_RUN_DIR is unset: run the suite through `task e2e:test`, which sources e2e/scripts/lib.sh"
    );
  }

  return runDir;
};

const runLogDir = (): string => path.join(e2eRunDir(), "logs");

/** What the process `name` has logged so far in this run, under `e2e/.run/logs/`. */
const readRunLog = async (name: string): Promise<string> =>
  await readFile(path.join(runLogDir(), `${name}.log`), "utf-8");

/**
 * The lines publira server has logged so far in this run, which is where it
 * says why it refused a request that every caller is answered alike for.
 */
export const apiServerLogLines = async (): Promise<string[]> => {
  const log = await readRunLog("server");

  return log.split("\n");
};

/**
 * The lines of a Next.js app's log under `e2e/.run/logs/` that are neither
 * ordinary Next.js output nor one of `expectedErrors`, the errors a passing
 * run provokes on purpose. The whole run's log is read rather than a spec's
 * own responses, because which request such an error lands on is not fixed.
 *
 * A line that opens an error entry carries that entry's `digest` with it. A
 * production build omits the message of an error that crossed a Server
 * Components boundary, so the digest is often all that identifies it, and it
 * is the "Error ID" the error screen showed: the failing spec whose
 * `error-context.md` records the same ID is the one that rendered it.
 */
export const unexpectedServerLogLines = async (
  app: "web-admin" | "web-storefront" | "web-platform",
  expectedErrors: readonly RegExp[]
): Promise<string[]> => {
  const log = await readRunLog(app);
  const allowed = [...ALLOWED_OUTPUT, ...expectedErrors];
  const lines = log.split("\n");

  return lines.flatMap((line, index) => {
    if (allowed.some((pattern) => pattern.test(line))) {
      return [];
    }

    const digest = entryDigest(lines, index);

    return [digest ? `${line} (digest ${digest})` : line];
  });
};

/**
 * A record `publira server` or `publira worker` writes below ERROR, in the
 * text format `e2e/scripts/lib.sh` selects. slog writes a level between two
 * of its own as an offset from the lower one, such as `INFO+2`, and quotes a
 * newline inside a value, so every record is one line.
 */
const BELOW_ERROR_RECORD = /^time=\S+ level=(?:DEBUG|INFO|WARN)(?:[+-]\d+)? /u;

const RECORD_TIME = /^time=\S+ /u;

/**
 * The lines of a Go process's log under `e2e/.run/logs/` that are neither a
 * record below ERROR nor one of `expectedErrors`, the errors a passing run
 * provokes on purpose. A line that is no record at all — a panic's trace, or
 * output the process did not write through its logger — is refused as well.
 *
 * A pattern in `expectedErrors` is matched against the record without its
 * `time`, so it starts at `level=ERROR`. A stack that traces appends
 * `trace_id` and `span_id` to the record, so a pattern does not anchor at the
 * end.
 */
export const unexpectedProcessLogLines = async (
  name: "server" | "worker",
  expectedErrors: readonly RegExp[]
): Promise<string[]> => {
  const log = await readRunLog(name);

  return log.split("\n").filter((line) => {
    if (line === "" || BELOW_ERROR_RECORD.test(line)) {
      return false;
    }

    const record = line.replace(RECORD_TIME, "");

    return !expectedErrors.some((pattern) => pattern.test(record));
  });
};

/**
 * Where one of `secrets` appears in any log under `e2e/.run/logs/`, whichever
 * process wrote it: one entry per occurrence, naming the file, the line, and
 * the secret, never its value.
 */
export const runLogLinesCarrying = async (
  secrets: readonly { name: string; value: string }[]
): Promise<string[]> => {
  const empty = secrets.find((secret) => secret.value === "");

  if (empty) {
    throw new Error(`${empty.name} is empty, which every line carries`);
  }

  const dir = runLogDir();
  const entries = await readdir(dir);
  const files = entries.filter((file) => file.endsWith(".log")).toSorted();

  const findings = await Promise.all(
    files.map(async (file) => {
      const log = await readFile(path.join(dir, file), "utf-8");
      const found: string[] = [];

      for (const secret of secrets) {
        let at = log.indexOf(secret.value);

        while (at !== -1) {
          const line = log.slice(0, at).split("\n").length;
          found.push(`${file}:${line} carries ${secret.name}`);
          at = log.indexOf(secret.value, at + secret.value.length);
        }
      }

      return found;
    })
  );

  return findings.flat();
};
