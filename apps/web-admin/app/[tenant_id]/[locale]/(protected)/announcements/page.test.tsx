// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { listAnnouncements } from "#lib/announcement";
import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";

import AnnouncementsPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadAdminMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadAdminMessages };
});

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT001"),
}));

vi.mock("#lib/announcement", () => ({
  listAnnouncements: vi.fn(),
}));

vi.mock("#lib/auth-session", () => ({
  isSignedInTenantEditor: () => Promise.resolve(true),
  redirectToLoginIfSessionRejected: () => Promise.resolve(),
}));

vi.mock("#lib/tenant-timezone", () => ({
  getTenantDisplayTimeZone: () => Promise.resolve("UTC"),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

// The Help link reads the platform's Help policy through a cached read,
// which needs the Cache Components runtime; its own tests cover it.
vi.mock("#components/console-help-link", () => ({
  ConsoleHelpLink: () => null,
}));

// The toast reads its copy from the messages provider the root layout places.
vi.mock("#components/flash-toast", () => ({
  FlashToast: () => null,
}));

// Its Actions are `"use server"`, so the module cannot be evaluated here.
vi.mock("./_components/announcement-manager", () => ({
  AnnouncementManager: () => null,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AnnouncementsPage", () => {
  it("keeps the heading and the create link when the list read throws", async () => {
    // React reports what the boundary caught.
    vi.spyOn(console, "error").mockReturnValue();
    vi.mocked(listAnnouncements).mockRejectedValue(new Error("internal"));

    await renderResolvedServerComponent(
      AnnouncementsPage({
        params: Promise.resolve({ locale: "en", tenant_id: "TENANT001" }),
        searchParams: Promise.resolve({}),
      })
    );

    expect(
      screen.getByText("Could not display the announcements")
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
    expect(
      screen.getByRole("heading", { level: 1, name: "Announcements" })
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Create an announcement" })
    ).toBeDefined();
  });
});
