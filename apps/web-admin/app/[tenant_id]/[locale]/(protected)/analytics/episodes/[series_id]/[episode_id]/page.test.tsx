// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getEpisode } from "#lib/episode";
import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";

import DropOffPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadAdminMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadAdminMessages };
});

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT001"),
}));

vi.mock("#lib/tenant-timezone", () => ({
  getTenantDisplayTimeZone: () => Promise.resolve("UTC"),
}));

vi.mock("#lib/auth-session", () => ({
  redirectToLoginIfSessionRejected: () => Promise.resolve(),
}));

vi.mock("#lib/episode", () => ({ getEpisode: vi.fn() }));

vi.mock("#lib/series", () => ({
  getSeries: () => Promise.resolve({ ok: true, series: { title: "Series" } }),
}));

vi.mock("#lib/engagement", () => ({
  getEpisodeDropOff: vi.fn(),
  statsCsvPath: () => "",
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

vi.mock("#components/tenant-role-gate", () => ({
  TenantAdminOnly: () => null,
}));

// The Help link reads the platform's Help policy through a cached read,
// which needs the Cache Components runtime; its own tests cover it.
vi.mock("#components/console-help-link", () => ({
  ConsoleHelpLink: () => null,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("DropOffPage", () => {
  it("keeps the heading when the episode read throws", async () => {
    // React reports what the boundaries caught.
    vi.spyOn(console, "error").mockReturnValue();
    vi.mocked(getEpisode).mockRejectedValue(new Error("internal"));

    await renderResolvedServerComponent(
      DropOffPage({
        params: Promise.resolve({
          episode_id: "EPISODE001",
          locale: "en",
          series_id: "SERIES001",
          tenant_id: "TENANT001",
        }),
        searchParams: Promise.resolve({}),
      })
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "Drop-off" })
    ).toBeDefined();
    expect(screen.getByText("Could not display drop-off")).toBeDefined();
  });
});
