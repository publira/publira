import assert from "node:assert/strict";
import { describe, it } from "node:test";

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
});
