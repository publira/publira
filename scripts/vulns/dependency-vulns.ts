/**
 * The findings of `osv-scanner --format json` over the lock files, held to a
 * severity and to the findings a maintainer has accepted.
 * `scripts/check-dependency-vulns.sh` runs osv-scanner over `pnpm-lock.yaml`,
 * `mobile/pubspec.lock`, `Cargo.lock`, and the native releases
 * `crates/image-native-sys/native.env` pins, and passes its output here;
 * the `Scan / Dependencies` job runs that script.
 *
 *     node scripts/vulns/dependency-vulns.ts osv-scanner.toml head.json
 *     node scripts/vulns/dependency-vulns.ts osv-scanner.toml head.json --base base.json
 *     node scripts/vulns/dependency-vulns.ts osv-scanner.toml native.json --critical
 *
 * A finding is one advisory against one version of one package. It fails the
 * run when its severity is high or critical: a CVSS score of 7.0 or more, or,
 * for an advisory that carries no score, a rating of `HIGH` or `CRITICAL`,
 * GitHub's or OSS-Fuzz's. An advisory that carries neither cannot be shown to be below
 * that, so it fails as well. Every other finding is reported and passes.
 *
 * The run also fails on an entry whose `ignoreUntil` date has passed, whether
 * or not the finding is still there, and on an ignore file that does not hold
 * to its shape. A finding whose entry has expired is judged as if it had none.
 * An entry no finding needs any more is a warning: the vulnerability is gone,
 * and the entry is left to delete.
 *
 * With `--base`, the osv-scanner output for the lock files of the commit the
 * change goes onto, a finding fails only when the base does not carry it too:
 * the change is held to what it brings, and an advisory published against a
 * package that already merged is a warning there rather than a failure of
 * every unrelated change to a lock file until someone deals with it.
 *
 * With `--critical`, for the part of the dependencies an image carries, only
 * a critical finding fails, a score of 9.0 or more or a rating of `CRITICAL`,
 * and an entry no finding needs is no warning: it may be for the other part.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { parse } from "smol-toml";
import type { TomlValue } from "smol-toml";

import {
  isJsonObject,
  isJsonString,
  stringField,
} from "../../packages/scripts-shared/src/json-value.ts";
import type {
  JsonObject,
  JsonValue,
} from "../../packages/scripts-shared/src/json-value.ts";
import { judgeEntries, printProblem, readEntries } from "./vuln-ignore.ts";
import type {
  EntryFields,
  IgnoreEntry,
  IgnoreFile,
  Problem,
} from "./vuln-ignore.ts";

/** One advisory against one version of one package. */
export interface Finding {
  /** The advisory's IDs and their aliases, any of which an entry may name. */
  readonly aliases: readonly string[];
  readonly ecosystem: string;
  /** The versions that fix it, empty when none does yet. */
  readonly fixedVersions: readonly string[];
  /** The ID osv-scanner groups the advisory under, as `GHSA-…`. */
  readonly id: string;
  /** The lock file the package is in, relative to the working directory. */
  readonly lockfile: string;
  readonly packageName: string;
  /** GitHub's or OSS-Fuzz's rating, `LOW` to `CRITICAL`, when there is one. */
  readonly rating: string | undefined;
  /** The highest CVSS base score of the advisory, when it carries one. */
  readonly score: number | undefined;
  readonly summary: string;
  readonly version: string;
}

export interface Report {
  /** The findings below the severity the run fails on. */
  readonly below: readonly Finding[];
  readonly errors: readonly Problem[];
  /** The findings an unexpired entry suppresses. */
  readonly ignored: readonly Finding[];
  readonly warnings: readonly Problem[];
}

/** The severity from which a finding fails the run. */
export type Threshold = "critical" | "high";

/** The CVSS base score each threshold starts at, and the ratings in it. */
const FAILING = {
  critical: { ratings: new Set(["CRITICAL"]), score: 9 },
  high: { ratings: new Set(["CRITICAL", "HIGH"]), score: 7 },
} as const satisfies Record<
  Threshold,
  { ratings: ReadonlySet<string>; score: number }
