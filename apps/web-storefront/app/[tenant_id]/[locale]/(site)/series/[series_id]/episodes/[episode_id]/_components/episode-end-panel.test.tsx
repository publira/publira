// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type React from "react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  EpisodeDetail,
  EpisodeNeighborItem,
  EpisodeSeriesSummary,
} from "#lib/catalog";

import { EpisodeEndPanel } from "./episode-end-panel";

// `<Message>` and `getLocale()` are async Server Components / root-parameter
// reads that only the Next.js compiler can provide. The catalog is the real
// one, so the assertions stay on the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
  loadStorefrontMessages: () => Promise.resolve(sharedCatalog("en")),
}));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

vi.mock("next/link", () => ({
  default: ({ children, className, href }: React.ComponentProps<"a">) => (
    <a className={className} href={href}>
      {children}
    </a>
  ),
}));

// The shelf reads the catalogue and heads itself, both of which
// `related-series.test.tsx` covers; what this file asserts is which ending of
// the series carries one.
vi.mock("#components/related-series", () => ({
  RelatedSeries: ({ limit }: { limit: number }) => (
    <div data-limit={limit} data-testid="related-series" />
  ),
  RelatedSeriesSkeleton: () => null,
}));

// The follow control reads the reader's own session, which this file is not
// about; what it asserts is that the last episode offers one at all.
vi.mock("#components/follow-control", () => ({
  FollowControl: ({ returnTo }: { returnTo: string }) => (
    <button data-return-to={returnTo} type="button">
      Follow
    </button>
  ),
  FollowControlSkeleton: () => null,
}));

// The share control resolves the tenant's own origin, which
// `share-menu.test.tsx` and `tenant-locale-path.test.ts` cover between them;
// what this file asserts is which page it is offered on and for what.
vi.mock("#components/share-control", () => ({
  ShareControl: ({
    path,
    text,
    title,
  }: {
    path: string;
    text: string;
    title: string;
  }) => (
    <button data-path={path} data-text={text} type="button">
      {`Share ${title}`}
    </button>
  ),
}));

// What the reader holds takes the price's place in
// `reader-episode-price.test.tsx`; what this file asserts is which episode each
// row asks about, and that the price every reader sees is handed over.
vi.mock("../../../_components/reader-episode-price", () => ({
  ReaderEpisodePrice: ({
    children,
    episodePublicId,
    isFreePeriodOpen,
    seriesId,
  }: {
    children: ReactNode;
    episodePublicId: string;
    isFreePeriodOpen: boolean;
    seriesId: string;
  }) => (
    <span
      data-episode={episodePublicId}
      data-free-period={isFreePeriodOpen}
      data-series={seriesId}
      data-testid="reader-price"
    >
      {children}
    </span>
  ),
}));

afterEach(cleanup);

const episode: EpisodeDetail = {
  coinName: "",
  coinPrice: 0,
  coinRentalPrice: 0,
  credits: [],
  id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  locale: "en",
  orderIndex: 2,
  price: 0,
  publicId: "EPISODE_002",
  publishedAt: "2026-08-01T00:00:00Z",
  purchaseSurface: "all",
  ratingCount: 0n,
  readingDirection: "rtl",
  readingPeriodHours: 0,
  rentalPeriodHours: 0,
  rentalPrice: 0,
  spreadStartIndex: 1,
  status: "published",
  title: "Second light",
};

const series: EpisodeSeriesSummary = {
  id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
  locale: "en",
  publicId: "SERIES_001",
  title: "Long nights",
};

const nextEpisode: EpisodeNeighborItem = {
  isFree: true,
  orderIndex: 3,
  price: 0,
  publicId: "EPISODE_003",
  purchaseSurface: "all",
  title: "Third light",
};

const previousEpisode: EpisodeNeighborItem = {
  isFree: true,
  orderIndex: 1,
  price: 0,
  publicId: "EPISODE_001",
  purchaseSurface: "all",
  title: "First light",
};

/** A later episode of the series that is free, past a paid next one. */
const laterFreeEpisode: EpisodeNeighborItem = {
  isFree: true,
  orderIndex: 5,
  price: 0,
  publicId: "EPISODE_005",
  purchaseSurface: "all",
  title: "Fifth light",
};

