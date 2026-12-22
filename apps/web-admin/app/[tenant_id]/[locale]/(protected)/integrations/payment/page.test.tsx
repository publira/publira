// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  listPaymentProviders,
  listTenantPaymentProviders,
} from "#lib/payment-settings";
import { getTenantCurrency } from "#lib/public-api";
import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";
import { getTenantPurchaseSettings } from "#lib/tenant-purchase-settings";

import IntegrationsPaymentPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadAdminMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadAdminMessages };
});

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT001"),
}));

vi.mock("#lib/admin-auth", () => ({
  getAdminCurrentUser: () =>
    Promise.resolve({ ok: true, user: { role: "TENANT_ADMIN" } }),
  isTenantAdminRole: () => true,
}));

vi.mock("#lib/auth-session", () => ({
  isSignedInTenantAdmin: () => Promise.resolve(true),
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

vi.mock("#components/tenant-role-gate", () => ({
  TenantAdminRoute: ({ children }: { children: ReactNode }) => children,
  TenantRoleRouteSkeleton: () => null,
}));

vi.mock("#lib/payment-settings", () => ({
  getTenantPaymentSettings: vi.fn(),
  listPaymentProviders: vi.fn(),
  listTenantPaymentProviders: vi.fn(),
}));

vi.mock("#lib/public-api", () => ({ getTenantCurrency: vi.fn() }));

vi.mock("#lib/store-payment-settings", () => ({
  getTenantStorePaymentSettings: () =>
    Promise.resolve({ message: "store settings", ok: false }),
  listTenantStoreProducts: () =>
    Promise.resolve({ message: "store products", ok: false }),
}));

vi.mock("#lib/tenant-detail", () => ({
  getTenantForSession: () => Promise.resolve({ ok: false }),
}));

vi.mock("#lib/tenant-purchase-settings", () => ({
  getTenantPurchaseSettings: vi.fn(),
}));

// Its Actions are `"use server"`, so the module cannot be evaluated here.
vi.mock("./_lib/actions", () => ({
  addTenantPaymentProviderAction: vi.fn(),
  removeTenantPaymentProviderAction: vi.fn(),
  saveTenantPaymentProviderAction: vi.fn(),
  updateTenantPaymentSettingsAction: vi.fn(),
  updateTenantPurchaseSettingsAction: vi.fn(),
  updateTenantStorePaymentSettingsAction: vi.fn(),
  updateTenantTipSettingsAction: vi.fn(),
}));

const DENIED = "You do not have permission to perform this action.";

afterEach(() => {
  cleanup();
});

describe("IntegrationsPaymentPage", () => {
  it("gives the reason the purchase settings could not be read on the tips card too", async () => {
    vi.mocked(listTenantPaymentProviders).mockResolvedValue({
      held: { currency: "JPY", currencyLocked: false, providers: [] },
      ok: true,
    });
    vi.mocked(listPaymentProviders).mockResolvedValue({
      ok: true,
      providers: [],
    });
    vi.mocked(getTenantCurrency).mockResolvedValue("JPY");
    vi.mocked(getTenantPurchaseSettings).mockResolvedValue({
      message: DENIED,
      ok: false,
    });

    await renderResolvedServerComponent(IntegrationsPaymentPage());

    expect(screen.getAllByText(DENIED)).toHaveLength(2);
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Save tip settings",
      }).disabled
    ).toBe(true);
  });

  it("says why the registered providers could not be read, not that none is set", async () => {
    const message =
      "Could not load the payment settings. Please try again later.";

    vi.mocked(listTenantPaymentProviders).mockResolvedValue({
      held: { currency: "JPY", currencyLocked: false, providers: [] },
      ok: true,
    });
    vi.mocked(listPaymentProviders).mockResolvedValue({ message, ok: false });
    vi.mocked(getTenantCurrency).mockResolvedValue("JPY");
    vi.mocked(getTenantPurchaseSettings).mockResolvedValue({
      message: DENIED,
      ok: false,
    });

    await renderResolvedServerComponent(IntegrationsPaymentPage());

    expect(screen.getByText(message)).toBeDefined();
    expect(screen.queryByText("Not set")).toBeNull();
  });
});