>;

// MODERATE is GitHub's word for what OSS-Fuzz calls MEDIUM.
const RATING_ORDER = ["LOW", "MEDIUM", "MODERATE", "HIGH", "CRITICAL"];

const objects = (value: JsonValue | undefined): JsonObject[] =>
  Array.isArray(value) ? value.filter(isJsonObject) : [];

const strings = (value: JsonValue | undefined): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => isJsonString(item) && item !== "")
    : [];

/** The `fixed` events of the advisory's ranges for the package. */
const fixedVersionsOf = (
  vulnerability: JsonObject,
  ecosystem: string,
  name: string
): string[] =>
  objects(vulnerability.affected)
    .filter((affected) => {
      const pkg = affected.package;

      return (
        isJsonObject(pkg) &&
        stringField(pkg, "ecosystem") === ecosystem &&
        stringField(pkg, "name") === name
      );
    })
    .flatMap((affected) => objects(affected.ranges))
    .flatMap((range) => objects(range.events))
    .map((event) => stringField(event, "fixed"))
    .filter((fixed): fixed is string => fixed !== undefined);

/**
 * The ratings of an advisory: GitHub's, on the advisory itself, and those of
 * OSS-Fuzz, on each package it affects.
 */
const ratingsOf = (vulnerability: JsonObject): string[] =>
  [
    vulnerability.database_specific,
    ...objects(vulnerability.affected).map(
      (affected) => affected.ecosystem_specific
    ),
  ].flatMap((specific) => {
    const rating = isJsonObject(specific)
      ? stringField(specific, "severity")
      : undefined;

    return rating === undefined ? [] : [rating.toUpperCase()];
  });

/** The highest of the ratings of the advisories, if any carries one. */
const highestRating = (vulnerabilities: readonly JsonObject[]) => {
  let highest: string | undefined;

  for (const rating of vulnerabilities.flatMap(ratingsOf)) {
    if (
      highest === undefined ||
      RATING_ORDER.indexOf(rating) > RATING_ORDER.indexOf(highest)
    ) {
      highest = rating;
    }
  }

  return highest;
};

const readScore = (value: string | undefined): number | undefined => {
  const score = value === undefined ? Number.NaN : Number(value);

  return Number.isFinite(score) ? score : undefined;
};

/**
 * The findings of osv-scanner's JSON output: one per group of advisories
 * osv-scanner reports against a package version, which joins the advisories
 * that are aliases of each other.
 */
export const readFindings = (output: JsonValue, cwd: string): Finding[] => {
  if (!isJsonObject(output) || !Array.isArray(output.results)) {
    throw new Error(
      "no `results` array: this is not the output of osv-scanner --format json"
    );
  }

  const findings: Finding[] = [];

  for (const result of objects(output.results)) {
    const { source } = result;

    const sourcePath = isJsonObject(source)
      ? stringField(source, "path")
      : undefined;

    const lockfile =
      sourcePath === undefined ? "" : path.relative(cwd, sourcePath);

    for (const entry of objects(result.packages)) {
      const pkg = entry.package;

      if (!isJsonObject(pkg)) {
        continue;
      }

      const ecosystem = stringField(pkg, "ecosystem") ?? "";
      const packageName = stringField(pkg, "name") ?? "";
      const version = stringField(pkg, "version") ?? "";
      const vulnerabilities = objects(entry.vulnerabilities);

      for (const group of objects(entry.groups)) {
        const ids = strings(group.ids);
        const aliases = [...new Set([...ids, ...strings(group.aliases)])];
        const [id] = ids;

        if (id === undefined) {
          continue;
        }

        const advisories = vulnerabilities.filter((vulnerability) => {
          const vulnerabilityId = stringField(vulnerability, "id");

          return vulnerabilityId !== undefined && ids.includes(vulnerabilityId);
        });

        const summary =
          advisories
            .map((advisory) => stringField(advisory, "summary"))
            .find((text) => text !== undefined) ?? "";

        const fixedVersions = [
          ...new Set(
            advisories.flatMap((advisory) =>
              fixedVersionsOf(advisory, ecosystem, packageName)
            )
          ),
        ];

        findings.push({
          aliases,
          ecosystem,
          fixedVersions,
          id,
          lockfile,
          packageName,
          summary,
          version,
          rating: highestRating(advisories),
          score: readScore(stringField(group, "max_severity")),
        });
      }
    }
  }

  return findings;
};

