import { describe, expect, it } from "vitest";

import { episodeLoginHref } from "./access-gate";

describe("episodeLoginHref", () => {
  it("returns the reader to the episode after signing in", () => {
    expect(episodeLoginHref("SERIES_001", "EP_010")).toBe(
      "/login?returnTo=%2Fseries%2FSERIES_001%2Fepisodes%2FEP_010"
    );
  });
});
