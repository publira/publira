// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminPageTestProvider } from "#components/admin-page-test-provider";
import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";
import { getTenantCommunityLimitSettings } from "#lib/tenant-community-limits";
import { getTenantRetentionSettings } from "#lib/tenant-retention-settings";

import PolicySettingsPage from "./page";

vi.mock("#lib/locale", async () => {
  const { loadAdminMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadAdminMessages };
});

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT001"),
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

vi.mock("#lib/tenant-community-limits", () => ({
  getTenantCommunityLimitSettings: vi.fn(),
}));

vi.mock("#lib/tenant-retention-settings", () => ({
  getTenantRetentionSettings: vi.fn(),
}));

// Its Actions are `"use server"`, so the module cannot be evaluated here.
vi.mock("./_lib/actions", () => ({
  updateTenantCommunityLimitsAction: vi.fn(),
  updateTenantRetentionSettingsAction: vi.fn(),
}));

vi.mock("../_components/settings-tab-nav", () => ({
  SettingsTabNav: () => null,
}));

const LIMITS_ERROR =
  "Could not load the community limits. Please try again later.";

const RETENTION_ERROR =
  "Could not load the retention periods. Please try again later.";

const minuteDay = { perDay: 200, perMinute: 5 };
const hourDay = { perDay: 20, perHour: 5 };

afterEach(() => {
  cleanup();
});

describe("PolicySettingsPage", () => {
  it("shows each failed read's message and no limit or period", async () => {
    vi.mocked(getTenantCommunityLimitSettings).mockResolvedValue({
      message: LIMITS_ERROR,
      ok: false,
      requiresSignIn: false,
    });
    vi.mocked(getTenantRetentionSettings).mockResolvedValue({
      message: RETENTION_ERROR,
      ok: false,
      requiresSignIn: false,
    });

    await renderResolvedServerComponent(
      <AdminPageTestProvider>{PolicySettingsPage()}</AdminPageTestProvider>
    );

    expect(screen.getByText(LIMITS_ERROR)).toBeDefined();
    expect(screen.getByText(RETENTION_ERROR)).toBeDefined();
    expect(screen.queryByText(/^Platform/u)).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();

    for (const name of [
      "Save the community limits",
      "Save the retention periods",
    ]) {
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name }).disabled
      ).toBe(true);
    }
  });

  it("keeps the card that was read when the other could not be", async () => {
    vi.mocked(getTenantCommunityLimitSettings).mockResolvedValue({
      ok: true,
      overrides: { commentPost: { perDay: 50, perMinute: 2 } },
      platformDefaults: {
        commentPost: minuteDay,
        commentReport: minuteDay,
        contactMessagePerAccount: hourDay,
        contactMessagePerClient: hourDay,
        duplicateCommentWindowMinutes: 10,
        episodeRating: minuteDay,
        notificationSettings: minuteDay,
        viewerPreferences: minuteDay,
      },
      revision: 4n,
    });
    vi.mocked(getTenantRetentionSettings).mockResolvedValue({
      message: RETENTION_ERROR,
      ok: false,
      requiresSignIn: false,
    });

    await renderResolvedServerComponent(
      <AdminPageTestProvider>{PolicySettingsPage()}</AdminPageTestProvider>
    );

    const save = screen.getByRole<HTMLButtonElement>("button", {
      name: "Save the community limits",
    });

    expect(save.disabled).toBe(false);

    const formData = new FormData(save.form ?? undefined);

    expect(formData.get("comment_post_per_minute")).toBe("2");
    expect(formData.get("revision")).toBe("4");
    expect(screen.queryByText(/Platform default: \d+ day/u)).toBeNull();
  });
});
