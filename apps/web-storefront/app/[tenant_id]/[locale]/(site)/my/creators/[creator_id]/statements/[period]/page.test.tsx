// @vitest-environment jsdom

import { Code, ConnectError } from "@publira/api-client/errors";
import { CreatorStatementLineSource } from "@publira/api-client/public/types";
import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resolveServerTree } from "#components/resolve-server-tree.testing";

import StatementPage from "./page";

const { mockGetMyCreatorStatement, mockListMyCreators } = vi.hoisted(() => ({
  mockGetMyCreatorStatement: vi.fn(),
  mockListMyCreators: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock("#lib/api-client", () => ({
  apiClient: {
    creator: {
      getMyCreatorStatement: mockGetMyCreatorStatement,
      listMyCreators: mockListMyCreators,
    },
  },
  buildSessionHeaders: () => ({}),
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("session-token"),
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/auth-session", () => ({
  redirectToLogin: vi.fn(),
}));

vi.mock("#lib/tenant", () => ({
  getTenantDisplayTimeZone: () => Promise.resolve("UTC"),
}));

// `getMessages()` reads `next/root-params`, which only the Next.js compiler can
// provide. The catalog is the real one.
vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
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

const CREATOR_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const creators = {
  creators: [
    {
      iconImageUrl: "",
      id: CREATOR_ID,
      name: "Night Author",
      publicId: "CREATOR00001",
    },
  ],
  salesVisible: true,
};

const statement = {
  lines: [
    {
      adjustedPeriod: "",
      episodePublicId: "EPISODE00001",
      episodeTitle: "The Harbor",
      grossAmount: 4000n,
      lineNumber: 1,
      payoutAmount: 1200n,
      refundedAmount: 0n,
      roleName: "Artist",
      saleCount: 8,
      seriesPublicId: "SERIES000001",
      seriesTitle: "Night Ferry",
      shareBps: 3000,
      source: CreatorStatementLineSource.SALE,
    },
  ],
  nextToken: "",
  previousToken: "",
  statement: {
    closedAt: "2026-01-05T10:00:00Z",
    currency: "JPY",
    grossAmount: 4000n,
    payoutAmount: 1200n,
    period: "2025-12",
    refundedAmount: 0n,
    saleCount: 8n,
    timeZone: "UTC",
  },
};

const internal = () => new ConnectError("boom", Code.Internal);

afterEach(cleanup);

beforeEach(() => {
  mockGetMyCreatorStatement.mockResolvedValue(statement);
  mockListMyCreators.mockResolvedValue(creators);
});

const renderPage = async (searchParams: Record<string, string> = {}) => {
  render(
    await resolveServerTree(
      StatementPage({
        params: Promise.resolve({
          creator_id: CREATOR_ID,
          locale: "en",
          period: "2025-12",
          tenant_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        }),
        searchParams: Promise.resolve(searchParams),
      })
    )
  );
};

const sectionErrors = () =>
  screen.queryAllByRole("alert").map((alert) => alert.textContent);

const backLink = () =>
  screen.queryByRole("link", {
    name: "Back to Night Author",
  });

const downloadFailed = () =>
  screen.queryByText("Could not download the lines.");

const download = () => screen.queryByRole("link", { name: "Download CSV" });

describe("StatementPage", () => {
  it("shows the month with its Author and the way back when both reads succeed", async () => {
    await renderPage();

    expect(sectionErrors()).toEqual([]);
    expect(screen.getByText("Night Author")).toBeTruthy();
    expect(download()).toBeTruthy();
    expect(backLink()).toBeTruthy();
  });

  it("reports a statement the API failed to read once, and keeps the Author and the way back", async () => {
    mockGetMyCreatorStatement.mockRejectedValue(internal());

    await renderPage();

    expect(sectionErrors()).toEqual(["Could not show the statement"]);
    expect(screen.getByText("Night Author")).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "December 2025 statement",
      })
    ).toBeTruthy();
    expect(screen.queryByText(/^Closed on/u)).toBeNull();
    expect(download()).toBeNull();
    expect(backLink()).toBeTruthy();
  });

  it("reports Authors the API failed to read in the heading, and keeps the statement", async () => {
    mockListMyCreators.mockRejectedValue(internal());

    await renderPage();

    expect(sectionErrors()).toEqual(["Could not show your author pages"]);
    expect(
      screen.getByText("Closed on Jan 5, 2026. Amounts are in JPY.")
    ).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
    expect(download()).toBeTruthy();
    expect(backLink()).toBeNull();
  });

  it("says a download of the lines that could not be read whole failed", async () => {
    await renderPage({ download_failed: "1" });

    expect(downloadFailed()).toBeTruthy();
    expect(download()).toBeTruthy();
  });

  it("says nothing about the download when the reader did not come back from one", async () => {
    await renderPage();

    expect(downloadFailed()).toBeNull();
  });
});
