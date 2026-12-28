import assert from "node:assert/strict";
import { globSync } from "node:fs";
import { describe, it } from "node:test";

import {
  adminHostname,
  SCENARIO_TENANTS,
  siteHostname,
} from "../../e2e/src/tenant-hosts.ts";
import { read, root } from "./repository-yaml.ts";

const listFile = "e2e/src/tenant-hosts.ts";

interface SeededHost {
  readonly file: string;
  readonly hostname: string;
}

/**
 * Every tenant host the scenario seeds store, each written as
 * `'<host name>:' || :'tenant_port'`.
 */
const seededHosts: readonly SeededHost[] = globSync(
  "db/seeds/scenarios/*.sql",
  {
    cwd: root,
  }
).flatMap((file) =>
  [...read(file).matchAll(/'(?<hostname>[^'\s]+):' \|\| :'tenant_port'/gu)].map(
    (match) => ({ file, hostname: match.groups?.hostname ?? "" })
  )
);

describe("E2E tenant hosts", () => {
  it("lists every host a scenario seed stores", () => {
    const listed = new Set([
      ...SCENARIO_TENANTS.map(siteHostname),
      ...SCENARIO_TENANTS.map(adminHostname),
    ]);

    assert.ok(seededHosts.length > 0, "no scenario seed stores a host");
    assert.deepEqual(
      seededHosts.flatMap(({ file, hostname }) =>
        listed.has(hostname) ? [] : [`${hostname} of ${file}`]
      ),
      [],
      `missing from SCENARIO_TENANTS in ${listFile}`
    );
  });

  it("lists no tenant that no scenario seed stores", () => {
    const seeded = new Set(seededHosts.map(({ hostname }) => hostname));

    assert.deepEqual(
      SCENARIO_TENANTS.filter((tenant) => !seeded.has(siteHostname(tenant))),
      [],
      `in SCENARIO_TENANTS of ${listFile}, but in no file of db/seeds/scenarios`
    );
  });
});