/** Whether the finding's severity is one the run fails on. */
export const fails = (
  finding: Finding,
  threshold: Threshold = "high"
): boolean => {
  const failing = FAILING[threshold];

  if (finding.score !== undefined) {
    return finding.score >= failing.score;
  }

  return finding.rating === undefined || failing.ratings.has(finding.rating);
};

const ADVISORY_ID = /^[A-Z][A-Z0-9]*-[A-Za-z0-9-]+$/u;

const ENTRY_KEYS = new Set(["id", "ignoreUntil", "reason"]);

const isTable = (
  value: TomlValue | undefined
): value is Record<string, TomlValue> =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  // smol-toml builds a table without a prototype; a date is a Temporal
  // object.
  Object.getPrototypeOf(value) === null;

const isText = (value: TomlValue | undefined): value is string =>
  typeof value === "string";

const tomlString = (value: TomlValue | undefined): string | undefined =>
  isText(value) && value.trim() !== "" ? value.trim() : undefined;

const readFields = (value: TomlValue): EntryFields | undefined =>
  isTable(value)
    ? {
        expires:
          value.ignoreUntil instanceof Temporal.PlainDate
            ? value.ignoreUntil
            : undefined,
        id: tomlString(value.id),
        reason: tomlString(value.reason),
        unknownKeys: Object.keys(value).filter((key) => !ENTRY_KEYS.has(key)),
      }
    : undefined;

/**
 * The entries of the ignore file, an osv-scanner configuration that holds
 * nothing but `[[IgnoredVulns]]` tables, each with an advisory `id`, a
 * `reason`, and an `ignoreUntil` date. Any other key would change what a run
 * of osv-scanner with this file reports, and the scan does not apply it, so
 * it is refused rather than silently left out.
 */
