/**
 * The ignore files of the vulnerability scans: what an entry has to hold, when
 * it stops suppressing its finding, and how a scan prints what it found.
 * `scripts/vulns/go-vulns.ts`, `scripts/vulns/dependency-vulns.ts`, and
 * `scripts/vulns/image-vulns.ts` share it, so that the same entry is judged the same
 * way by every scan.
 */

import {
  isJsonObject,
  stringField,
} from "../../packages/scripts-shared/src/json-value.ts";
import type { JsonValue } from "../../packages/scripts-shared/src/json-value.ts";
import { annotationCommand } from "../../packages/scripts-shared/src/workflow-command.ts";
import type { AnnotationLevel } from "../../packages/scripts-shared/src/workflow-command.ts";

/** One accepted finding in an ignore file. */
export interface IgnoreEntry {
  /** The last day the entry suppresses the finding, in UTC. */
  readonly expires: Temporal.PlainDate;
  readonly id: string;
  /** Why the finding is accepted, and what lifts it. */
  readonly reason: string;
}

export interface Problem {
  /** The file the problem is in, when it is in the ignore file. */
  readonly file?: string;
  readonly message: string;
}

/** What the ignore file holds, or the problems that keep it from being read. */
export interface IgnoreFile {
  readonly entries: readonly IgnoreEntry[];
  readonly problems: readonly Problem[];
}

/** The fields of an entry as its file gives them, each absent when unusable. */
export interface EntryFields {
  readonly expires: Temporal.PlainDate | undefined;
  readonly id: string | undefined;
  readonly reason: string | undefined;
  /** The keys the entry holds and an entry does not take. */
  readonly unknownKeys?: readonly string[];
}

/** How one scan's ignore file writes an entry. */
export interface EntryFormat<Value> {
  /** What an entry's date has to be, as in "an `expires` date, YYYY-MM-DD". */
  readonly expiresNeeded: string;
  /** What an entry's ID has to be, as in "an `id` of the form GO-YYYY-NNNN". */
  readonly idNeeded: string;
  readonly idPattern: RegExp;
  /** What an entry is in the file's own format, as in "an object". */
  readonly kind: string;
  /** The entry's fields, or `undefined` when the value is not a `kind`. */
  readonly read: (value: Value) => EntryFields | undefined;
}

/**
 * The entries of `values`, and the problems of those that do not hold to
 * `format`: an `id`, a `reason`, and an expiry, and no `id` twice.
 */
export const readEntries = <Value>(
  values: readonly Value[],
  file: string,
  format: EntryFormat<Value>
): IgnoreFile => {
  const entries: IgnoreEntry[] = [];
  const problems: Problem[] = [];
  const seen = new Set<string>();

  for (const [index, value] of values.entries()) {
    const label = `entry ${index + 1}`;
    const fields = format.read(value);

    if (fields === undefined) {
      problems.push({ file, message: `${label} is not ${format.kind}` });
      continue;
    }

    const { expires, id, reason, unknownKeys = [] } = fields;
    const name = id ?? label;
    const messages: string[] = [];

    if (id === undefined || !format.idPattern.test(id)) {
      messages.push(`${label} needs ${format.idNeeded}`);
    } else if (seen.has(id)) {
      messages.push(`${id} is listed twice`);
    }

    if (reason === undefined) {
      messages.push(`${name} needs a \`reason\` saying why it is accepted`);
    }

    if (expires === undefined) {
      messages.push(`${name} needs ${format.expiresNeeded}`);
    }

    for (const key of unknownKeys) {
      messages.push(`${name} has \`${key}\`, which an entry does not take`);
    }

    if (id !== undefined) {
      seen.add(id);
    }

    if (
      messages.length === 0 &&
      id !== undefined &&
      reason !== undefined &&
      expires !== undefined
    ) {
      entries.push({ expires, id, reason });
    }

    problems.push(...messages.map((message) => ({ file, message })));
  }

  return { entries, problems };
};

const DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** `value` as a calendar date, or `undefined` when it is not one. */
const parseDate = (
  value: string | undefined
): Temporal.PlainDate | undefined => {
  if (value === undefined || !DATE.test(value)) {
    return undefined;
  }

  try {
    return Temporal.PlainDate.from(value, { overflow: "reject" });
  } catch {
    return undefined;
  }
};

const readJsonFields = (value: JsonValue): EntryFields | undefined => {
  if (!isJsonObject(value)) {
    return undefined;
  }

  const reason = stringField(value, "reason")?.trim();

  return {
    expires: parseDate(stringField(value, "expires")),
    id: stringField(value, "id"),
    reason: reason === "" ? undefined : reason,
  };
};

/**
 * The entries of a JSON ignore file: an object whose `ignore` is an array of
 * entries, each with an advisory `id`, a `reason`, and an `expires` date.
 */
export const readJsonIgnoreFile = (
  source: string,
  file: string,
  id: Pick<EntryFormat<JsonValue>, "idNeeded" | "idPattern">
): IgnoreFile => {
  let parsed: JsonValue;

  try {
    parsed = JSON.parse(source);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);

    return {
      entries: [],
      problems: [{ file, message: `not JSON: ${reason}` }],
    };
  }

  const list = isJsonObject(parsed) ? parsed.ignore : undefined;

  if (!Array.isArray(list)) {
    return {
      entries: [],
      problems: [
        { file, message: "expected an object with an `ignore` array" },
      ],
    };
  }

  return readEntries<JsonValue>(list, file, {
    ...id,
    expiresNeeded: "an `expires` date, YYYY-MM-DD",
    kind: "an object",
    read: readJsonFields,
  });
};

export interface JudgeOptions {
  /** The ignore file, named in its problems. */
  readonly file: string;
  /** The IDs of the scan's findings, by any of which an entry may name one. */
  readonly found: ReadonlySet<string>;
  /** How the scan says a finding is gone, as in "is no longer found". */
  readonly gone: string;
  readonly today: Temporal.PlainDate;
}

export interface JudgedEntries {
  /** The entries that still suppress their finding. */
  readonly active: readonly IgnoreEntry[];
  readonly errors: readonly Problem[];
  readonly warnings: readonly Problem[];
}

/**
 * The entries as of `today`. An entry suppresses its finding through the day
 * it expires. From the day after, it is an error whether or not the finding is
 * still there, and it is not among the `active` ones, so the scan reports the
 * finding as it would with no entry: what the finding is stays in the log
 * instead of vanishing with the entry that accepted it.
 */
export const judgeEntries = (
  entries: readonly IgnoreEntry[],
  { file, found, gone, today }: JudgeOptions
): JudgedEntries => {
  const active: IgnoreEntry[] = [];
  const errors: Problem[] = [];
  const warnings: Problem[] = [];

  for (const entry of entries) {
    if (Temporal.PlainDate.compare(entry.expires, today) < 0) {
      errors.push({
        file,
        message: `${entry.id} expired on ${entry.expires}: fix it, or judge it again and set a new date. Accepted because: ${entry.reason}`,
      });
      continue;
    }

    active.push(entry);

    if (!found.has(entry.id)) {
      warnings.push({
        file,
        message: `${entry.id} ${gone}; delete its entry`,
      });
    }
  }

  return { active, errors, warnings };
};

/** Print a problem: an annotation in GitHub Actions, a plain line elsewhere. */
export const printProblem = (
  level: AnnotationLevel,
  problem: Problem
): void => {
  if (process.env.GITHUB_ACTIONS) {
    console.error(annotationCommand(level, problem));
  } else {
    const file = problem.file === undefined ? "" : `${problem.file}: `;

    console.error(`${level}: ${file}${problem.message}`);
  }
};
