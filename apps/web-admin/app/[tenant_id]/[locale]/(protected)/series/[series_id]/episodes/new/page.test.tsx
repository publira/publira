// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { STATIC_PARAM_PLACEHOLDER } from "@publira/utils/next-static-params";
import { cleanup, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";

import NewEpisodePage from "./page";

const { mockEpisodeForm, mockGetSeries, mockGetTenantEpisodeReviewSettings } =
  vi.hoisted(() => ({
    mockEpisodeForm: vi.fn(),
    mockGetSeries: vi.fn(),
    mockGetTenantEpisodeReviewSettings: vi.fn(),
  }));

vi.mock("#lib/series", () => ({ getSeries: mockGetSeries }));

vi.mock("#lib/locale", async () => {
  const { loadAdminMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadAdminMessages };
});

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT001"),
}));

vi.mock("#lib/auth-session", () => ({
  isSignedInTenantEditor: () => Promise.resolve(true),
  redirectToLoginIfSessionRejected: () => Promise.resolve(),
}));

vi.mock("#lib/tenant-timezone", () => ({
  readTenantTimeZone: () => Promise.resolve("UTC"),
}));

vi.mock("#lib/public-api", () => ({
  getTenantCurrency: () => Promise.resolve("JPY"),
}));

vi.mock("#lib/tenant-episode-review-settings", () => ({
  getTenantEpisodeReviewSettings: mockGetTenantEpisodeReviewSettings,
}));

vi.mock("#lib/tenant-purchase-settings", () => ({
  getTenantPurchaseSettings: () => Promise.resolve({ ok: false }),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

vi.mock("#components/tenant-role-gate", () => ({
  TenantEditorRoute: ({ children }: { children: ReactNode }) => children,
  TenantRoleRouteSkeleton: () => null,
}));

// The Help link reads the platform's Help policy through a cached read,
// which needs the Cache Components runtime; its own tests cover it.
vi.mock("#components/console-help-link", () => ({
  ConsoleHelpLink: () => null,
}));

// It reads the router, which only an app rendering provides.
vi.mock("#components/flash-toast", () => ({ FlashToast: () => null }));

vi.mock("../_components/episode-form", () => ({
  EpisodeForm: (props: { reviewRequired: boolean }) => {
    mockEpisodeForm(props);

    return null;
  },
}));

// Its Actions are `"use server"`, so the module cannot be evaluated here.
vi.mock("../_lib/actions", () => ({ createEpisodeAction: vi.fn() }));

const renderPage = (seriesId = "SERIES001") =>
  renderResolvedServerComponent(
    NewEpisodePage({
      params: Promise.resolve({
        locale: "en",
        series_id: seriesId,
        tenant_id: "TENANT001",
      }),
    })
  );

beforeEach(() => {
  mockGetTenantEpisodeReviewSettings.mockResolvedValue({
    episodeReviewRequired: false,
    ok: true,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mockGetSeries.mockReset();
});

describe("NewEpisodePage", () => {
  it("names the series by its title above the heading", async () => {
    mockGetSeries.mockResolvedValue({
      ok: true,
      series: { id: "SERIES001-ID", title: "Moonlit Harbor" },
    });

    await renderPage();

    expect(screen.getByText("Moonlit Harbor")).toBeTruthy();
  });

  it.each([
    ["requires review", { episodeReviewRequired: true, ok: true }, true],
    ["requires none", { episodeReviewRequired: false, ok: true }, false],
    ["could not be asked", { message: "Unavailable", ok: false }, false],
  ])(
    "tells the form about review when the tenant %s",
    async (_, settings, reviewRequired) => {
      mockGetSeries.mockResolvedValue({
        ok: true,
        series: { id: "SERIES001-ID", title: "Moonlit Harbor" },
      });
      mockGetTenantEpisodeReviewSettings.mockResolvedValue(settings);

      await renderPage();

      expect(mockEpisodeForm).toHaveBeenCalledWith(
        expect.objectContaining({ reviewRequired })
      );
    }
  );

  it("names the series by its public ID when the read reports a failure", async () => {
    mockGetSeries.mockResolvedValue({ message: "Unavailable", ok: false });

    await renderPage();

    expect(screen.getByText("SERIES001")).toBeTruthy();
  });

  // The header's **Back to list** leads to the episodes, so a second one to the
  // series list would be the same name with another destination.
  it("shows the failure in place of the form, with one way back to a list", async () => {
    mockGetSeries.mockResolvedValue({ message: "Unavailable", ok: false });

    await renderPage();

    expect(screen.getByRole("alert").textContent).toBe(
      "Could not display the seriesUnavailable"
    );
    expect(
      screen.getByRole("link", { name: "Back to list" }).getAttribute("href")
    ).toBe("/series/SERIES001/episodes");
  });

  it("names the series by its public ID when the read throws", async () => {
    // React reports what the boundary caught.
    vi.spyOn(console, "error").mockReturnValue();
    mockGetSeries.mockRejectedValue(new Error("internal"));

    await renderPage();

    expect(screen.getByText("SERIES001")).toBeTruthy();
    expect(
      screen.getByRole("heading", { level: 1, name: "Create episode" })
    ).toBeTruthy();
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
  });
});
