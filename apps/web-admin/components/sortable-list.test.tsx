import { describe, expect, it } from "vitest";

import { withItemMoved } from "./sortable-list";
import { dropEvent } from "./sortable-list.testing";

const first = { id: "ROW001", name: "First" };
const second = { id: "ROW002", name: "Second" };
const third = { id: "ROW003", name: "Third" };
const rows = [first, second, third];

const rowId = (row: { id: string }) => row.id;

describe("withItemMoved", () => {
  it("moves an item forward to where it was dropped", () => {
    expect(withItemMoved(rows, rowId, dropEvent("ROW001", "ROW003"))).toEqual([
      second,
      third,
      first,
    ]);
  });

  it("moves an item backward to where it was dropped", () => {
    expect(withItemMoved(rows, rowId, dropEvent("ROW003", "ROW001"))).toEqual([
      third,
      first,
      second,
    ]);
  });

  // The lists compare the two arrays by identity to skip the write.
  it("returns the array it was given when the item is dropped where it started", () => {
    expect(withItemMoved(rows, rowId, dropEvent("ROW002", "ROW002"))).toBe(
      rows
    );
  });

  it("returns the array it was given when the drag is cancelled", () => {
    expect(
      withItemMoved(
        rows,
        rowId,
        dropEvent("ROW001", "ROW003", { canceled: true })
      )
    ).toBe(rows);
  });
});
