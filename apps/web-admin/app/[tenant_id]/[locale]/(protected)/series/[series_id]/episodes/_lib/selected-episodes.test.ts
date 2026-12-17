import { describe, expect, it } from "vitest";

import {
  episodesSelectedInReadingOrder,
  selectedEpisodesInSeries,
} from "./selected-episodes";

const episodes = Array.from({ length: 40 }, (_, index) => ({
  id: `EP${String(index + 1).padStart(2, "0")}`,
  title: `Episode ${index + 1}`,
}));

describe("episodesSelectedInReadingOrder", () => {
  it("keeps episodes 1–11 of a 40-episode series and nothing after episode 11", () => {
    const selected = episodesSelectedInReadingOrder(
      episodes,
      episodes.slice(0, 11).map((episode) => episode.id)
    );

    expect(selected).toHaveLength(11);
    expect(selected.at(0)?.id).toBe("EP01");
    expect(selected.at(-1)?.id).toBe("EP11");
    expect(selected.some((episode) => episode.id === "EP12")).toBe(false);
  });

  it("returns a sparse selection in reading order, not in check order", () => {
    expect(
      episodesSelectedInReadingOrder(episodes, ["EP11", "EP01", "EP07"]).map(
        (episode) => episode.id
      )
    ).toEqual(["EP01", "EP07", "EP11"]);
  });

  it("drops ids that are not in the series", () => {
    expect(
      episodesSelectedInReadingOrder(episodes, ["MISSING", "EP07"])
    ).toEqual([{ id: "EP07", title: "Episode 7" }]);
  });

  it("is empty when nothing checked is on the series", () => {
    expect(episodesSelectedInReadingOrder(episodes, [])).toEqual([]);
    expect(episodesSelectedInReadingOrder(episodes, ["MISSING"])).toEqual([]);
  });
});

describe("selectedEpisodesInSeries", () => {
  it("returns every checked episode in reading order", () => {
    expect(selectedEpisodesInSeries(episodes, ["EP11", "EP01"])).toEqual({
      episodes: [
        { id: "EP01", title: "Episode 1" },
        { id: "EP11", title: "Episode 11" },
      ],
      ok: true,
    });
  });

  it("counts an episode checked twice once", () => {
    expect(selectedEpisodesInSeries(episodes, ["EP07", "EP07"])).toEqual({
      episodes: [{ id: "EP07", title: "Episode 7" }],
      ok: true,
    });
  });

  it("refuses a selection with an episode the series no longer has", () => {
    expect(selectedEpisodesInSeries(episodes, ["EP07", "MISSING"])).toEqual({
      ok: false,
      reason: "changed",
    });
    expect(selectedEpisodesInSeries(episodes, ["MISSING"])).toEqual({
      ok: false,
      reason: "changed",
    });
  });

  it("refuses an empty selection", () => {
    expect(selectedEpisodesInSeries(episodes, [])).toEqual({
      ok: false,
      reason: "empty",
    });
  });
});
