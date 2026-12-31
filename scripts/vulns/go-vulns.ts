/**
 * The findings of `govulncheck -format json`, held to the findings a
 * maintainer has accepted. `scripts/check-go-vulns.sh` runs govulncheck over
 * `server/` and pipes its output here; the `Scan / Go` job runs that script.
 *
 *     node scripts/vulns/go-vulns.ts server/govulncheck-ignore.json < govulncheck.json
 *     node scripts/vulns/go-vulns.ts server/govulncheck-ignore.json --base base.json < govulncheck.json
 *
 * govulncheck reports a vulnerability at three levels: the module is required,
 * a package of it is imported, a vulnerable symbol is reached. Only the last
 * is a call the binaries can make, and only the last makes govulncheck's own
 * text mode exit non-zero, so only the last is a finding here.
 *
 * The run fails on a finding the ignore file does not list, on an entry whose
 * expiry has passed, which no longer suppresses its finding either, and on an
 * ignore file that does not hold to its shape.
 * An entry no finding needs any more is a warning: the vulnerability is gone,
 * and the entry is left to delete.
 *
 * With `--base`, the govulncheck output of the branch a pull request merges
 * into, an unlisted finding fails only when the base does not reach it too:
 * the pull request is held to what it brings, and an advisory published
 * against code that already merged is a warning there rather than a failure
 * of every unrelated pull request until someone deals with it.
 */

import { readFileSync } from "node:fs";
import { text } from "node:stream/consumers";
import { parseArgs } from "node:util";

import {
  isJsonObject,
  stringField,
} from "../../packages/scripts-shared/src/json-value.ts";
import type {
  JsonObject,
  JsonValue,
} from "../../packages/scripts-shared/src/json-value.ts";
import {
  judgeEntries,
  printProblem,
  readJsonIgnoreFile,
} from "./vuln-ignore.ts";
import type { IgnoreEntry, IgnoreFile, Problem } from "./vuln-ignore.ts";

/** One reachable vulnerability, by advisory. */
export interface Finding {
  /** The calls from the server's code down to the vulnerable symbol, outermost first. */
  readonly callStack: readonly string[];
  /** The version that fixes it, or `undefined` when none does yet. */
  readonly fixedVersion: string | undefined;
  /** The Go vulnerability database ID, `GO-YYYY-NNNN`. */
  readonly id: string;
  /** The module the vulnerable symbol is in; `stdlib` for the standard library. */
  readonly module: string;
  readonly summary: string;
  /** The version of `module` the build selects. */
  readonly version: string;
}

export interface Report {
  readonly errors: readonly Problem[];
  /** The findings an unexpired entry suppresses. */
  readonly ignored: readonly Finding[];
  readonly warnings: readonly Problem[];
}

const ADVISORY_ID = /^GO-\d{4}-\d{4,}$/u;

/**
 * The JSON values of a stream that concatenates them, as govulncheck writes
 * its messages: each one an indented object, with nothing between them but
 * whitespace.
 */
export const splitJsonStream = (stream: string): JsonValue[] => {
  const values: JsonValue[] = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;

  for (let index = 0; index < stream.length; index += 1) {
    const char = stream[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
    } else if (char === '"') {
      inString = true;
    } else if (char === "{" || char === "[") {
      if (depth === 0) {
        start = index;
      }

      depth += 1;
    } else if (char === "}" || char === "]") {
      depth -= 1;

      if (depth === 0) {
        const value: JsonValue = JSON.parse(stream.slice(start, index + 1));

        values.push(value);
      } else if (depth < 0) {
        throw new Error(`unbalanced '${char}' at offset ${index}`);
      }
    } else if (depth === 0 && !/\s/u.test(char ?? "")) {
      throw new Error(`unexpected '${char}' at offset ${index}`);
    }
  }

  if (depth !== 0 || inString) {
    throw new Error("the output ends inside a message");
  }

  return values;
};

/** How a frame of a trace reads in Go: `pkg.(*Receiver).Function`. */
const frameName = (frame: JsonObject): string => {
  const pkg = stringField(frame, "package") ?? stringField(frame, "module");
  const fn = stringField(frame, "function") ?? "";
  const receiver = stringField(frame, "receiver");

  if (receiver === undefined) {
    return `${pkg}.${fn}`;
  }

  return receiver.startsWith("*")
    ? `${pkg}.(${receiver}).${fn}`
    : `${pkg}.${receiver}.${fn}`;
};

/**
 * The reachable findings of govulncheck's messages, one per advisory, with
 * the first trace govulncheck gives for it.
 */
