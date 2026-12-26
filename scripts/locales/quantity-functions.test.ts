import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  quantityProblems,
  unannotatedQuantities,
} from "./quantity-functions.ts";

describe("unannotatedQuantities", () => {
  it("reports a quantity placed without a function", () => {
    assert.deepEqual(unannotatedQuantities("Up to {$count} items."), ["count"]);
    assert.deepEqual(unannotatedQuantities("Page {$first} of { $total }"), [
      "first",
      "total",
    ]);
  });

  it("accepts a function on the placeholder", () => {
    assert.deepEqual(
      unannotatedQuantities("{$count :integer} of {$max :number}"),
      []
    );
  });

  it("accepts a function on the declaration of the variable", () => {
    assert.deepEqual(
      unannotatedQuantities(
        ".input {$count :integer}\n.match $count\none {{{$count} item}}\n* {{{$count} items}}"
      ),
      []
    );
  });

  it("reports a declaration that gives the variable no function", () => {
    assert.deepEqual(
      unannotatedQuantities(".input {$count}\n{{{$count} items}}"),
      ["count"]
    );
  });

  it("reports one placement left out beside an annotated one", () => {
    assert.deepEqual(
      unannotatedQuantities("{$count :integer} shown of {$count}"),
      ["count"]
    );
  });

  it("leaves text variables and escaped braces alone", () => {
    assert.deepEqual(unannotatedQuantities("{$name}: {$price}"), []);
    assert.deepEqual(unannotatedQuantities(String.raw`Write \{$count\}`), []);
  });
});

describe("quantityProblems", () => {
  it("names the key and the variable of each message", () => {
    assert.deepEqual(
      quantityProblems({
        admin: { audit: { page_size: "Up to {$count}", title: "Audit log" } },
      }),
      [
        "admin.audit.page_size: $count is a quantity; write it with a number function, as in {$count :integer}",
      ]
    );
  });

  it("checks the mobile namespace", () => {
    assert.deepEqual(quantityProblems({ mobile: { unread: "{$count}" } }), [
      "mobile.unread: $count is a quantity; write it with a number function, as in {$count :integer}",
    ]);
  });
});
