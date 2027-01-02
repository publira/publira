// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgeRatingConfirmationProvider } from "#lib/age-rating-confirmation";
import type { EpisodeRowPriceItem } from "#lib/catalog";

import { FollowUpdatesSection } from "./follow-updates";

const { mockListMyFollowUpdates } = vi.hoisted(() => ({
  mockListMyFollowUpdates: vi.fn(),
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

vi.mock("#lib/auth-session", () => ({
  redirectToLogin: vi.fn(),
  requirePublicSession: () => Promise.resolve(),
}));

vi.mock("#lib/follow-updates", () => ({
  listMyFollowUpdates: mockListMyFollowUpdates,
}));

vi.mock("#components/relative-time", () => ({
  RelativeTime: ({ absolute }: { absolute: string }) => absolute,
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

const renderRow = async (
  price: Partial<EpisodeRowPriceItem>,
  isFinished = false
) => {
  mockListMyFollowUpdates.mockResolvedValue({
    ok: true,
    updates: [
      {
        isFinished,
        episode: {
          orderIndex: 12,
          publicId: "EPISODE_012",
          publishedAt: "2026-09-13T22:00:00Z",
          title: "The twelfth night",
        },
        price: { price: 300, purchaseSurface: "all", ...price },
        series: { publicId: "SERIES_001", title: "A long night" },
      },
    ],
  });

  render(
    <AgeRatingConfirmationProvider cookieName="age_rating">
      {await FollowUpdatesSection({ searchParams: Promise.resolve({}) })}
    </AgeRatingConfirmationProvider>
  );

  return screen.getByRole("link", { name: /The twelfth night/u });
};

describe("FollowUpdatesSection", () => {
  afterEach(cleanup);

  it("quotes the price of an episode the reader cannot open", async () => {
    const row = await renderRow({ access: "locked" });

    expect(row.textContent).toContain("¥300");
    expect(row.textContent).not.toContain("Finished");
  });

  it("says until when an episode in a free reading period is free", async () => {
    const row = await renderRow({
      access: "free",
      freeUntil: "2026-10-11T23:59:00Z",
    });

    expect(row.textContent).toContain("Free until Sun, Oct 11, 11:59");
    expect(row.textContent).not.toContain("¥300");
  });

  it("quotes nothing on an episode the reader can already open", async () => {
    const row = await renderRow({ access: "entitled" });

    expect(row.textContent).not.toMatch(/¥|Free/u);
  });

  it("marks an episode the reader has finished", async () => {
    const row = await renderRow({ access: "entitled" }, true);

    expect(row.textContent).toContain("Finished");
  });
});
