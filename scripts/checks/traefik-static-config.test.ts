import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describe, it } from "node:test";

import {
  isJsonObject,
  isJsonString,
} from "../../packages/scripts-shared/src/json-value.ts";
import type { JsonValue } from "../../packages/scripts-shared/src/json-value.ts";
import {
  arrayAt,
  objectAt,
  read,
  readYaml,
  root,
  stringAt,
} from "./repository-yaml.ts";

// Absolute path avoids PATH lookup (oxlint sonarjs/no-os-command-from-path).
const GIT = "/usr/bin/git";

const staticConfig = "infra/proxy/traefik/traefik.yaml";

/** What each edge sets for itself: where it listens, and the dashboard. */
const isOwnSetting = (name: string): boolean =>
  name === "entrypoints.web.address" || name.startsWith("api.");

/**
 * The settings of a static configuration file as the flags that spell them.
 * Names are lowercased because Traefik reads both spellings without case.
 */
const flagsOf = (value: JsonValue, name = ""): [string, string][] => {
  if (isJsonObject(value)) {
    return Object.entries(value).flatMap(([key, child]) =>
      flagsOf(child, name === "" ? key : `${name}.${key}`)
    );
  }

  return [
    [
      name.toLowerCase(),
      Array.isArray(value) ? value.join(",") : String(value),
    ],
  ];
};

const parseFlag = (flag: string): [string, string] => {
  const match = /^--(?<name>[^=]+)=(?<value>.*)$/u.exec(flag);

  assert.ok(match?.groups, `${flag} is not a --name=value flag`);

  return [match.groups.name?.toLowerCase() ?? "", match.groups.value ?? ""];
};

const sharedSettings = (
  settings: readonly [string, string][]
): Record<string, string> =>
  Object.fromEntries(settings.filter(([name]) => !isOwnSetting(name)));

interface Edge {
  readonly file: string;
  readonly flags: readonly string[];
  readonly service: string;
}

/** Every Compose service that gives Traefik its static settings as flags. */
const edges: readonly Edge[] = execFileSync(
  GIT,
  ["ls-files", "-z", "--", "compose*.yaml", "**/compose*.yaml"],
  { cwd: root, encoding: "utf-8" }
)
  .split("\0")
  .filter((file) => file !== "")
  .flatMap((file) => {
    const { services } = objectAt(readYaml(read(file)), file);

    return Object.entries(objectAt(services, `${file} services`)).flatMap(
      ([service, value]) => {
        const { command, image } = objectAt(value, `${file} ${service}`);

        if (
          !isJsonString(image) ||
          !image.startsWith("traefik:") ||
          command === undefined
        ) {
          return [];
        }

        const where = `${file} ${service} command`;

        return [
          {
            file,
            service,
            flags: arrayAt(command, where).map((flag) => stringAt(flag, where)),
          },
        ];
      }
    );
  });

describe("Traefik static configuration", () => {
  const expected = sharedSettings(flagsOf(readYaml(read(staticConfig))));

  it("reads the entry point's settings and the edges that copy them", () => {
    assert.equal(
      expected["entrypoints.web.http.middlewares"],
      "strip-trace-context@file,strip-forwarded@file"
    );
    assert.deepEqual(edges.map(({ file }) => file).toSorted(), [
      ".devcontainer/compose.yaml",
      "compose.yaml",
      "e2e/compose.yaml",
      "scripts/dev-env/compose.yaml",
    ]);
  });

  // Traefik reads either a file or flags, never both, so an edge that sets its
  // own listen address has to repeat every other setting.
  for (const { file, flags, service } of edges) {
    it(`is repeated in full by the ${service} service of ${file}`, () => {
      assert.deepEqual(sharedSettings(flags.map(parseFlag)), expected);
    });
  }
});
