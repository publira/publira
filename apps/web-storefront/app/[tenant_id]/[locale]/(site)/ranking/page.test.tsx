// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveServerTree } from "#components/resolve-server-tree.testing";

import RankingPage, { generateMetadata } from "./page";

const { mockListPublishedGenres, mockListRankedSeries } = vi.hoisted(() => ({
  mockListPublishedGenres: vi.fn(),
  mockListRankedSeries: vi.fn(),
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("11111111-1111-4111-8111-111111111111"),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

// `getMessages()` reads `next/root-params`, which only the Next.js compiler can
// provide. The catalog is the real one.
vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

vi.mock("#lib/catalog", () => ({
  listPublishedGenres: mockListPublishedGenres,
  listRankedSeries: mockListRankedSeries,
  listReaderRankedSeries: vi.fn(),
}));

vi.mock("#lib/tenant", () => ({
  getTenantAgeVerification: () => Promise.resolve("none"),
  getTenantDisplayTimeZone: () => Promise.resolve("UTC"),
}));

vi.mock("#lib/reader-age", () => ({
  ageRatingLeftToConfirm: () => Promise.resolve(undefined),
  getReaderProvenAgeRating: () => Promise.resolve(undefined),
  readerHasBirthDate: () => Promise.resolve(false),
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve(""),
}));

vi.mock("#lib/page-alternates", () => ({
  getPageAlternates: (path: string) => Promise.resolve({ canonical: path }),
}));

vi.mock("#lib/site-open-graph-card", () => ({
  getSiteOpenGraphCard: () =>
    Promise.resolve({ description: "", image: undefined, siteName: "Site" }),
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

vi.mock("#components/age-rating-gate", () => ({}));

vi.mock("./_components/ranking-age-gate", () => ({
  RankingAgeGate: () => null,
}));

const GENRE = {
  featuredSeries: [],
  locale: "en",
  name: "Fantasy",
  publicId: "fantasy",
};

afterEach(cleanup);

beforeEach(() => {
  mockListPublishedGenres.mockResolvedValue({ ok: true, value: [GENRE] });
  mockListRankedSeries.mockResolvedValue({
    ok: true,
    value: {
      computedAt: "",
      nextToken: "",
      previousToken: "",
      rankedSeries: [],
    },
  });
});

const pageProps = (searchParams: Record<string, string>) => ({
  params: Promise.resolve({
    locale: "en",
    tenant_id: "11111111-1111-4111-8111-111111111111",
  }),
  searchParams: Promise.resolve(searchParams),
});

const heading = async (searchParams: Record<string, string>) => {
  render(await resolveServerTree(RankingPage(pageProps(searchParams))));

  return screen.getByRole("heading", { level: 1 }).textContent;
};

const documentTitle = async (searchParams: Record<string, string>) => {
  const metadata = await generateMetadata(pageProps(searchParams));

  return metadata.title;
};

describe("RankingPage", () => {
  it.each([
    [{}, "Ranking"],
    [{ rating: "r15" }, "R15 ranking"],
    [{ rating: "r18" }, "R18 ranking"],
    [{ genre: "fantasy" }, "Fantasy ranking"],
  ])(
    "heads the chart %j with the title the browser shows",
    async (searchParams, title) => {
      expect(await heading(searchParams)).toBe(title);
      expect(await documentTitle(searchParams)).toBe(title);
    }
  );
});
