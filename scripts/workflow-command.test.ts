import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { readErrors } from "./scan-report.ts";
import { annotationCommand } from "./workflow-command.ts";

describe("annotationCommand", () => {
  it("names the file and the line only when it is given them", () => {
    assert.equal(
      annotationCommand("warning", { message: "Bad" }),
      "::warning::Bad"
    );
    assert.equal(
      annotationCommand("error", { file: "a.md", message: "Bad" }),
      "::error file=a.md::Bad"
    );
    assert.equal(
      annotationCommand("error", { file: "a.md", line: 3, message: "Bad" }),
      "::error file=a.md,line=3::Bad"
    );
  });

  it("prints one line that scan-report.ts reads back unchanged", () => {
    for (const message of [
      "100% of it\nin two lines\r\nand a third",
      "a literal %0A, %25, %3A, and %250A",
      "GO-2026-0003: Bad (example.com/b@v1.0.0, fixed in v1.0.1)",
    ]) {
      const command = annotationCommand("error", { message });

      assert.doesNotMatch(command, /[\r\n]/u);
      assert.deepEqual(readErrors(command), [message]);
    }
  });

  it("keeps a file name apart from the properties and the message", () => {
    assert.deepEqual(
      readErrors(
        annotationCommand("error", {
          file: "a,b::c%.md",
          line: 3,
          message: "Bad",
        })
      ),
      ["`a,b::c%.md`: Bad"]
    );
  });
});
