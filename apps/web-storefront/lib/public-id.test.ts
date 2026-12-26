import { describe, expect, it } from "vitest";

import { publicIdSchema } from "./public-id";

describe("publicIdSchema", () => {
  it("trims and accepts twelve Base58 characters", () => {
    expect(publicIdSchema.parse(" SeedSERSAAA1 ")).toBe("SeedSERSAAA1");
  });

  it("rejects a value of another length", () => {
    for (const value of ["", "SeedSERSAAA", "SeedSERSAAA11"]) {
      expect(publicIdSchema.safeParse(value).success).toBe(false);
    }
  });

  it("rejects a character Base58 leaves out", () => {
    for (const value of [
      "0eedSERSAAA1",
      "OeedSERSAAA1",
      "IeedSERSAAA1",
      "leedSERSAAA1",
      "../SERSAAA12",
    ]) {
      expect(publicIdSchema.safeParse(value).success).toBe(false);
    }
  });

  it("rejects the generateStaticParams placeholder and a non-string", () => {
    for (const value of ["__placeholder__", ["SeedSERSAAA1"], undefined]) {
      expect(publicIdSchema.safeParse(value).success).toBe(false);
    }
  });
});
