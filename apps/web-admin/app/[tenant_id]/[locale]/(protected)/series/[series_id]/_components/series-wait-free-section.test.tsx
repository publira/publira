// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";

import { SeriesWaitFreeSection } from "./series-wait-free-section";

const { mockGetSettings } = vi.hoisted(() => ({ mockGetSettings: vi.fn() }));

vi.mock("#lib/series-wait-free", () => ({
  getSeriesWaitFreeSettings: mockGetSettings,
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

// Its Actions are `"use server"`, so the module cannot be evaluated here.
vi.mock("../../_lib/actions", () => ({
  updateSeriesWaitFreeSettingsAction: vi.fn(),
}));

const renderSection = () =>
  renderResolvedServerComponent(
    SeriesWaitFreeSection({
      seriesId: "018f0e6a-2000-7000-8000-000000000001",
      seriesPublicId: "SERIES001",
      tenantId: "TENANT001",
    })
  );

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mockGetSettings.mockReset();
});

describe("SeriesWaitFreeSection", () => {
  it("opens the form on the rule it read for the series", async () => {
    mockGetSettings.mockResolvedValue({
      ok: true,
      settings: {
        accessHours: 72,
        enabled: true,
        excludedLatestCount: 3,
        rechargeHours: 23,
      },
    });

    await renderSection();

    expect(mockGetSettings).toHaveBeenCalledWith({
      seriesId: "018f0e6a-2000-7000-8000-000000000001",
    });
    expect(
      screen
        .getByRole("switch", { name: "Offer free tickets on this series" })
        .getAttribute("aria-checked")
    ).toBe("true");
    expect(
      screen.getByRole<HTMLInputElement>("spinbutton", {
        name: /Hours until the next ticket/u,
      }).value
    ).toBe("23");
  });

  it("says why the rule is missing instead of a form when the read reports a failure", async () => {
    mockGetSettings.mockResolvedValue({
      message: "The API is unavailable.",
      ok: false,
    });

    await renderSection();

    expect(screen.getByRole("alert").textContent).toBe(
      "Could not show the free-if-you-wait settingsThe API is unavailable."
    );
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("names the missing rule and offers a retry when the read throws", async () => {
    // React reports what the boundary caught.
    vi.spyOn(console, "error").mockReturnValue();
    mockGetSettings.mockRejectedValue(new Error("internal"));

    await renderSection();

    expect(screen.getByRole("alert").textContent).toContain(
      "Could not show the free-if-you-wait settings"
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
  });
});
