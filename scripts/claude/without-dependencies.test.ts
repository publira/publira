import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

describe("the hooks in a checkout without node_modules", () => {
  const checkout = mkdtempSync(path.join(tmpdir(), "claude-hooks-"));

  before(() => {
    cpSync(import.meta.dirname, checkout, {
      filter: (source) => path.basename(source) !== "node_modules",
      recursive: true,
    });
  });

  after(() => {
    rmSync(checkout, { force: true, recursive: true });
  });

  for (const hook of ["claude-commit-trailer.ts", "worktree-deps.ts"]) {
    it(`starts ${hook}`, () => {
      const { status, stderr } = spawnSync(
        process.execPath,
        [path.join(checkout, hook)],
        { cwd: checkout, encoding: "utf-8", input: "{}" }
      );

      assert.equal(status, 0, stderr);
    });
  }
});
