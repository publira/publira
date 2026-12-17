// @vitest-environment jsdom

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

vi.mock("#lib/messages", () => ({
  getMessagesFor: () => Promise.resolve((key: string) => key),
}));

vi.mock("#lib/get-messages", () => ({
  getMessages: () =>
    Promise.resolve((key: string, values?: Record<string, string>) =>
      values ? `${key} ${JSON.stringify(values)}` : key
    ),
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

vi.mock("#lib/api-client", () => ({
  resolveAccessToken: () => Promise.resolve(""),
}));

vi.mock("#lib/page-alternates", () => ({
  getPageAlternates: (path: string) => Promise.resolve({ canonical: path }),
}));

vi.mock("#lib/site-open-graph-card", () => ({
  getSiteOpenGraphCard: () =>
    Promise.resolve({ description: "", image: undefined, siteName: "Site" }),
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: string;
    values?: Record<string, string>;
  }) => (values ? `${message} ${JSON.stringify(values)}` : message),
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
    [{}, "storefront.ranking.list_title"],
    [{ rating: "r15" }, "storefront.ranking.list_title_r15"],
    [{ rating: "r18" }, "storefront.ranking.list_title_r18"],
    [
      { genre: "fantasy" },
      'storefront.ranking.list_title_genre {"genre":"Fantasy"}',
    ],
  ])(
    "heads the chart %j with the title the browser shows",
    async (searchParams, title) => {
      expect(await heading(searchParams)).toBe(title);
      expect(await documentTitle(searchParams)).toBe(title);
    }
  );
});
