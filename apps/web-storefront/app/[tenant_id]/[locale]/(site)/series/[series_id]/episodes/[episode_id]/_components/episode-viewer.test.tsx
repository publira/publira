// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type React from "react";
import type { ReactNode } from "react";
import { Suspense } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  EpisodeDetail,
  EpisodeImageItem,
  EpisodeNeighborItem,
  EpisodeSeriesSummary,
} from "#lib/catalog";

import { EpisodeEndPanel } from "./episode-end-panel";
import { EpisodeViewer } from "./episode-viewer";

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

vi.mock("#lib/messages", () => ({
  getMessagesFor: () =>
    Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));

// A reader with no session: the viewer reads neither a reading position nor
// viewer preferences of theirs.
vi.mock("#lib/api-client", () => ({
  resolveAccessToken: () => Promise.resolve(""),
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT_001"),
}));

vi.mock("#lib/reading-position", () => ({
  getMyReadingPosition: () => Promise.resolve(undefined),
}));

vi.mock("#lib/viewer-preferences", () => ({
  getMyViewerPreferences: () => Promise.resolve({ wideViewerEnabled: false }),
}));

vi.mock("../_lib/wide-viewer-action", () => ({
  saveWideViewerAction: () => Promise.resolve(),
}));

// The viewer turns its pages in the browser, which `episode-comic-viewer.test.tsx`
// covers; what this file asserts is what its end page holds, so the stand-in
// draws that page and nothing else.
vi.mock("./episode-comic-viewer", () => ({
  EpisodeComicViewer: ({ endPage }: { endPage: ReactNode }) => (
    <section aria-label="End page">{endPage}</section>
  ),
}));

// Each of these reads the reader's own session or the episode's comments,
// which their own tests cover; none of them speaks of the series running out.
vi.mock("#components/episode-reaction-control", () => ({
  EpisodeReactionControl: () => null,
}));

vi.mock("./episode-tip-control", () => ({
  EpisodeTipControl: () => null,
}));

vi.mock("./episode-comments", () => ({
  EpisodeComments: () => null,
  EpisodeCommentsSkeleton: () => null,
}));

vi.mock("./episode-read-recorder", () => ({
  EpisodeReadRecorder: () => null,
}));

vi.mock("./episode-reading-position-recorder", () => ({
  EpisodeReadingPositionRecorder: () => null,
}));

vi.mock("./episode-neighbor-key-navigation", () => ({
  EpisodeNeighborKeyNavigation: () => null,
}));

// An async component nested in the end page, which a client render cannot
// wait for; `episode-next-episode-offer.test.tsx` covers what it draws, and
// this stand-in only says which episode it was handed.
vi.mock("./episode-next-episode-offer", () => ({
  EpisodeNextEpisodeOffer: ({
    nextEpisode,
  }: {
    nextEpisode: EpisodeNeighborItem;
  }) => <p>{`Next episode offer: ${nextEpisode.publicId}`}</p>,
}));

vi.mock("#components/related-series", () => ({
  RelatedSeries: () => null,
  RelatedSeriesSkeleton: () => null,
}));

vi.mock("#components/share-control", () => ({
  ShareControl: () => null,
}));

// The follow control reads the reader's own session, which this file is not
// about; what it asserts is how many of them the page draws.
vi.mock("#components/follow-control", () => ({
  FollowControl: ({ targetKind }: { targetKind: string }) => (
    <button data-target-kind={targetKind} type="button">
      Follow
    </button>
  ),
  FollowControlSkeleton: () => null,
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
  scheduledAt: "",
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

const images: EpisodeImageItem[] = [
  {
    contentType: "image/webp",
    displayOrder: 1,
    fileSizeBytes: 1024n,
    height: 1600,
    id: "IMAGE_001",
    imageUrl: "https://cdn.test/1.webp",
    width: 1000,
  },
];

const nextEpisode: EpisodeNeighborItem = {
  isFree: true,
  orderIndex: 3,
  price: 0,
  publicId: "EPISODE_003",
  purchaseSurface: "all",
  title: "Third light",
};

const sales = {
  app: true,
  currency: "JPY",
  paymentProviders: [],
  taxIncluded: false,
  web: true,
};

/**
 * The episode as the page lays it out for a reader allowed to read it: the
 * viewer, whose end page follows the last page, and the panel under it.
 */
const renderEpisode = async (neighbor?: EpisodeNeighborItem) => {
  const [viewer, panel] = await Promise.all([
    EpisodeViewer({
      episode,
      images,
      sales,
      series,
      commentMode: "disabled",
      commentToken: "",
      nextEpisode: neighbor,
      timeZone: "Asia/Tokyo",
      tipAmounts: [],
    }),
    EpisodeEndPanel({
      episode,
      sales,
      series,
      nextEpisode: neighbor,
      shareText: "Long nights",
      shareTitle: "Second light",
      tenantId: "TENANT_001",
      timeZone: "Asia/Tokyo",
    }),
  ]);

  render(
    <Suspense fallback={null}>
      {viewer}
      {panel}
    </Suspense>
  );
};

describe("EpisodeViewer", () => {
  it("says once that the reader is up to date on the latest episode, with one control that follows the series", async () => {
    await renderEpisode();

    expect(
      await screen.findAllByRole("heading", { name: "You are up to date" })
    ).toHaveLength(1);
    expect(
      screen
        .getAllByRole("button", { name: "Follow" })
        .filter((control) => control.dataset.targetKind === "series")
    ).toHaveLength(1);
  });

  it("offers the next episode on its end page while there is one", async () => {
    await renderEpisode(nextEpisode);

    const offer = await screen.findByText("Next episode offer: EPISODE_003");
    expect(offer.closest("section")).toBe(
      screen.getByRole("region", { name: "End page" })
    );
    expect(
      screen.queryByRole("heading", { name: "You are up to date" })
    ).toBeNull();
  });
});
