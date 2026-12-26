import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { fullStopEllipses } from "./ellipsis.ts";

describe("fullStopEllipses", () => {
  it("reports each run of full stops with the text around it", () => {
    assert.deepEqual(fullStopEllipses("Saving..."), ["Saving..."]);
    assert.deepEqual(
      fullStopEllipses("Use /... for a page here. Loading episodes...."),
      ["Use /... for", "episodes...."]
    );
  });

  it("reports a run inside a variant", () => {
    assert.deepEqual(
      fullStopEllipses(
        ".input {$count :integer}\n.match $count\none {{Adding...}}\n* {{Adding…}}"
      ),
      ["{{Adding...}}\n*"]
    );
  });

  it("leaves the ellipsis character and other full stops alone", () => {
    assert.deepEqual(fullStopEllipses("Saving…"), []);
    assert.deepEqual(fullStopEllipses("Saved. Version 1.0.0 is out."), []);
    assert.deepEqual(
      fullStopEllipses(".input {$count :integer}\n{{{$count} items}}"),
      []
    );
  });
});
