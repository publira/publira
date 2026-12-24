// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getPlatformPolicy } from "#lib/platform-policy";
import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";

import RateLimitsPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadPlatformMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadPlatformMessages };
});

vi.mock("#lib/auth-session", () => ({ verifyPlatformSession: vi.fn() }));

vi.mock("#lib/platform-policy", () => ({
  getPlatformPolicy: vi.fn(),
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

// Their Actions are `"use server"`, so the modules cannot be evaluated here.
vi.mock("#components/reauthentication", () => ({ Request: () => null }));

vi.mock("./_components/rate-limits-form", () => ({
  Root: () => null,
  SaveBar: () => null,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("RateLimitsPage", () => {
  it("keeps the heading when the policy read throws", async () => {
    // React reports what the boundary caught.
    vi.spyOn(console, "error").mockReturnValue();
    vi.mocked(getPlatformPolicy).mockRejectedValue(new Error("internal"));

    await renderResolvedServerComponent(RateLimitsPage());

    expect(screen.getByText("Could not display the settings")).toBeDefined();
    expect(
      screen.getByRole("heading", { level: 1, name: "Rate limits" })
    ).toBeDefined();
  });
});
