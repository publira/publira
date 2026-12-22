// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EpisodeContext } from "./episode-context";

const { mockGetEpisode, mockGetSeries } = vi.hoisted(() => ({
  mockGetEpisode: vi.fn(),
  mockGetSeries: vi.fn(),
}));

vi.mock("#lib/episode", () => ({ getEpisode: mockGetEpisode }));

vi.mock("#lib/series", () => ({ getSeries: mockGetSeries }));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

const renderContext = async () =>
  render(
    <p>
      {await EpisodeContext({
        episodePublicId: "EP001",
        seriesPublicId: "SERIES001",
      })}
    </p>
  );

beforeEach(() => {
  mockGetEpisode.mockResolvedValue({
    episode: { title: "Chapter 1" },
    ok: true,
  });
  mockGetSeries.mockResolvedValue({
    ok: true,
    series: { title: "Moonlit Harbor" },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("EpisodeContext", () => {
  it("names the series and the episode by their titles", async () => {
    await renderContext();

    expect(screen.getByText("Moonlit Harbor › Chapter 1")).toBeTruthy();
  });

  it("puts the public ID in place of the title whose read failed alone", async () => {
    mockGetEpisode.mockResolvedValue({ message: "Unavailable", ok: false });

    await renderContext();

    expect(screen.getByText("Moonlit Harbor › EP001")).toBeTruthy();
  });

  it("answers not found when the episode does not exist", async () => {
    mockGetEpisode.mockResolvedValue({ notFound: true, ok: false });

    await expect(renderContext()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
