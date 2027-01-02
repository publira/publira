// @vitest-environment jsdom

import { cleanup, render as renderBase, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import { EpisodeCreditsRangeResult } from "./episode-credits-range-result";

const episodes = Array.from({ length: 40 }, (_, index) => ({
  id: `EP${String(index + 1).padStart(2, "0")}-ID`,
  published: false,
  publicId: `EP${String(index + 1).padStart(2, "0")}`,
  title: `Episode ${index + 1}`,
}));

const render = (
  result: Parameters<typeof EpisodeCreditsRangeResult>[0]["result"]
) =>
  renderBase(
    <EpisodeCreditsRangeResult episodes={episodes} result={result} />,
    {
      wrapper: ({ children }) => (
        <AdminLocaleTestProvider locale="en">
          {children}
        </AdminLocaleTestProvider>
      ),
    }
  );

afterEach(cleanup);

describe("EpisodeCreditsRangeResult", () => {
  it("lists the episodes the operation wrote on, in the order they were changed", () => {
    render({
      changedEpisodeIds: ["EP01-ID", "EP02-ID", "EP11-ID"],
      ok: true,
      reopenedEpisodeCount: 0,
      unchangedEpisodes: [],
    });

    expect(screen.getByText("Changed 3 episodes")).toBeDefined();
    expect(screen.getByText("Episode 1")).toBeDefined();
    expect(screen.getByText("Episode 2")).toBeDefined();
    expect(screen.getByText("Episode 11")).toBeDefined();
    expect(screen.queryByText("Episode 12")).toBeNull();
  });

  it("says how many of the changed episodes are back in review", () => {
    render({
      changedEpisodeIds: ["EP01-ID", "EP02-ID", "EP11-ID"],
      ok: true,
      reopenedEpisodeCount: 2,
      unchangedEpisodes: [],
    });

    expect(
      screen.getByText(
        "2 of them had been approved. They are in review again and will not be published until a Tenant admin approves them."
      )
    ).toBeDefined();
  });

  it("lists skipped episodes with the reason the server gave", () => {
    render({
      changedEpisodeIds: ["EP01-ID"],
      ok: true,
      reopenedEpisodeCount: 0,
      unchangedEpisodes: [
        { episodeId: "EP07-ID", reason: "credited_on_the_episode" },
        { episodeId: "EP08-ID", reason: "not_credited" },
        { episodeId: "EP09-ID", reason: "already_credited" },
      ],
    });

    expect(screen.getByText("Left 3 episodes unchanged")).toBeDefined();
    expect(
      screen.getByText("Episode 7 — Credited on this episode only")
    ).toBeDefined();
    expect(screen.getByText("Episode 8 — Not credited")).toBeDefined();
    expect(screen.getByText("Episode 9 — Already credited")).toBeDefined();
  });

  it("says only that an episode is unchanged for a reason it does not know", () => {
    render({
      changedEpisodeIds: ["EP01-ID"],
      ok: true,
      reopenedEpisodeCount: 0,
      unchangedEpisodes: [{ episodeId: "EP07-ID", reason: "unspecified" }],
    });

    expect(screen.getByText("Episode 7 — Unchanged")).toBeDefined();
  });

  it("shows the ID of an episode missing from the list", () => {
    render({
      changedEpisodeIds: ["EP98-ID"],
      ok: true,
      reopenedEpisodeCount: 0,
      unchangedEpisodes: [{ episodeId: "EP99-ID", reason: "not_credited" }],
    });

    expect(screen.getByText("EP98-ID")).toBeDefined();
    expect(screen.getByText("EP99-ID — Not credited")).toBeDefined();
  });

  it("says nothing changed when every selected episode was skipped", () => {
    render({
      changedEpisodeIds: [],
      ok: true,
      reopenedEpisodeCount: 0,
      unchangedEpisodes: [{ episodeId: "EP01-ID", reason: "already_credited" }],
    });

    expect(screen.getByText("No episodes were changed.")).toBeDefined();
    expect(screen.queryByText("Changed 0 episodes")).toBeNull();
    expect(screen.getByText("Episode 1 — Already credited")).toBeDefined();
  });
});
