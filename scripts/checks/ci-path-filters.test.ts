import assert from "node:assert/strict";
import { existsSync, globSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { isJsonString } from "@publira/scripts-shared/json-value";
import type { JsonObject, JsonValue } from "@publira/scripts-shared/json-value";

import {
  arrayAt,
  objectAt,
  read,
  readYaml,
  root,
  stringAt,
} from "./repository-yaml.ts";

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

/** The step of `Detect changes` whose id is `id`. */
const readStep = (id: string): JsonObject => {
  const { jobs } = objectAt(
    readYaml(read(".github/workflows/ci.yml")),
    "ci.yml"
  );

  const { steps } = objectAt(objectAt(jobs, "jobs").changes, "jobs.changes");

  const step = arrayAt(steps, "jobs.changes.steps")
    .map((entry) => objectAt(entry, "a step"))
    .find((entry) => entry.id === id);

  assert.ok(step, `the changes job has no step with id \`${id}\``);

  return step;
};

/** The filters `Detect changes` hands to dorny/paths-filter, by name. */
const readFilters = (): Map<string, string[]> => {
  const { filters } = objectAt(
    readStep("filter").with,
    "the filter step's `with`"
  );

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
 * The file each specifier names that the packages the scripts import list in
 * their `exports`.
 */
const workspaceModules = new Map(
  ["e2e", "packages/scripts-shared"].flatMap((directory) => {
    const manifest = objectAt(
      readYaml(read(`${directory}/package.json`)),
      `${directory}/package.json`
    );

    return Object.entries(objectAt(manifest.exports, "exports")).map(
      ([subpath, file]) =>
        [
          path.posix.join(stringAt(manifest.name, "name"), subpath),
          path.posix.join(directory, stringAt(file, subpath)),
        ] as const
    );
  })
);

/**
 * `entry` and every module of the repository it imports, directly or not. Only
 * a relative `*.ts` specifier and one of `workspaceModules` count, so an import
 * the script writes into its output is not mistaken for one of its own.
 */
const localImports = (entry: string): string[] => {
  const seen = new Set<string>();

  const visit = (file: string): void => {
    if (seen.has(file)) {
      return;
    }

    seen.add(file);

    for (const match of read(file).matchAll(
      /\b(?:from|import)\s*["'](?<specifier>[^"']+)["']/gu
    )) {
      const specifier = match.groups?.specifier ?? "";
      const workspaceModule = workspaceModules.get(specifier);

      if (workspaceModule !== undefined) {
        visit(workspaceModule);
      } else if (/^\.{1,2}\/[\w./-]+\.ts$/u.test(specifier)) {
        visit(path.posix.join(path.posix.dirname(file), specifier));
      }
    }
  };

  visit(entry);

  return [...seen].toSorted();
};

/** The variable `Plan jobs` hands the output of the filter `name` in. */
const variableOf = (name: string): string =>
  `PUBLIRA_CI_FILTER_${name.toUpperCase()}`;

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
    ["test_ts", "scripts/checks/e2e-tenant-hosts.test.ts"],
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

  // The stack starts the emulators and no image contains one or what they
  // share, so a change to either runs its unit tests, the stack's own check, and
  // the suite. What the scripts share is in no image and no stack, so a
  // change to it runs its unit tests and the jobs of the scripts importing it.
  for (const [file, expected] of [
    [
      "emulators/stripe/src/server.ts",
      ["check", "format", "test_bash", "test_e2e", "test_ts"],
    ],
    ["emulators/stripe/src/server.test.ts", ["check", "format", "test_ts"]],
    [
      "packages/emulator-shared/src/stand-in.ts",
      ["check", "format", "test_bash", "test_e2e", "test_ts"],
    ],
    [
      "packages/scripts-shared/src/half-width-parentheses.ts",
      ["check", "check_docs", "format", "test_ts"],
    ],
    [
      "packages/scripts-shared/src/json-value.ts",
      [
        "check",
        "check_docs",
        "format",
        "scan_dependencies",
        "scan_go",
        "test_ts",
      ],
    ],
    [
      "packages/scripts-shared/src/workflow-command.ts",
      [
        "check",
        "check_docs",
        "format",
        "scan_dependencies",
        "scan_go",
        "test_db_migrations",
        "test_ts",
      ],
    ],
    ["packages/scripts-shared/package.json", ["check", "format", "test_ts"]],
  ] as const) {
    it(`starts only the jobs that run ${file} for a change to it`, () => {
      assert.ok(existsSync(path.join(root, file)), `${file} does not exist`);
      assert.deepEqual(
        [...filters]
          .flatMap(([name, filter]) => (covers(filter, file) ? [name] : []))
          .toSorted(),
        expected
      );
    });
  }

  it("starts test_ts for a change to a Traefik edge's static settings", () => {
    const filter = filters.get("test_ts");

    assert.ok(filter, "ci.yml has no test_ts filter");
    assert.deepEqual(
      [
        ".devcontainer/compose.yaml",
        "compose.yaml",
        "e2e/compose.yaml",
        "infra/proxy/traefik/traefik.yaml",
        "scripts/dev-env/compose.yaml",
      ].filter((file) => !covers(filter, file)),
      []
    );
  });

  // A job that reads a test file and is not started for it lets a broken test
  // reach main; one that does not read it spends its run on nothing.
  for (const [file, expected] of [
    [
      "server/api/publicapi/catalog_search_handlers_test.go",
      ["check", "format", "lint_go", "test_go"],
    ],
    [
      "server/cmd/publiractl/search_test.go",
      ["check", "format", "lint_go", "test_go"],
    ],
    [
      "server/internal/catalogsearch/search_test.go",
      ["check", "format", "lint_go", "test_go"],
    ],
    // `Test / Rust` runs the Go tests that call the image processing service.
    [
      "server/internal/imageserver/server_test.go",
      ["check", "format", "lint_go", "test_go", "test_rust"],
    ],
    ["apps/email-renderer/src/app.test.ts", ["check", "format", "test_ts"]],
    [
      "apps/web-platform/lib/search-settings.test.ts",
      ["check", "format", "test_ts"],
    ],
    [
      "apps/web-storefront/components/header.test.tsx",
      ["check", "format", "test_ts"],
    ],
    ["packages/utils/src/cn.test.ts", ["check", "format", "test_ts"]],
    ["mobile/test/app_test.dart", ["format", "test_mobile"]],
    ["mobile/test/features/viewer_test.dart", ["format", "test_mobile"]],
    // mobile/integration_test/ imports the helpers, and is what
    // `Test / Mobile E2E` runs.
    [
      "mobile/test/support/pump_until.dart",
      ["format", "test_mobile", "test_mobile_e2e"],
    ],
    [
      "mobile/integration_test/app_test.dart",
      ["format", "test_mobile", "test_mobile_e2e"],
    ],
  ] as const) {
    it(`starts only the jobs that read ${file} for a change to it`, () => {
      assert.deepEqual(
        [...filters]
          .flatMap(([name, filter]) => (covers(filter, file) ? [name] : []))
          .toSorted(),
        expected
      );
    });
  }

  // The script takes a variable that is unset for a filter that did not match,
  // so a name the two spell differently would skip its job without a failure.
  it("hands ci-plan-jobs.sh the output of every filter under the name it reads", () => {
    const names = [...filters.keys()].filter(
      (name) => !["docs_excluded", "tests_excluded"].includes(name)
    );

    const env = Object.entries(
      objectAt(readStep("plan").env, "the plan step's `env`")
    ).filter(([name]) => name.startsWith("PUBLIRA_CI_FILTER_"));

    assert.deepEqual(
      Object.fromEntries(env),
      Object.fromEntries(
        names.map((name) => [
          variableOf(name),
          `\${{ steps.filter.outputs.${name} }}`,
        ])
      )
    );

    const flags = read("scripts/ci-plan-jobs.sh").matchAll(
      /\bflag (?<variable>[A-Z]\w*)/gu
    );

    assert.deepEqual(
      [
        ...new Set([...flags].map((match) => match.groups?.variable)),
      ].toSorted(),
      names.map(variableOf).toSorted()
    );
  });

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
