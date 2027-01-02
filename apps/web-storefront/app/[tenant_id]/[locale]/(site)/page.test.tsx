// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { createElement, isValidElement } from "react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveServerTree } from "#components/resolve-server-tree.testing";
import { AgeRatingConfirmationProvider } from "#lib/age-rating-confirmation";
import type { CatalogTopFeaturedWork } from "#lib/catalog-top";
import type { StorefrontClientMessageKey } from "#lib/messages";

import Page from "./page";

const COOKIE_NAME = "publira_web_storefront_age_rating";

const { emptyRead, mockGetCatalogTopFeaturedWork, sales } = vi.hoisted(() => ({
  emptyRead: () => Promise.resolve({ ok: true, value: [] }),
  mockGetCatalogTopFeaturedWork: vi.fn(),
  sales: {
    app: false,
    currency: "JPY",
    paymentProviders: [],
    taxIncluded: false,
    web: true,
  },
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("11111111-1111-4111-8111-111111111111"),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/tenant", () => ({
  getTenantDisplayTimeZone: () => Promise.resolve("UTC"),
  getTenantSales: () => Promise.resolve(sales),
  getTenantSiteInfo: () => Promise.resolve(null),
  getTenantSiteLabel: () => Promise.resolve("Aoto Press"),
  tenantSales: () => sales,
}));

vi.mock("#lib/tenant-locale-path", () => ({
  tenantLocaleAlternates: vi.fn(),
}));

vi.mock("#lib/site-open-graph-card", () => ({
  getSiteOpenGraphCard: vi.fn(),
}));

vi.mock("#lib/reading-progress", () => ({
  listMyRecentSeries: () => Promise.resolve({ ok: true, series: [] }),
}));

vi.mock("#lib/catalog", () => ({
  listPublishedGenres: emptyRead,
}));

vi.mock("#lib/catalog-top", () => ({
  getCatalogTopFeaturedCreators: emptyRead,
  getCatalogTopFeaturedLabels: emptyRead,
  getCatalogTopFeaturedWork: mockGetCatalogTopFeaturedWork,
  getCatalogTopFreeSeries: emptyRead,
  getCatalogTopNewEpisodes: emptyRead,
  getCatalogTopPopularSeries: () =>
    Promise.resolve({ ok: true, value: { kind: "recommended", series: [] } }),
  getCatalogTopUpdatedSeries: emptyRead,
  getCatalogTopWeeklySchedule: () =>
    Promise.resolve({ ok: true, value: { days: [], openWeekday: 1 } }),
}));

vi.mock("#components/json-ld", () => ({ JsonLd: () => null }));

vi.mock("./_components/campaign-banners", () => ({
  CampaignBannersSection: () => null,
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

vi.mock("#components/client-message", () => ({
  ClientMessage: ({
    message,
    values,
  }: {
    message: StorefrontClientMessageKey;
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

/** Plays the `Set-Cookie` a confirmation leaves in the browser. */
const confirm = (value: string) => {
  // oxlint-disable-next-line unicorn/no-document-cookie -- the test plays the browser the server writes to
  document.cookie = `${COOKIE_NAME}=${value}; Path=/`;
};

const work = (
  ageRating?: CatalogTopFeaturedWork["ageRating"]
): CatalogTopFeaturedWork => ({
  ageRating,
  credits: [],
  seriesId: "SeedSERSAAA1",
  seriesTitle: "The Lighthouse",
});

const isSection = (type: unknown): type is () => ReactNode =>
  typeof type === "function";

/**
 * Calls the sections the page places. They are synchronous Server Components,
 * which `resolveServerTree` leaves uncalled, and their reads are inside them.
 */
const callSections = (node: ReactNode): ReactNode => {
  if (Array.isArray(node)) {
    return node.map((child: ReactNode) => callSections(child));
  }

  if (!isValidElement<{ children?: ReactNode }>(node)) {
    return node;
  }

  if (node.props.children !== undefined) {
    return createElement(
      node.type,
      node.props,
      callSections(node.props.children)
    );
  }

  return isSection(node.type) ? node.type() : node;
};

const renderPage = async () => {
  render(
    <AgeRatingConfirmationProvider cookieName={COOKIE_NAME}>
      {await resolveServerTree(callSections(Page()))}
    </AgeRatingConfirmationProvider>
  );
};

const headings = async () => {
  await renderPage();

  return screen
    .getAllByRole("heading", { level: 1 })
    .map((heading) => heading.textContent);
};

const latestEpisode = {
  episodeId: "SeedEPSDAAA3",
  orderIndex: 3,
  price: 120,
  publishedAt: "2026-03-15T00:00:00Z",
  purchaseSurface: "all",
  title: "The Lamp Room",
} satisfies CatalogTopFeaturedWork["latestEpisode"];

/** The line beside the reading button, as a reader sees it. */
const latestUpdate = async (
  episode: CatalogTopFeaturedWork["latestEpisode"]
) => {
  mockGetCatalogTopFeaturedWork.mockResolvedValue({
    ok: true,
    value: { ...work(), latestEpisode: episode },
  });
  await renderPage();

  return screen.getByText("The Lamp Room").closest("p")?.textContent;
};

beforeEach(() => {
  mockGetCatalogTopFeaturedWork.mockReset();
});

afterEach(() => {
  cleanup();
  confirm("; Max-Age=0");
});

describe("the home page's <h1>", () => {
  it("is the featured work's title", async () => {
    mockGetCatalogTopFeaturedWork.mockResolvedValue({
      ok: true,
      value: work(),
    });

    expect(await headings()).toEqual(["The Lighthouse"]);
  });

  it("is the site's name when no work is featured", async () => {
    mockGetCatalogTopFeaturedWork.mockResolvedValue({ ok: true, value: null });

    expect(await headings()).toEqual(["Aoto Press"]);
  });

  it("is the site's name when the featured work could not be read", async () => {
    mockGetCatalogTopFeaturedWork.mockResolvedValue({
      message: "Try again in a moment.",
      ok: false,
    });

    expect(await headings()).toEqual(["Aoto Press"]);
  });

  it("is the site's name while the featured work's rating is unconfirmed", async () => {
    mockGetCatalogTopFeaturedWork.mockResolvedValue({
      ok: true,
      value: work("r18"),
    });

    expect(await headings()).toEqual(["Aoto Press"]);
  });

  it("is a rated work's title once this browser has confirmed the rating", async () => {
    confirm("r18");
    mockGetCatalogTopFeaturedWork.mockResolvedValue({
      ok: true,
      value: work("r18"),
    });

    expect(await headings()).toEqual(["The Lighthouse"]);
  });
});

describe("the featured work's latest episode", () => {
  it("quotes the price of a priced episode", async () => {
    expect(await latestUpdate(latestEpisode)).toMatch(/Mar 15, 2026¥120$/u);
  });

  it("says a free episode is free", async () => {
    expect(await latestUpdate({ ...latestEpisode, price: 0 })).toMatch(
      /Mar 15, 2026Free$/u
    );
  });

  it("says until when a priced episode is free", async () => {
    const line = await latestUpdate({
      ...latestEpisode,
      freeUntil: "2026-03-20T12:00:00Z",
    });

    expect(line).toContain("Free until Fri, Mar 20");
    expect(line).not.toContain("¥");
  });

  it("quotes the campaign price beside the regular one", async () => {
    const line = await latestUpdate({
      ...latestEpisode,
      campaign: { endsAt: "2026-03-20T12:00:00Z", price: 80 },
    });

    expect(line).toContain("¥80");
    expect(line).toContain("¥120");
    expect(line).toContain("Sale until Fri, Mar 20");
  });
});
