// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveServerTree } from "#components/resolve-server-tree.testing";
import { AgeRatingConfirmationProvider } from "#lib/age-rating-confirmation";
import type { EpisodeRowPriceItem } from "#lib/catalog";

import { ContinueReadingSection } from "./continue-reading-section";

const { mockListMyRecentSeries } = vi.hoisted(() => ({
  mockListMyRecentSeries: vi.fn(),
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("11111111-1111-4111-8111-111111111111"),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/tenant", () => ({
  getTenantDisplayTimeZone: () => Promise.resolve("UTC"),
  getTenantSales: () =>
    Promise.resolve({
      app: false,
      currency: "JPY",
      paymentProviders: [],
      taxIncluded: false,
      web: true,
    }),
}));

vi.mock("#lib/reading-progress", () => ({
  listMyRecentSeries: mockListMyRecentSeries,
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

const renderRow = async (price: Partial<EpisodeRowPriceItem>) => {
  mockListMyRecentSeries.mockResolvedValue({
    ok: true,
    series: [
      {
        episode: {
          orderIndex: 3,
          publicId: "EPISODE_003",
          title: "The third night",
        },
        price: { price: 300, purchaseSurface: "all", ...price },
        series: { publicId: "SERIES_001", title: "A long night" },
      },
    ],
  });

  render(
    <AgeRatingConfirmationProvider cookieName="age_rating">
      {await resolveServerTree(ContinueReadingSection())}
    </AgeRatingConfirmationProvider>
  );

  return screen.getByRole("link", { name: /The third night/u });
};

describe("ContinueReadingSection", () => {
  afterEach(cleanup);

  it("quotes the price of an episode the reader cannot open", async () => {
    const row = await renderRow({ access: "locked" });

    expect(row.textContent).toContain("¥300");
  });

  it("quotes the campaign price of an episode the reader cannot open", async () => {
    const row = await renderRow({
      access: "locked",
      campaign: { endsAt: "2026-10-11T23:59:00Z", price: 100 },
    });

    expect(row.textContent).toContain("¥100");
    expect(row.textContent).toContain("Sale until Sun, Oct 11, 11:59");
  });

  it("says that a free episode is free", async () => {
    const row = await renderRow({ access: "free", price: 0 });

    expect(row.textContent).toContain("Free");
  });

  it("says until when an episode in a free reading period is free", async () => {
    const row = await renderRow({
      access: "free",
      freeUntil: "2026-10-11T23:59:00Z",
    });

    expect(row.textContent).toContain("Free until Sun, Oct 11, 11:59");
    expect(row.textContent).not.toContain("¥300");
  });

  it.each([
    ["an episode the reader can already open", "entitled"],
    ["an episode held back by the reader's age", "age_restricted"],
    ["an episode whose access the API does not state", undefined],
  ] as const)("quotes nothing on %s", async (_, access) => {
    const row = await renderRow({ access });

    expect(row.textContent).not.toMatch(/¥|Free/u);
  });
});