export const readIgnoreFile = (source: string, file: string): IgnoreFile => {
  let parsed: Record<string, TomlValue>;

  try {
    parsed = parse(source, {
      unsafeKeyBehaviour: "throw",
      useLegacyDate: false,
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);

    return {
      entries: [],
      problems: [{ file, message: `not TOML: ${reason}` }],
    };
  }

  const problems: Problem[] = [];

  for (const key of Object.keys(parsed)) {
    if (key !== "IgnoredVulns") {
      problems.push({
        file,
        message: `\`${key}\` is not read by the scan: the file holds only [[IgnoredVulns]] entries`,
      });
    }
  }

  const list = parsed.IgnoredVulns ?? [];

  if (!Array.isArray(list)) {
    problems.push({
      file,
      message: "`IgnoredVulns` must be an array of tables, [[IgnoredVulns]]",
    });

    return { entries: [], problems };
  }

  const read = readEntries<TomlValue>(list, file, {
    expiresNeeded:
      "an `ignoreUntil` date, written as a bare TOML date: ignoreUntil = YYYY-MM-DD",
    idNeeded:
      "an `id` naming the advisory, as GHSA-xxxx-xxxx-xxxx or CVE-YYYY-NNNN",
    idPattern: ADVISORY_ID,
    kind: "a table",
    read: readFields,
  });

  return { entries: read.entries, problems: [...problems, ...read.problems] };
};

const describeSeverity = (finding: Finding): string => {
  if (finding.score !== undefined) {
    return `CVSS ${finding.score.toFixed(1)}`;
  }

  return finding.rating ?? "no severity given";
};

export const describe = (finding: Finding): string => {
  // OSV gives the fix of a Git repository as a commit, not as a version.
  const unfixed =
    finding.ecosystem === "GIT"
      ? "a fix would be named in the advisory"
      : "no fixed version yet";

  const fix =
    finding.fixedVersions.length === 0
      ? unfixed
      : `fixed in ${finding.fixedVersions.join(", ")}`;

  const summary = finding.summary === "" ? "" : `: ${finding.summary}`;

  return `${finding.id}${summary} (${finding.packageName}@${finding.version} in ${finding.lockfile}, ${describeSeverity(finding)}, ${fix}; https://osv.dev/vulnerability/${finding.id})`;
};

/** How a finding is matched to the base: the package and the advisory. */
const baseKeys = (finding: Finding): string[] =>
  finding.aliases.map(
    (alias) => `${finding.ecosystem}\u0000${finding.packageName}\u0000${alias}`
  );

export interface EvaluateOptions {
  /**
   * The findings of the base, when the run checks a change; `undefined` holds
   * every finding to the ignore file.
   */
  readonly base?: readonly Finding[];
  /** The ignore file, named in its problems. */
  readonly file: string;
  /**
   * `critical` when the findings are those of the part of the dependencies an
   * image carries, `high` by default for those of all of them.
   */
  readonly threshold?: Threshold;
  readonly today: Temporal.PlainDate;
}

/**
 * The findings held to the severity and to the entries of the ignore file that
 * `judgeEntries` still counts on `today`. A finding the base carries too,
 * matched by package and advisory whatever version either side resolves, is a
 * warning.
 */
export const evaluate = (
  findings: readonly Finding[],
  entries: readonly IgnoreEntry[],
  { base, file, threshold = "high", today }: EvaluateOptions
): Report => {
  const judged = judgeEntries(entries, {
    file,
    today,
    found: new Set(findings.flatMap(({ aliases }) => aliases)),
    gone: "is no longer found",
  });

  const errors = [...judged.errors];
  // An entry no critical finding of one part needs may be for another part.
  const warnings = threshold === "critical" ? [] : [...judged.warnings];
  const ignored: Finding[] = [];
  const below: Finding[] = [];
  const carried = new Set(base?.flatMap(baseKeys));
  const accepted = new Set(judged.active.map(({ id }) => id));

  for (const finding of findings) {
    if (finding.aliases.some((alias) => accepted.has(alias))) {
      ignored.push(finding);
    } else if (!fails(finding, threshold)) {
      below.push(finding);
    } else if (baseKeys(finding).some((key) => carried.has(key))) {
      warnings.push({
        message: `${describe(finding)}. The base carries it too, so this change did not bring it: fix or accept it in a change of its own`,
      });
    } else {
      errors.push({ message: describe(finding) });
    }
  }

  return { below, errors, ignored, warnings };
};

const readOutput = (file: string, cwd: string): Finding[] =>
  readFindings(JSON.parse(readFileSync(file, "utf-8")), cwd);

const main = (): void => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { base: { type: "string" }, critical: { type: "boolean" } },
  });

  const [file, head] = positionals;

  if (file === undefined || head === undefined || positionals.length > 2) {
    console.error(
      "usage: node scripts/vulns/dependency-vulns.ts <ignore-file> <osv-scanner.json> [--base <base osv-scanner.json>] [--critical]"
    );
    process.exitCode = 2;

    return;
  }

  const findings = readOutput(head, process.cwd());

  const base =
    values.base === undefined
      ? undefined
      : readOutput(values.base, process.cwd());

  const { entries, problems } = readIgnoreFile(
    readFileSync(file, "utf-8"),
    file
  );

  const threshold = values.critical ? "critical" : "high";

  const report = evaluate(findings, entries, {
    base,
    file,
    threshold,
    today: Temporal.Now.plainDateISO("UTC"),
  });

  for (const finding of report.below) {
    console.log(`below ${threshold}: ${describe(finding)}`);
  }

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
    const scope = base === undefined ? "" : " that the base does not carry";

    const severity = values.critical ? "critical" : "high or critical";

    console.log(
      `osv-scanner: no ${severity} finding${scope} outside ${file} (${findings.length} found, ${report.below.length} below ${threshold}, ${report.ignored.length} ignored)`
    );
  }
};

if (import.meta.main) {
  main();
}
