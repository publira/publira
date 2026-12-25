// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { STATIC_PARAM_PLACEHOLDER } from "@publira/utils/next-static-params";
import { cleanup, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";

import SeriesEpisodesPage from "./page";

const { mockGetSeries, mockListEpisodes } = vi.hoisted(() => ({
  mockGetSeries: vi.fn(),
  mockListEpisodes: vi.fn(),
}));

vi.mock("#lib/series", () => ({ getSeries: mockGetSeries }));

vi.mock("#lib/episode", () => ({ listEpisodes: mockListEpisodes }));

vi.mock("#lib/locale", async () => {
  const { loadAdminMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadAdminMessages };
});

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT001"),
}));

vi.mock("#lib/auth-session", () => ({
  isSignedInTenantAdmin: () => Promise.resolve(true),
  isSignedInTenantEditor: () => Promise.resolve(true),
  redirectToLoginIfSessionRejected: () => Promise.resolve(),
}));

vi.mock("#lib/tenant-timezone", () => ({
  getTenantDisplayTimeZone: () => Promise.resolve("UTC"),
  readTenantTimeZone: () => Promise.resolve("UTC"),
}));

vi.mock("#lib/public-api", () => ({
  getTenantCurrency: () => Promise.resolve("JPY"),
}));

vi.mock("#lib/tenant-episode-review-settings", () => ({
  getTenantEpisodeReviewSettings: () => Promise.resolve({ ok: false }),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

vi.mock("#components/tenant-role-gate", () => ({
  TenantEditorOnly: ({ children }: { children: ReactNode }) => children,
}));

// The Help link reads the platform's Help policy through a cached read,
// which needs the Cache Components runtime; its own tests cover it.
vi.mock("#components/console-help-link", () => ({
  ConsoleHelpLink: () => null,
}));

// It reads the router, which only an app rendering provides.
vi.mock("#components/flash-toast", () => ({ FlashToast: () => null }));

vi.mock("../../_components/series-import-dialog", () => ({
  SeriesImportDialog: () => null,
}));

vi.mock("./_components/episode-campaign-prices-dialog", () => ({
  EpisodeCampaignPricesDialog: () => null,
}));

vi.mock("./_components/episode-credits-range-dialog", () => ({
  EpisodeCreditsRangeDialog: () => null,
}));

vi.mock("./_components/episode-free-windows-dialog", () => ({
  EpisodeFreeWindowsDialog: () => null,
}));

vi.mock("./_components/episodes-sortable-list", () => ({
  EpisodesSortableList: () => null,
}));

// Its Actions are `"use server"`, so the module cannot be evaluated here.
vi.mock("./_lib/actions", () => ({
  createSeriesCampaignPricesAction: vi.fn(),
  createSeriesFreeWindowsAction: vi.fn(),
  reorderEpisodesAction: vi.fn(),
}));

const renderPage = (seriesId = "SERIES001") =>
  renderResolvedServerComponent(
    SeriesEpisodesPage({
      params: Promise.resolve({
        locale: "en",
        series_id: seriesId,
        tenant_id: "TENANT001",
      }),
      searchParams: Promise.resolve({}),
    })
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mockGetSeries.mockReset();
  mockListEpisodes.mockReset();
});

describe("SeriesEpisodesPage", () => {
  it("reads the series the URL names and links to its screens", async () => {
    mockGetSeries.mockResolvedValue({
      ok: true,
      series: { id: "SERIES001-ID", title: "Moonlit Harbor" },
    });
    mockListEpisodes.mockResolvedValue({ episodes: [], ok: true });

    await renderPage();

    expect(mockGetSeries).toHaveBeenCalledWith({ publicId: "SERIES001" });
    expect(
      screen.getByRole("link", { name: "Back to series" }).getAttribute("href")
    ).toBe("/series/SERIES001");
  });

  it.each([
    ["longer than a public ID can be", "S".repeat(256)],
    ["blank", " "],
    ["the build placeholder", STATIC_PARAM_PLACEHOLDER],
  ])("answers 404 without reading a series ID that is %s", async (_, id) => {
    // React reports what the page threw.
    vi.spyOn(console, "error").mockReturnValue();

    await expect(renderPage(id)).rejects.toThrow(
      "NEXT_HTTP_ERROR_FALLBACK;404"
    );
    expect(mockGetSeries).not.toHaveBeenCalled();
    expect(mockListEpisodes).not.toHaveBeenCalled();
  });
});
