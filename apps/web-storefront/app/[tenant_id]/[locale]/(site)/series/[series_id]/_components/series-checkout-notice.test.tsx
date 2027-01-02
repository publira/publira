// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EpisodeItem, VolumeItem } from "#lib/catalog";
import { renderServerTree } from "#lib/render-server-tree";

import { SeriesCheckoutNotice } from "./series-checkout-notice";

const { mockGetMySeriesPurchaseState } = vi.hoisted(() => ({
  mockGetMySeriesPurchaseState: vi.fn(),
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

vi.mock("#lib/series-purchases", () => ({
  getMySeriesPurchaseState: mockGetMySeriesPurchaseState,
}));

const COMPLETE = "Your purchase is complete. The episodes are ready to read.";

const CONFIRMING =
  "We are confirming your payment. The episodes open once the purchase is applied.";

const episode = (
  orderIndex: number,
  overrides: Partial<EpisodeItem> = {}
): EpisodeItem => ({
  id: `EPISODE_ID_${orderIndex}`,
  locale: "en",
  orderIndex,
  price: 300,
  publicId: `EPISODE_00${orderIndex}`,
  publishedAt: "2026-01-01T00:00:00Z",
  purchaseSurface: "all",
  status: "published",
  title: `Episode ${orderIndex}`,
  ...overrides,
});

/** One free episode and one sold in the app alone, beside what the site sells. */
const EPISODES = [
  episode(0, { price: 0 }),
  episode(1),
  episode(2),
  episode(3),
  episode(4, { purchaseSurface: "app" }),
];

const VOLUME: VolumeItem = {
  bookstoreLinks: [],
  episodeIds: ["EPISODE_ID_2", "EPISODE_ID_3"],
  id: "VOLUME_ID",
  orderIndex: 1,
  price: 350,
  publicId: "VOLUME_001",
  title: "Volume 1",
};

const REMAINDER = {
  discountPercent: 0,
  episodeCount: 1,
  listPrice: 300,
  price: 300,
};

const holding = (ownedEpisodeIds: string[], remainder = false) => ({
  ok: true,
  ownedEpisodeIds: new Set(ownedEpisodeIds),
  remainder: remainder ? REMAINDER : null,
});

const renderNotice = async (searchParams: Record<string, string>) => {
  const notice = await SeriesCheckoutNotice({
    episodes: EPISODES,
    locale: "en",
    searchParams: Promise.resolve(searchParams),
    seriesId: "SERIES_ID",
    tenantId: "TENANT_ID",
    volumes: [VOLUME],
  });

  await renderServerTree(notice);
};

afterEach(() => {
  document.body.replaceChildren();
});

beforeEach(() => {
  mockGetMySeriesPurchaseState.mockReset();
});

describe("SeriesCheckoutNotice", () => {
  it.each([
    [
      "the volume is the reader's while the rest of the series is still on sale",
      { checkout: "success", volume: VOLUME.publicId },
      holding(["EPISODE_ID_2", "EPISODE_ID_3"], true),
    ],
    [
      "the reader owns every episode the site sells of the series",
      { checkout: "success", remainder: "1" },
      holding(["EPISODE_ID_1", "EPISODE_ID_2", "EPISODE_ID_3"]),
    ],
  ])(
    "says the purchase is complete once %s",
    async (_, searchParams, state) => {
      mockGetMySeriesPurchaseState.mockResolvedValue(state);

      await renderNotice(searchParams);

      expect(screen.getByText(COMPLETE)).toBeTruthy();
      expect(screen.queryByText(CONFIRMING)).toBeNull();
    }
  );

  it.each([
    [
      "the reader owns only part of the volume",
      { checkout: "success", volume: VOLUME.publicId },
      holding(["EPISODE_ID_2"], true),
    ],
    [
      "the series no longer lists the volume",
      { checkout: "success", volume: "VOLUME_002" },
      holding(["EPISODE_ID_2", "EPISODE_ID_3"]),
    ],
    [
      "the rest of the series is still on sale to the reader",
      { checkout: "success", remainder: "1" },
      holding(["EPISODE_ID_1"], true),
    ],
    [
      "an episode is not the reader's although the rest of the series is no sale",
      { checkout: "success", remainder: "1" },
      holding(["EPISODE_ID_1"]),
    ],
  ])(
    "says the payment is being confirmed while %s",
    async (_, searchParams, state) => {
      mockGetMySeriesPurchaseState.mockResolvedValue(state);

      await renderNotice(searchParams);

      expect(screen.getByText(CONFIRMING)).toBeTruthy();
      expect(screen.queryByText(COMPLETE)).toBeNull();
    }
  );

  it("says the purchase could not be checked when what the reader owns could not be read", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValue({
      message: "Unavailable.",
      ok: false,
    });

    await renderNotice({ checkout: "success", remainder: "1" });

    expect(screen.getByText("Could not check your purchase")).toBeTruthy();
    expect(screen.getByText("Unavailable.")).toBeTruthy();
    expect(screen.queryByText(CONFIRMING)).toBeNull();
    expect(screen.queryByText(COMPLETE)).toBeNull();
  });

  it.each([
    ["cancelled", "The purchase was cancelled. You have not been charged."],
    ["error", "Could not start the purchase. Please try again later."],
  ])(
    "words a checkout that ended as %s without reading what the reader owns",
    async (checkout, copy) => {
      await renderNotice({ checkout, remainder: "1" });

      expect(screen.getByText(copy)).toBeTruthy();
      expect(mockGetMySeriesPurchaseState).not.toHaveBeenCalled();
    }
  );
});
