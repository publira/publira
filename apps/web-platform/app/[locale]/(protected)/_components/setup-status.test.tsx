// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getPlatformEmailSettings } from "#lib/email-settings";
import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";

import { SetupStatusSection } from "./setup-status";

const unreadable = { message: "The API is down.", ok: false } as const;

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("#lib/auth-session", () => ({
  redirectToLoginIfSessionRejected: () => Promise.resolve(),
}));

vi.mock("#lib/email-settings", () => ({ getPlatformEmailSettings: vi.fn() }));

vi.mock("#lib/platform-policy", () => ({
  getPlatformPolicy: () => Promise.resolve(unreadable),
  getPlatformRetentionDefaults: () => Promise.resolve(unreadable),
}));

vi.mock("#lib/platform-settings", () => ({
  getPlatformSettings: () => Promise.resolve(unreadable),
}));

vi.mock("#lib/search-settings", () => ({
  getPlatformSearchSettingsForRootLocale: () => Promise.resolve(unreadable),
}));

vi.mock("#lib/storage-settings", () => ({
  getPlatformStorageSettings: () => Promise.resolve(unreadable),
}));

vi.mock("#lib/webpush-settings", () => ({
  getPlatformWebPushSettings: () => Promise.resolve(unreadable),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SetupStatusSection", () => {
  it("marks the row whose read threw as unavailable and keeps the others", async () => {
    // React reports what the boundary caught.
    vi.spyOn(console, "error").mockReturnValue();

    vi.mocked(getPlatformEmailSettings).mockRejectedValue(
      new Error("internal")
    );

    await renderResolvedServerComponent(SetupStatusSection());

    const email = within(screen.getByRole("row", { name: /Email delivery/u }));

    expect(email.getByText("Couldn't check")).toBeDefined();
    expect(email.getByText("Please try again later.")).toBeDefined();
    expect(
      email.getByRole("link", { name: "Manage" }).getAttribute("href")
    ).toBe("/services/email");

    const storage = within(screen.getByRole("row", { name: /Image storage/u }));

    expect(storage.getByText("The API is down.")).toBeDefined();
    expect(screen.getByRole("heading", { name: "Setup status" })).toBeDefined();
  });
});
