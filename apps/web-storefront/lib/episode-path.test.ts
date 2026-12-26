import { describe, expect, it } from "vitest";

import { episodePath } from "./episode-path";

describe("episodePath", () => {
  it("puts the episode under its series, without a locale prefix", () => {
    expect(episodePath("SeriesAAAAA1", "EpisodeAAAA1")).toBe(
      "/series/SeriesAAAAA1/episodes/EpisodeAAAA1"
    );
  });
});
