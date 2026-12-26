import { describe, expect, it } from "vitest";

import { findEnumValue } from "./enum-table";

enum Mode {
  UNSPECIFIED = 0,
  DISABLED = 1,
  IMMEDIATE = 2,
  ADDED_LATER = 3,
}

const table: Record<"disabled" | "immediate", Mode> = {
  disabled: Mode.DISABLED,
  immediate: Mode.IMMEDIATE,
};

describe("findEnumValue", () => {
  it("answers the value a member stands for", () => {
    expect(findEnumValue(table, Mode.DISABLED)).toBe("disabled");
    expect(findEnumValue(table, Mode.IMMEDIATE)).toBe("immediate");
  });

  it("answers nothing for a member no value stands for", () => {
    expect(findEnumValue(table, Mode.UNSPECIFIED)).toBeUndefined();
    expect(findEnumValue(table, Mode.ADDED_LATER)).toBeUndefined();
  });

  it("answers nothing for a response that carried no field", () => {
    expect(findEnumValue(table, undefined)).toBeUndefined();
  });

  it("answers the empty value when the table names one", () => {
    expect(
      findEnumValue({ ...table, "": Mode.UNSPECIFIED }, Mode.UNSPECIFIED)
    ).toBe("");
  });
});