export const readFindings = (messages: readonly JsonValue[]): Finding[] => {
  const summaries = new Map<string, string>();
  const findings = new Map<string, Finding>();
  let configured = false;

  for (const message of messages) {
    if (!isJsonObject(message)) {
      throw new Error("a message is not an object");
    }

    if (isJsonObject(message.config)) {
      configured = true;
    }

    const { osv } = message;

    if (isJsonObject(osv)) {
      const id = stringField(osv, "id");

      if (id !== undefined) {
        summaries.set(id, stringField(osv, "summary") ?? "");
      }
    }

    const { finding } = message;

    if (!isJsonObject(finding)) {
      continue;
    }

    const id = stringField(finding, "osv");
    const { trace } = finding;
    const frames = Array.isArray(trace) ? trace.filter(isJsonObject) : [];
    const [symbol] = frames;

    // A trace whose innermost frame names no function is the module or the
    // package level: required or imported, never called.
    if (
      id === undefined ||
      symbol === undefined ||
      stringField(symbol, "function") === undefined ||
      findings.has(id)
    ) {
      continue;
    }

    findings.set(id, {
      id,
      callStack: frames.toReversed().map(frameName),
      fixedVersion: stringField(finding, "fixed_version"),
      module: stringField(symbol, "module") ?? "",
      summary: "",
      version: stringField(symbol, "version") ?? "",
    });
  }

  if (!configured) {
    throw new Error(
      "no config message: this is not the output of govulncheck -format json"
    );
  }

  return [...findings.values()].map((finding) => ({
    ...finding,
    summary: summaries.get(finding.id) ?? "",
  }));
};

/** The entries of the ignore file, each named by a Go advisory ID. */
export const readIgnoreFile = (source: string, file: string): IgnoreFile =>
  readJsonIgnoreFile(source, file, {
    idNeeded: "an `id` of the form GO-YYYY-NNNN",
    idPattern: ADVISORY_ID,
  });

const describe = (finding: Finding): string => {
  const fix =
    finding.fixedVersion === undefined
      ? "no fixed version yet"
      : `fixed in ${finding.fixedVersion}`;

  const summary = finding.summary === "" ? "" : `: ${finding.summary}`;

  return `${finding.id}${summary} (${finding.module}@${finding.version}, ${fix}; https://pkg.go.dev/vuln/${finding.id})`;
};

export interface EvaluateOptions {
  /**
   * The IDs the base branch reaches, when the run checks a pull request;
   * `undefined` holds every finding to the ignore file.
   */
  readonly base?: ReadonlySet<string>;
  /** The ignore file, named in its problems. */
  readonly file: string;
  readonly today: Temporal.PlainDate;
}

/**
 * The findings held to the entries of the ignore file that `judgeEntries`
 * still counts on `today`.
 */
export const evaluate = (
  findings: readonly Finding[],
  entries: readonly IgnoreEntry[],
  { base, file, today }: EvaluateOptions
): Report => {
  const judged = judgeEntries(entries, {
    file,
    today,
    found: new Set(findings.map(({ id }) => id)),
    gone: "is no longer reached",
  });

  const errors = [...judged.errors];
  const warnings = [...judged.warnings];
  const ignored: Finding[] = [];
  const accepted = new Set(judged.active.map(({ id }) => id));

  for (const finding of findings) {
    if (accepted.has(finding.id)) {
      ignored.push(finding);
      continue;
    }

    const message = `${describe(finding)}, reached through ${finding.callStack.join(" → ")}`;

    if (base?.has(finding.id)) {
      warnings.push({
        message: `${message}. The base branch reaches it too, so this change did not bring it: fix or accept it in a change of its own`,
      });
    } else {
      errors.push({ message });
    }
  }

  return { errors, ignored, warnings };
};

const readOutput = (source: string): Finding[] =>
  readFindings(splitJsonStream(source));

const main = async (): Promise<void> => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { base: { type: "string" } },
  });

  const [file] = positionals;

  if (file === undefined || positionals.length > 1) {
    console.error(
      "usage: node scripts/vulns/go-vulns.ts <ignore-file> [--base <base-output>] < govulncheck.json"
    );
    process.exitCode = 2;

    return;
  }

  const findings = readOutput(await text(process.stdin));

  const base =
    values.base === undefined
      ? undefined
      : new Set(
          readOutput(readFileSync(values.base, "utf-8")).map(({ id }) => id)
        );

  const { entries, problems } = readIgnoreFile(
    readFileSync(file, "utf-8"),
    file
  );

  const report = evaluate(findings, entries, {
    base,
    file,
    today: Temporal.Now.plainDateISO("UTC"),
  });

  for (const finding of report.ignored) {
    console.log(`ignored: ${describe(finding)}`);
  }

  for (const warning of report.warnings) {
    printProblem("warning", warning);
  }

  for (const error of [...problems, ...report.errors]) {
    printProblem("error", error);
  }

  if (problems.length > 0 || report.errors.length > 0) {
    process.exitCode = 1;
  } else {
    const scope =
      base === undefined ? "" : " that the base branch does not reach";

    console.log(
      `govulncheck: no reachable vulnerability${scope} outside ${file} (${findings.length} reachable, ${report.ignored.length} ignored)`
    );
  }
};

if (import.meta.main) {
  await main();
}
