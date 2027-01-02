// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TenantSales } from "#lib/app-payments";
import type { EpisodeItem } from "#lib/catalog";
import type { ReaderEpisodeHold } from "#lib/series-purchases";

import { SeriesRemainderOffer } from "./series-remainder-offer";

const { mockGetMySeriesPurchaseState } = vi.hoisted(() => ({
  mockGetMySeriesPurchaseState: vi.fn(),
}));

// `<Message>` is an async Server Component only the Next.js compiler can
// provide. The catalog is the real one, so the assertions stay on the copy a
// reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#components/locale-field", () => ({
  LocaleField: () => <input name="locale" type="hidden" value="en" />,
}));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "ja",
}));

vi.mock("#lib/series-purchases", () => ({
  getMySeriesPurchaseState: mockGetMySeriesPurchaseState,
}));

vi.mock("../_lib/actions", () => ({
  startSeriesRemainderCheckoutAction: vi.fn(),
}));

afterEach(cleanup);

/** A site that takes payments in yen. */
const SELLING: TenantSales = {
  app: false,
  currency: "JPY",
  paymentProviders: [],
  taxIncluded: false,
  web: true,
};

const PLAN_NOTE =
  "The price includes episodes your plan already opens. The ones you buy are not affected when the plan ends.";

const FREE_PERIOD_NOTE =
  "The price includes episodes that are free for now. The ones you buy are not affected when the free period ends.";

/** A priced episode sold on the site and in the app, outside any free period. */
const episode = (
  number: number,
  overrides: Partial<EpisodeItem> = {}
): EpisodeItem => ({
  id: `EPISODE_ID_${number}`,
  locale: "en",
  orderIndex: number,
  price: 300,
  publicId: `EPISODE_${number}`,
  publishedAt: "2026-01-01T00:00:00Z",
  purchaseSurface: "all",
  status: "published",
  title: `Episode ${number}`,
  ...overrides,
});

/** The rest of the series on sale to a reader who has `holds` of it. */
const mockRemainder = (
  holds: Record<string, ReaderEpisodeHold> = {},
  ownedEpisodeIds: string[] = [],
  signedIn = true
) => {
  mockGetMySeriesPurchaseState.mockResolvedValueOnce({
    holds: new Map(Object.entries(holds)),
    ok: true,
    ownedEpisodeIds: new Set(ownedEpisodeIds),
    remainder: {
      discountPercent: 0,
      episodeCount: 2,
      listPrice: 600,
      price: 600,
    },
    signedIn,
  });
};

const renderOffer = async (
  sales = SELLING,
  episodes: EpisodeItem[] = [episode(1), episode(2)]
) =>
  render(
    <div>
      {await SeriesRemainderOffer({
        episodes,
        sales,
        locale: "en",
        seriesId: "SERIES_ID",
        seriesPublicId: "SERIES_001",
        tenantId: "TENANT_001",
      })}
    </div>
  );

