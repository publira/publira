// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TenantLocalesFields } from "./tenant-locales-fields";

const { mockGetPlatformSettings } = vi.hoisted(() => ({
  mockGetPlatformSettings: vi.fn(),
}));

vi.mock("#lib/platform-settings", () => ({
  getPlatformSettings: mockGetPlatformSettings,
}));

vi.mock("./tenant-locales-picker", () => ({
  TenantLocalesPicker: ({
    initialDefaultLocale = "none",
  }: {
    initialDefaultLocale?: string;
  }) => <p>Opens on {initialDefaultLocale}</p>,
}));

afterEach(() => {
  cleanup();
});

describe("TenantLocalesFields", () => {
  it("opens on the platform's default language", async () => {
    mockGetPlatformSettings.mockResolvedValueOnce({
      defaultLocale: "ja",
      ok: true,
    });

    render(await TenantLocalesFields());

    expect(screen.getByText("Opens on ja")).toBeDefined();
  });

  it("opens on no language and says why when the default cannot be read", async () => {
    mockGetPlatformSettings.mockResolvedValueOnce({
      message: "Could not load platform settings.",
      ok: false,
    });

    render(await TenantLocalesFields());

    expect(screen.getByText("Opens on none")).toBeDefined();
    expect(screen.getByText("Could not load platform settings.")).toBeDefined();
  });
});
