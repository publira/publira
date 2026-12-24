import { describe, expect, it } from "vitest";

import { parseContactSentSearchParams } from "./search-params";

describe("parseContactSentSearchParams", () => {
  it("reads the reference the form's Action put in the query", () => {
    expect(parseContactSentSearchParams({ reference: "7K3MA-9QXTB" })).toEqual({
      reference: "7K3MA-9QXTB",
    });
  });

  it.each([
    ["no reference", undefined],
    ["an empty reference", ""],
    ["text that is not a reference", "Call 0120-000-000"],
    ["a reference without its hyphen", "7K3MA9QXTB"],
    ["letters a reference never uses", "ILOU0-ILOU0"],
    ["text after a reference", "7K3MA-9QXTB now"],
    ["two different references", ["7K3MA-9QXTB", "00000-00000"]],
  ])("reads %s as none", (_name, reference) => {
    expect(parseContactSentSearchParams({ reference })).toEqual({
      reference: "",
    });
  });
});
