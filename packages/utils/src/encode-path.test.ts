import { describe, expect, it } from "vitest";

import { encodePath } from "./encode-path";

describe("encodePath", () => {
  it("joins the segments, leaving a public ID as it is", () => {
    expect(
      encodePath("series", "SeedSERSAAA1", "episodes", "SeedEPSDAAA1")
    ).toBe("/series/SeedSERSAAA1/episodes/SeedEPSDAAA1");
  });

  it("keeps a separator in a value inside its own segment", () => {
    expect(encodePath("series", "../settings", "volumes")).toBe(
      "/series/..%2Fsettings/volumes"
    );
    expect(encodePath("series", "a?b=1#c")).toBe("/series/a%3Fb%3D1%23c");
  });
});
