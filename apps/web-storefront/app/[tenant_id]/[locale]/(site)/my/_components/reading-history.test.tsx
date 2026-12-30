// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AgeRatingConfirmationProvider } from "#lib/age-rating-confirmation";
import type {
  EpisodeInProgressItem,
  EpisodeReadItem,
} from "#lib/reading-history";

import { ReadingHistorySection } from "./reading-history";

const { mockListMyEpisodeReads, mockListMyEpisodesInProgress } = vi.hoisted(
  () => ({
    mockListMyEpisodeReads: vi.fn(),
    mockListMyEpisodesInProgress: vi.fn(),
  })
);

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("11111111-1111-4111-8111-111111111111"),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/tenant", () => ({
  getTenantDisplayTimeZone: () => Promise.resolve("UTC"),
}));

vi.mock("#lib/auth-session", () => ({
  redirectToLogin: vi.fn(),
}));

vi.mock("#lib/reading-history", () => ({
  listMyEpisodeReads: mockListMyEpisodeReads,
  listMyEpisodesInProgress: mockListMyEpisodesInProgress,
}));

// `<Message>` is an async Server Component, which the client renderer cannot
// mount. It resolves through the real catalog here, so the assertions stay on
// the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#components/locale-link", () => ({
  LocaleLink: ({
    children,
    href,
    ...props
  }: { children: ReactNode; href: string } & ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const inProgress: EpisodeInProgressItem = {
  episode: { orderIndex: 3, publicId: "EPISODE_003", title: "The third night" },
  pageCount: 12,
  pageNumber: 4,
  series: { publicId: "SERIES_001", title: "A long night" },
};

const finished: EpisodeReadItem = {
  episode: {
    orderIndex: 2,
    publicId: "EPISODE_002",
    title: "The second night",
  },
  readAt: "2026-09-08T01:02:03Z",
  series: { publicId: "SERIES_001", title: "A long night" },
};

const answerReads = (
  reads: EpisodeReadItem[],
  tokens: { nextToken?: string; previousToken?: string } = {}
) => {
  mockListMyEpisodeReads.mockResolvedValue({
    nextToken: "",
    ok: true,
    previousToken: "",
    reads,
    ...tokens,
  });
};

const renderSection = async (token?: string) => {
  render(
    <AgeRatingConfirmationProvider cookieName="age_rating">
      {await ReadingHistorySection({
        searchParams: Promise.resolve(token ? { token } : {}),
      })}
    </AgeRatingConfirmationProvider>
  );
};

const row = (title: string) =>
  screen
    .getAllByRole("listitem")
    .find((item) => within(item).queryByRole("link", { name: title }));

const emptyState = () => screen.queryByText("No reading history yet");

const inProgressHeading = () =>
  screen.queryByRole("heading", {
    name: "In progress",
  });

const finishedHeading = () =>
  screen.queryByRole("heading", {
    name: "Finished",
  });

describe("ReadingHistorySection", () => {
  beforeEach(() => {
    answerReads([]);
    mockListMyEpisodesInProgress.mockResolvedValue({ episodes: [], ok: true });
  });

  afterEach(cleanup);

  it("offers an unfinished episode to a reader who has finished nothing", async () => {
    mockListMyEpisodesInProgress.mockResolvedValue({
      episodes: [inProgress],
      ok: true,
    });

    await renderSection();

    expect(
      screen
        .getByRole("link", { name: "#3 The third night" })
        .getAttribute("href")
    ).toBe("/series/SERIES_001/episodes/EPISODE_003");
    expect(inProgressHeading()).not.toBeNull();
    expect(finishedHeading()).toBeNull();
    expect(emptyState()).toBeNull();
  });

  it("tells an unfinished episode from a finished one", async () => {
    mockListMyEpisodesInProgress.mockResolvedValue({
      episodes: [inProgress],
      ok: true,
    });
    answerReads([finished]);

    await renderSection();

    expect(row("#3 The third night")?.textContent).toContain("Page 4 of 12");
    expect(row("#2 The second night")?.textContent).toContain("Finished");
    expect(finishedHeading()).not.toBeNull();
  });

  it("keeps the empty state for a reader who has opened nothing", async () => {
    await renderSection();

    expect(emptyState()).not.toBeNull();
    expect(inProgressHeading()).toBeNull();
    expect(finishedHeading()).toBeNull();
  });

  it("leaves the episodes in progress off the later pages of the history", async () => {
    mockListMyEpisodesInProgress.mockResolvedValue({
      episodes: [inProgress],
      ok: true,
    });
    answerReads([finished], { previousToken: "previous" });

    await renderSection("next");

    expect(inProgressHeading()).toBeNull();
    expect(finishedHeading()).not.toBeNull();
  });

  it("shows the episodes in progress again on the first page reached by its token", async () => {
    mockListMyEpisodesInProgress.mockResolvedValue({
      episodes: [inProgress],
      ok: true,
    });
    answerReads([finished], { nextToken: "next" });

    await renderSection("previous");

    expect(inProgressHeading()).not.toBeNull();
  });

  it("keeps the finished episodes when the ones in progress could not be read", async () => {
    mockListMyEpisodesInProgress.mockResolvedValue({
      message: "Try again later.",
      ok: false,
    });
    answerReads([finished]);

    await renderSection();

    expect(screen.getByText("Try again later.")).toBeDefined();
    expect(row("#2 The second night")).toBeDefined();
  });

  it("does not call the history empty when the episodes in progress could not be read", async () => {
    mockListMyEpisodesInProgress.mockResolvedValue({
      message: "Try again later.",
      ok: false,
    });

    await renderSection();

    expect(emptyState()).toBeNull();
  });
});
