import { describe, expect, it } from "vitest";

import { parseForgotPasswordSearchParams } from "./search-params";

describe("parseForgotPasswordSearchParams", () => {
  it("reads the requested flag", () => {
    expect(parseForgotPasswordSearchParams({ requested: "done" })).toEqual({
      requested: true,
    });
  });

  it("drops an unknown requested value", () => {
    expect(parseForgotPasswordSearchParams({ requested: "yes" })).toEqual({
      requested: false,
    });
  });
});
