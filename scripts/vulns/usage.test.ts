import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, it } from "node:test";

const SCRIPTS = [
  "dependency-vulns.ts",
  "go-vulns.ts",
  "image-vulns.ts",
  "scan-report.ts",
];

describe("a scanner script started without its arguments", () => {
  for (const script of SCRIPTS) {
    it(`prints the usage of ${script} and exits with 2`, () => {
      const { status, stderr, stdout } = spawnSync(
        process.execPath,
        [path.join(import.meta.dirname, script)],
        { encoding: "utf-8", input: "" }
      );

      assert.equal(status, 2);
      assert.equal(stdout, "");
      assert.match(
        stderr,
        new RegExp(`^usage: node scripts/vulns/${script} [^\\n]+\\n$`, "u")
      );
    });
  }
});
