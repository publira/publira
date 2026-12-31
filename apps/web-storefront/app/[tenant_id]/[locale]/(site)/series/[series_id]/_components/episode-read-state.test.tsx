// @vitest-environment jsdom

import { Code, ConnectError } from "@publira/api-client/errors";
import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EpisodeItem } from "#lib/catalog";

import {
  EpisodeReadMark,
  EpisodeReadMarkPlaceholder,
  EpisodeReadMarker,
} from "./episode-read-state";
import { EpisodeReadStateErrorCatch } from "./episode-read-state-error-catch";

const { mockGetMySeriesProgress } = vi.hoisted(() => ({
  mockGetMySeriesProgress: vi.fn(),
}));

vi.mock("#lib/reading-progress", () => ({
  getMySeriesProgress: mockGetMySeriesProgress,
}));

vi.mock("#lib/locale", () => ({
  getLocale: vi.fn(() => Promise.resolve("en")),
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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const episode = (orderIndex: number): EpisodeItem => ({
  orderIndex,
  id: `episode-${orderIndex}`,
  locale: "en",
  price: 0,
  publicId: `EPISODE_00${orderIndex}`,
  publishedAt: "2026-09-01T00:00:00Z",
  purchaseSurface: "all",
  status: "published",
  title: `Episode ${orderIndex}`,
});

const EPISODES = [episode(1), episode(2)];

const Throwing = () => {
  throw new ConnectError("handler panicked", Code.Internal);
};

const markProps = {
  episodePublicId: "EPISODE_001",
  episodes: EPISODES,
  seriesId: "SERIES_ID",
  tenantId: "TENANT_ID",
};

const markerProps = {
  episodePublicId: "EPISODE_001",
  seriesId: "SERIES_ID",
  tenantId: "TENANT_ID",
};

describe("EpisodeReadMark", () => {
  it("throws on a failure the progress read could not classify instead of drawing the empty mark", async () => {
    const failure = new ConnectError("handler panicked", Code.Internal);
    mockGetMySeriesProgress.mockRejectedValue(failure);

    await expect(EpisodeReadMark(markProps)).rejects.toBe(failure);
  });

  it("draws the empty mark when the API answers that it could not read the progress", async () => {
    mockGetMySeriesProgress.mockResolvedValue({
      message: "Could not read your progress.",
      ok: false,
    });

    const { container } = render(await EpisodeReadMark(markProps));

    expect(container.querySelector("[data-finished]")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("marks a finished episode", async () => {
    mockGetMySeriesProgress.mockResolvedValue({
      finishedEpisodePublicIds: ["EPISODE_001"],
      ok: true,
      progress: null,
      signedIn: true,
    });

    const { container } = render(await EpisodeReadMark(markProps));

    expect(container.querySelector("[data-finished]")).not.toBeNull();
  });
});

describe("EpisodeReadMarker", () => {
  it("throws on a failure the progress read could not classify instead of rendering nothing", async () => {
    const failure = new ConnectError("handler panicked", Code.Internal);
    mockGetMySeriesProgress.mockRejectedValue(failure);

    await expect(EpisodeReadMarker(markerProps)).rejects.toBe(failure);
  });
});

describe("an episode row whose read mark throws", () => {
  it("keeps the row, with the empty mark in place of the failed one", () => {
    // React reports a caught render error on the console; the throw is the
    // point of this test.
    vi.spyOn(console, "error").mockImplementation(() => {});

    const { container } = render(
      <ol>
        <li>
          <EpisodeReadStateErrorCatch fallback={<EpisodeReadMarkPlaceholder />}>
            <Throwing />
          </EpisodeReadStateErrorCatch>
          <span>Episode 1</span>
        </li>
      </ol>
    );

    expect(
      container.querySelector('li > span[aria-hidden="true"]')
    ).not.toBeNull();
    expect(screen.getByText("Episode 1")).toBeTruthy();
  });
});
