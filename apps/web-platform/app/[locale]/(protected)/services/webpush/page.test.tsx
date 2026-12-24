// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";
import { getPlatformWebPushSettings } from "#lib/webpush-settings";

import PlatformWebPushSettingsPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("#lib/webpush-settings", () => ({
  getPlatformWebPushSettings: vi.fn(),
}));

vi.mock("#lib/auth-session", () => ({
  redirectToLoginIfSessionRejected: () => Promise.resolve(),
  verifyPlatformSession: vi.fn(),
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

// Its Actions are `"use server"`, so the module cannot be evaluated here.
vi.mock("./_components/webpush-settings-form", () => ({
  WebPushSettingsForm: () => null,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("PlatformWebPushSettingsPage", () => {
  it("keeps the heading when the settings read throws", async () => {
    // React reports what the boundary caught.
    vi.spyOn(console, "error").mockReturnValue();

    vi.mocked(getPlatformWebPushSettings).mockRejectedValue(
      new Error("internal")
    );

    await renderResolvedServerComponent(PlatformWebPushSettingsPage());

    expect(screen.getByText("Could not display the settings")).toBeDefined();
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Browser notifications",
      })
    ).toBeDefined();
  });
});