describe("SeriesRemainderOffer", () => {
  it("offers the remaining episodes at the discounted price, and says what the discount takes off", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValueOnce({
      holds: new Map(),
      ok: true,
      ownedEpisodeIds: new Set(),
      remainder: {
        discountPercent: 10,
        episodeCount: 4,
        listPrice: 900,
        price: 810,
      },
      signedIn: true,
    });

    await renderOffer();

    expect(
      screen.getByRole("button", {
        name: "Buy remaining episodes (4) for ¥810",
      })
    ).toBeTruthy();
    expect(
      screen.getByText("10% off the ¥900 they cost one by one")
    ).toBeTruthy();
    expect(mockGetMySeriesPurchaseState).toHaveBeenCalledWith(
      "TENANT_001",
      "SERIES_ID",
      "en"
    );
  });

  it("says nothing about a discount the series does not take", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValueOnce({
      holds: new Map(),
      ok: true,
      ownedEpisodeIds: new Set(),
      remainder: {
        discountPercent: 0,
        episodeCount: 2,
        listPrice: 600,
        price: 600,
      },
      signedIn: true,
    });

    await renderOffer();

    expect(
      screen.getByRole("button", {
        name: "Buy remaining episodes (2) for ¥600",
      })
    ).toBeTruthy();
    expect(screen.queryByText(/one by one/u)).toBeNull();
  });

  it("says the price includes tax while the tenant states a rate", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValueOnce({
      holds: new Map(),
      ok: true,
      ownedEpisodeIds: new Set(),
      remainder: {
        discountPercent: 0,
        episodeCount: 2,
        listPrice: 600,
        price: 600,
      },
      signedIn: true,
    });

    await renderOffer({ ...SELLING, taxIncluded: true });

    expect(
      screen.getByRole("button", {
        name: "Buy remaining episodes (2) for ¥600 incl. tax",
      })
    ).toBeTruthy();
  });

  it("sends a guest to sign in and back to the series, under the same words", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValueOnce({
      holds: new Map(),
      ok: true,
      ownedEpisodeIds: new Set(),
      remainder: {
        discountPercent: 0,
        episodeCount: 2,
        listPrice: 600,
        price: 600,
      },
      signedIn: false,
    });

    await renderOffer();

    expect(
      screen
        .getByRole("link", { name: "Buy remaining episodes (2) for ¥600" })
        .getAttribute("href")
    ).toBe("/en/login?returnTo=%2Fseries%2FSERIES_001");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("tells a subscriber that the price counts episodes their plan opens, and what buying them adds", async () => {
    mockRemainder({
      EPISODE_1: { entitlementSource: "subscription", owned: false },
      EPISODE_2: { entitlementSource: "subscription", owned: false },
    });

    await renderOffer();

    expect(screen.getByText(PLAN_NOTE)).toBeTruthy();
    expect(screen.queryByText(FREE_PERIOD_NOTE)).toBeNull();
  });

  it.each([
    ["a member", true],
    ["a guest", false],
  ])(
    "tells %s that the price counts an episode free for a limited time, and what buying it adds",
    async (_, signedIn) => {
      mockRemainder({}, [], signedIn);

      await renderOffer(SELLING, [
        episode(1, { freeUntil: "2026-02-01T00:00:00Z" }),
        episode(2),
      ]);

      expect(screen.getByText(FREE_PERIOD_NOTE)).toBeTruthy();
      expect(screen.queryByText(PLAN_NOTE)).toBeNull();
    }
  );

  it("says both to a subscriber while a free reading period is open on another episode", async () => {
    mockRemainder({
      EPISODE_2: { entitlementSource: "subscription", owned: false },
    });

    await renderOffer(SELLING, [
      episode(1, { freeUntil: "2026-02-01T00:00:00Z" }),
      episode(2),
    ]);

    expect(screen.getByText(PLAN_NOTE)).toBeTruthy();
    expect(screen.getByText(FREE_PERIOD_NOTE)).toBeTruthy();
  });

  it("says neither when nothing else opens an episode on sale", async () => {
    mockRemainder({
      EPISODE_1: { entitlementSource: "access_ticket", owned: false },
      EPISODE_2: { entitlementSource: "staff", owned: false },
    });

    await renderOffer();

    expect(
      screen.getByRole("button", {
        name: "Buy remaining episodes (2) for ¥600",
      })
    ).toBeTruthy();
    expect(screen.queryByText(PLAN_NOTE)).toBeNull();
    expect(screen.queryByText(FREE_PERIOD_NOTE)).toBeNull();
  });

  it("says neither of an episode the sale leaves out", async () => {
    mockRemainder(
      {
        EPISODE_1: { entitlementSource: "purchase", owned: true },
        EPISODE_2: { entitlementSource: "subscription", owned: false },
      },
      ["EPISODE_ID_1"]
    );

    await renderOffer(SELLING, [
      // Already the reader's own.
      episode(1, { freeUntil: "2026-02-01T00:00:00Z" }),
      // Sold in the app alone.
      episode(2, { purchaseSurface: "app" }),
      episode(3, {
        freeUntil: "2026-02-01T00:00:00Z",
        purchaseSurface: "app",
      }),
      episode(4),
      episode(5),
    ]);

    expect(screen.queryByText(PLAN_NOTE)).toBeNull();
    expect(screen.queryByText(FREE_PERIOD_NOTE)).toBeNull();
  });

  it("offers nothing when there is nothing left to sell", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValueOnce({
      holds: new Map(),
      ok: true,
      ownedEpisodeIds: new Set(["EPISODE_ID_1"]),
      remainder: null,
      signedIn: true,
    });

    await renderOffer();

    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    [
      "takes no payments",
      {
        app: false,
        currency: "JPY",
        paymentProviders: [],
        taxIncluded: false,
        web: false,
      },
    ],
    [
      "could not be read",
      {
        app: false,
        currency: null,
        paymentProviders: [],
        taxIncluded: false,
        web: true,
      },
    ],
  ] satisfies [string, TenantSales][])(
    "offers nothing, and asks nothing, on a site that %s",
    async (_, sales) => {
      await renderOffer(sales);

      expect(screen.queryByRole("button")).toBeNull();
      expect(mockGetMySeriesPurchaseState).not.toHaveBeenCalled();
    }
  );

  it("says the price could not be quoted when the read failed", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValueOnce({
      message: "Could not check which episodes you already own.",
      ok: false,
    });

    await renderOffer();

    expect(
      screen.getByText("Could not show the price of the remaining episodes")
    ).toBeTruthy();
    expect(
      screen.getByText("Could not check which episodes you already own.")
    ).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
