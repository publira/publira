// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { isSignedInTenantAdmin } from "#lib/auth-session";
import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";

import IntegrationsAppLinksPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadAdminMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadAdminMessages };
});

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT001"),
}));

vi.mock("#lib/auth-session", () => ({
  isSignedInTenantAdmin: vi.fn(),
  isSignedInTenantEditor: vi.fn(),
  redirectToLoginIfSessionRejected: () => Promise.resolve(),
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

// The Help link reads the platform's Help policy through a cached read,
// which needs the Cache Components runtime; its own tests cover it.
vi.mock("#components/console-help-link", () => ({
  ConsoleHelpLink: () => null,
}));

vi.mock("#lib/tenant-mobile-app-association", () => ({
  MAX_ANDROID_CERT_FINGERPRINTS: 10,
  getTenantMobileAppAssociation: () =>
    Promise.resolve({
      association: {
        ios: { bundleIdentifier: "com.example.reader", teamId: "ABCDE12345" },
      },
      ok: true,
    }),
}));

// Its Actions are `"use server"`, so the module cannot be evaluated here.
vi.mock("./_lib/actions", () => ({ updateAppLinksAction: vi.fn() }));

const ADMIN_ONLY_NOTICE =
  "Only a tenant administrator can change this setting. You have read-only access.";

const teamId = () =>
  screen.getByRole<HTMLInputElement>("textbox", { name: /^Apple Team ID/u });

const iosToggle = () =>
  screen.getByRole("checkbox", { name: "Links open in the tenant's iOS app" });

const submitButton = () =>
  screen.getByRole("button", { name: "Save the app links" });

afterEach(() => {
  cleanup();
});

describe("IntegrationsAppLinksPage", () => {
  it("opens the form for a tenant admin", async () => {
    vi.mocked(isSignedInTenantAdmin).mockResolvedValue(true);

    await renderResolvedServerComponent(IntegrationsAppLinksPage());

    expect(teamId().matches(":disabled")).toBe(false);
    expect(iosToggle().getAttribute("aria-disabled")).not.toBe("true");
    expect(submitButton().matches(":disabled")).toBe(false);
    expect(screen.queryByText(ADMIN_ONLY_NOTICE)).toBeNull();
  });

  it("shows any other role the stored apps with every control closed", async () => {
    vi.mocked(isSignedInTenantAdmin).mockResolvedValue(false);

    await renderResolvedServerComponent(IntegrationsAppLinksPage());

    expect(screen.getByText(ADMIN_ONLY_NOTICE)).toBeTruthy();
    expect(teamId().value).toBe("ABCDE12345");
    expect(teamId().matches(":disabled")).toBe(true);
    expect(iosToggle().getAttribute("aria-disabled")).toBe("true");
    expect(submitButton().matches(":disabled")).toBe(true);
  });
});
