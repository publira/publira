// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EpisodeInReviewItem } from "#lib/episode-review";

import { EpisodesInReviewList } from "./episodes-in-review-list";

vi.mock("#lib/messages", () => ({
  getMessagesFor: () =>
    Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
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

vi.mock("next/link", () => ({
  default: ({ children, href }: ComponentProps<"a">) => (
    <a href={href}>{children}</a>
  ),
}));

const episode = (
  number: number,
  overrides: Partial<EpisodeInReviewItem> = {}
): EpisodeInReviewItem => ({
  episodePublicId: `EP${number}`,
  episodeTitle: `Episode ${number}`,
  returnedBefore: false,
  scheduledAt: "2026-11-10T10:00:00Z",
  seriesPublicId: "SR001",
  seriesTitle: "Series 1",
  submittedAt: "2026-11-03T09:30:00Z",
  submittedByName: "Editor",
  ...overrides,
});

const renderList = async (
  props: Partial<ComponentProps<typeof EpisodesInReviewList>>
) =>
  render(
    await EpisodesInReviewList({
      episodes: [],
      locale: "en",
      timeZone: "UTC",
      ...props,
    })
  );

/** The rows under the heading row. */
const bodyRows = () => screen.getAllByRole("row").slice(1);

afterEach(() => {
  cleanup();
});

describe("EpisodesInReviewList", () => {
  it("lists every episode it is given, in that order, each opening its edit screen", async () => {
    const episodes = Array.from({ length: 12 }, (_, index) =>
      episode(index + 1)
    );

    await renderList({ episodes });

    expect(
      bodyRows().map((row) =>
        within(row).getByRole("link").getAttribute("href")
      )
    ).toEqual(
      episodes.map(
        ({ episodePublicId }) => `/series/SR001/episodes/${episodePublicId}`
      )
    );
  });

  it("says who submitted an episode and when, and marks one returned before", async () => {
    await renderList({
      episodes: [episode(1, { returnedBefore: true }), episode(2)],
    });

    const [returned, first] = bodyRows();

    expect(
      within(returned)
        .getAllByRole("cell")
        .map(({ textContent }) => textContent)
    ).toEqual([
      "Series 1",
      "Episode 1Returned before",
      expect.stringContaining("10:00"),
      "Editor",
      expect.stringContaining("9:30"),
    ]);
    expect(within(first).queryByText("Returned before")).toBeNull();
  });

  it("shows a dash for an episode nobody is known to have submitted", async () => {
    await renderList({ episodes: [episode(1, { submittedByName: "" })] });

    expect(screen.getByRole("cell", { name: "—" })).toBeTruthy();
  });

  it("says that nothing waits when the whole list is empty", async () => {
    await renderList({});

    expect(screen.getByText("No episodes are waiting for review")).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("keeps the pager on a page whose episodes were all decided", async () => {
    await renderList({ previousHref: "?token=PREVIOUS" });

    expect(screen.queryByText("No episodes are waiting for review")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Previous" }).getAttribute("href")
    ).toBe("?token=PREVIOUS");
  });

  it("reports a list that could not be read instead of an empty one", async () => {
    await renderList({ listErrorMessage: "Could not connect." });

    expect(screen.getByText("Could not connect.")).toBeTruthy();
    expect(screen.queryByText("No episodes are waiting for review")).toBeNull();
  });
});