const renderPanel = async ({
  freeNeighbor,
  neighbor,
  previousNeighbor,
  scheduledAt,
}: {
  freeNeighbor?: EpisodeNeighborItem;
  neighbor?: EpisodeNeighborItem;
  previousNeighbor?: EpisodeNeighborItem;
  scheduledAt?: string;
} = {}) =>
  render(
    await EpisodeEndPanel({
      episode,
      series,
      nextEpisode: neighbor,
      nextEpisodeScheduledAt: scheduledAt,
      nextFreeEpisode: freeNeighbor,
      previousEpisode: previousNeighbor,
      sales: {
        app: true,
        currency: "JPY",
        paymentProviders: [],
        taxIncluded: false,
        web: true,
      },
      shareText: "Long nights by Nightly Author",
      shareTitle: "Episode 2 Second light",
      tenantId: "TENANT_001",
      timeZone: "Asia/Tokyo",
    })
  );

describe("EpisodeEndPanel", () => {
  it("lists the episodes either side of this one as rows", async () => {
    await renderPanel({
      neighbor: nextEpisode,
      previousNeighbor: previousEpisode,
    });

    expect(
      screen.getByRole("heading", { name: "More episodes" })
    ).toBeDefined();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(
      screen.getByRole("link", { name: /Third light/u }).getAttribute("href")
    ).toBe("/series/SERIES_001/episodes/EPISODE_003");
    expect(
      screen.getByRole("link", { name: /First light/u }).getAttribute("href")
    ).toBe("/series/SERIES_001/episodes/EPISODE_001");
    expect(screen.getByText("Episode 3")).toBeDefined();
    expect(screen.getByText("Episode 1")).toBeDefined();
  });

  it("lists a later free episode after a paid next one, under a direction of its own", async () => {
    await renderPanel({
      freeNeighbor: laterFreeEpisode,
      neighbor: { ...nextEpisode, isFree: false, price: 500 },
      previousNeighbor: previousEpisode,
    });

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[1]?.textContent).toContain("Next episode");
    expect(rows[1]?.textContent).toContain("Third light");
    expect(rows[2]?.textContent).toContain("Next free episode");
    expect(rows[2]?.textContent).toContain("Episode 5");
    expect(rows[2]?.textContent).toContain("Free");
    expect(
      screen.getByRole("link", { name: /Fifth light/u }).getAttribute("href")
    ).toBe("/series/SERIES_001/episodes/EPISODE_005");
  });

  it("lists the next episode once when it is itself the next free one", async () => {
    await renderPanel({ freeNeighbor: nextEpisode, neighbor: nextEpisode });

    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.queryByText("Next free episode")).toBeNull();
  });

  it("adds no row when no later episode is free", async () => {
    await renderPanel({
      neighbor: { ...nextEpisode, isFree: false, price: 500 },
    });

    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.queryByText("Next free episode")).toBeNull();
  });

  it("offers to pass this episode on, whichever episode it is", async () => {
    await renderPanel({
      neighbor: nextEpisode,
      previousNeighbor: previousEpisode,
    });

    const share = screen.getByRole("button", {
      name: "Share Episode 2 Second light",
    });

    expect(
      share.dataset.path,
      "the share control hands over this episode's own page"
    ).toBe("/series/SERIES_001/episodes/EPISODE_002");
    expect(
      share.dataset.text,
      "and says in words which work the reader is passing on"
    ).toBe("Long nights by Nightly Author");
  });

  it("names the price of a paid next episode rather than calling it free", async () => {
    await renderPanel({
      neighbor: { ...nextEpisode, isFree: false, price: 500 },
    });

    expect(screen.getByText("¥500")).toBeDefined();
    expect(screen.queryByText("Free")).toBeNull();
  });

  it("asks what the reader holds of each neighbour, and says which one is priced but free for now", async () => {
    await renderPanel({
      neighbor: { ...nextEpisode, isFree: true, price: 500 },
      previousNeighbor: previousEpisode,
    });

    expect(
      screen.getAllByTestId("reader-price").map(({ dataset }) => ({
        ...dataset,
      }))
    ).toEqual([
      {
        episode: "EPISODE_001",
        freePeriod: "false",
        series: series.id,
        testid: "reader-price",
      },
      {
        episode: "EPISODE_003",
        freePeriod: "true",
        series: series.id,
        testid: "reader-price",
      },
    ]);
  });

  it("quotes the campaign price open on a neighbour beside its own, and until when", async () => {
    await renderPanel({
      neighbor: {
        ...nextEpisode,
        campaign: { endsAt: "2026-10-11T14:59:00Z", price: 300 },
        isFree: false,
        price: 500,
      },
    });

    const row = screen.getByRole("link", { name: /Third light/u });
    expect(row.textContent).toContain("¥300");
    expect(row.querySelector("s")?.textContent).toContain("¥500");
    expect(row.textContent).toContain("Sale until Sun, Oct 11, 11:59 PM");
  });

  it("keeps a free window free even where the episode carries a price", async () => {
    await renderPanel({
      neighbor: { ...nextEpisode, isFree: true, price: 500 },
    });

    expect(screen.getByText("Free")).toBeDefined();
  });

  it("says a paid neighbour sold in the app alone is sold there, on either side", async () => {
    await renderPanel({
      neighbor: {
        ...nextEpisode,
        isFree: false,
        price: 500,
        purchaseSurface: "app",
      },
      previousNeighbor: {
        ...previousEpisode,
        isFree: false,
        price: 300,
        purchaseSurface: "app",
      },
    });

    expect(
      screen.getByRole("link", { name: /Third light/u }).textContent
    ).toContain("Sold in the app");
    expect(
      screen.getByRole("link", { name: /First light/u }).textContent
    ).toContain("Sold in the app");
    expect(screen.queryByText("¥500")).toBeNull();
    expect(screen.queryByText("¥300")).toBeNull();
  });

  it("names the price of a paid neighbour sold on the web", async () => {
    await renderPanel({
      neighbor: {
        ...nextEpisode,
        isFree: false,
        price: 500,
        purchaseSurface: "web",
      },
    });

    expect(screen.getByText("¥500")).toBeDefined();
    expect(screen.queryByText("Sold in the app")).toBeNull();
  });

  it("keeps a free neighbour free wherever it is sold", async () => {
    await renderPanel({
      neighbor: {
        ...nextEpisode,
        isFree: true,
        price: 500,
        purchaseSurface: "app",
      },
    });

    expect(screen.getByText("Free")).toBeDefined();
    expect(screen.queryByText("Sold in the app")).toBeNull();
  });

  it("says the reader is up to date on the last episode, and offers to follow", async () => {
    await renderPanel({ previousNeighbor: previousEpisode });

    expect(
      screen.getByRole("heading", { name: "You are up to date" })
    ).toBeDefined();
    expect(screen.getByText(/Long nights/u)).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Follow" }).dataset.returnTo
    ).toBe("/series/SERIES_001/episodes/EPISODE_002");
  });

  it("says on the last episode when the next one is scheduled, in the tenant's time zone", async () => {
    await renderPanel({ scheduledAt: "2026-10-11T14:59:00Z" });

    expect(
      screen.getByText(
        "The next episode is scheduled for Sun, Oct 11, 11:59 PM."
      )
    ).toBeDefined();
  });

  it("says nothing of a next episode while none is scheduled", async () => {
    await renderPanel();

    expect(screen.queryByText(/is scheduled for/u)).toBeNull();
  });

  it("keeps the schedule off an episode that has a next one to read", async () => {
    await renderPanel({
      neighbor: nextEpisode,
      scheduledAt: "2026-10-11T14:59:00Z",
    });

    expect(screen.queryByText(/is scheduled for/u)).toBeNull();
  });

  it("suggests other works once the series has run out", async () => {
    await renderPanel();

    expect(screen.getByTestId("related-series").dataset.limit).toBe("3");
  });

  it("keeps the next episode the only offer while there is one", async () => {
    await renderPanel({ neighbor: nextEpisode });

    expect(screen.queryByTestId("related-series")).toBeNull();
  });

  it("always leads back to the series", async () => {
    await renderPanel({ neighbor: nextEpisode });

    expect(
      screen
        .getByRole("link", { name: "Back to the series" })
        .getAttribute("href")
    ).toBe("/series/SERIES_001");
  });
});
