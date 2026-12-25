import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { parse } from "yaml";

import { isJsonObject, isJsonString } from "../shared/json-value.ts";
import type { JsonObject, JsonValue } from "../shared/json-value.ts";

const root = path.resolve(import.meta.dirname, "../..");

const read = (file: string): string =>
  readFileSync(path.join(root, file), "utf-8");

const readYaml = (source: string): JsonValue => parse(source);

const objectAt = (value: JsonValue | undefined, where: string): JsonObject => {
  assert.ok(isJsonObject(value), `${where} is not a mapping`);

  return value;
};

const arrayAt = (
  value: JsonValue | undefined,
  where: string
): readonly JsonValue[] => {
  assert.ok(Array.isArray(value), `${where} is not a list`);

  return value;
};

const stringAt = (value: JsonValue | undefined, where: string): string => {
  assert.ok(isJsonString(value), `${where} is not a string`);

  return value;
};

/**
 * Every pattern in a filter that applies to an edited file, aliases flattened.
 * A change-type entry such as `deleted|renamed: '**'` counts only when it names
 * `modified`: any other type leaves an edit to the file unmatched.
 */
const patternsOf = (value: JsonValue): string[] => {
  if (isJsonString(value)) {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.flatMap(patternsOf);
  }

  return Object.entries(objectAt(value, "a filter entry")).flatMap(
    ([types, patterns]) =>
      types.split("|").some((type) => type.trim() === "modified")
        ? patternsOf(patterns)
        : []
  );
};

/** The filters `Detect changes` hands to dorny/paths-filter, by name. */
const readFilters = (): Map<string, string[]> => {
  const { jobs } = objectAt(
    readYaml(read(".github/workflows/ci.yml")),
    "ci.yml"
  );

  const { steps } = objectAt(objectAt(jobs, "jobs").changes, "jobs.changes");

  const step = arrayAt(steps, "jobs.changes.steps")
    .map((entry) => objectAt(entry, "a step"))
    .find(({ id }) => id === "filter");

  assert.ok(step, "the changes job has no step with id `filter`");

  const { filters } = objectAt(step.with, "the filter step's `with`");

  const parsed = objectAt(
    readYaml(stringAt(filters, "`filters`")),
    "`filters`"
  );

  return new Map(
    Object.entries(parsed).map(([name, value]) => [name, patternsOf(value)])
  );
};

/** Whether an edit to `file` alone sets the filter's output. */
const covers = (filter: string[], file: string): boolean => {
  const excluded = filter
    .filter((pattern) => pattern.startsWith("!"))
    .some((pattern) => path.matchesGlob(file, pattern.slice(1)));

  return (
    !excluded &&
    filter
      .filter((pattern) => !pattern.startsWith("!"))
      .some((pattern) => path.matchesGlob(file, pattern))
  );
};

/**
 * `entry` and every module of the repository that it imports, directly or not.
 * Only a relative `*.ts` specifier counts, so an import the script writes into
 * its output is not mistaken for one of its own.
 */
const localImports = (entry: string): string[] => {
  const seen = new Set<string>();

  const visit = (file: string): void => {
    if (seen.has(file)) {
      return;
    }

    seen.add(file);

    for (const match of read(file).matchAll(
      /\b(?:from|import)\s*["'](?<specifier>\.{1,2}\/[\w./-]+\.ts)["']/gu
    )) {
      const specifier = match.groups?.specifier ?? "";

      visit(path.posix.join(path.posix.dirname(file), specifier));
    }
  };

  visit(entry);

  return [...seen].toSorted();
};

describe("CI path filters", () => {
  const filters = readFilters();

  // A filter that runs a script has to start its job for a change to that
  // script or to anything it imports, or the change reaches main unchecked.
  for (const [name, entry] of [
    ["check", "scripts/locales/generate-locale-registry.ts"],
    ["check_docs", "scripts/docs/check-docs.ts"],
    ["check_docs", "scripts/docs/check-help-links.ts"],
    ["scan_go", "scripts/vulns/go-vulns.ts"],
    ["scan_dependencies", "scripts/vulns/dependency-vulns.ts"],
    ["test_db_migrations", "scripts/checks/check-migration-locks.ts"],
  ] as const) {
    it(`starts ${name} for ${entry} and every module it imports`, () => {
      const filter = filters.get(name);

      assert.ok(filter, `ci.yml has no ${name} filter`);
      assert.deepEqual(
        localImports(entry).filter((file) => !covers(filter, file)),
        []
      );
    });
  }

  for (const name of ["check", "test_ts"]) {
    it(`starts ${name} for a change to any file of a package under scripts/`, () => {
      const filter = filters.get(name);

      assert.ok(filter, `ci.yml has no ${name} filter`);

      const files = globSync(
        ["scripts/*/*.ts", "scripts/*/*.json", "scripts/*/*.jsonc"],
        { cwd: root }
      );

      assert.ok(files.includes("scripts/checks/ci-path-filters.test.ts"));
      assert.deepEqual(
        files.filter((file) => !covers(filter, file)),
        []
      );
    });
  }

  it("counts a change-type entry only when it applies to an edited file", () => {
    const file = "scripts/docs/check-docs.ts";

    assert.equal(
      covers(patternsOf(["docs/**", { "deleted|renamed": "**" }]), file),
      false
    );
    assert.equal(
      covers(patternsOf(["docs/**", { "added|modified": "scripts/**" }]), file),
      true
    );
  });

  it("starts check for a change to the code buf generates", () => {
    const filter = filters.get("check");

    assert.ok(filter, "ci.yml has no check filter");

    const outputs = ["buf.gen.yaml", "packages/api-client/buf.gen.yaml"]
      .flatMap((file) => {
        const { plugins } = objectAt(readYaml(read(file)), file);

        return arrayAt(plugins, `${file} plugins`).map((plugin) =>
          stringAt(objectAt(plugin, "a plugin").out, `${file} out`)
        );
      })
      .map((out) => path.posix.join(out, "generated.file"));

    assert.deepEqual(
      outputs.filter((file) => !covers(filter, file)),
      []
    );
  });
});
