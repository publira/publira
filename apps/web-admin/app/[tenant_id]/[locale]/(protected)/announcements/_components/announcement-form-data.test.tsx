// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AnnouncementItem } from "#lib/announcement-shared";

import { AnnouncementFormData } from "./announcement-form-data";

const {
  mockFindTenantLocales,
  mockListAllSeries,
  mockListSubscriptionPlanNames,
} = vi.hoisted(() => ({
  mockFindTenantLocales: vi.fn(),
  mockListAllSeries: vi.fn(),
  mockListSubscriptionPlanNames: vi.fn(),
}));

vi.mock("#lib/tenant-locales", () => ({
  findTenantLocales: mockFindTenantLocales,
}));

vi.mock("#lib/tenant-timezone", () => ({
  readTenantTimeZone: () => Promise.resolve("UTC"),
}));

vi.mock("#lib/series", () => ({
  listAllSeries: mockListAllSeries,
}));

vi.mock("#lib/subscription-plan", () => ({
  listSubscriptionPlanNames: mockListSubscriptionPlanNames,
}));

vi.mock("#lib/locale", () => ({ getLocale: () => Promise.resolve("en") }));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

// The form itself is the subject of its own tests; here it only says it was
// rendered, for which announcement, and with which plans and series.
vi.mock("./announcement-form", () => ({
  AnnouncementForm: ({
    announcement,
    plans,
    plansErrorMessage,
    series,
    seriesErrorMessage,
  }: {
    announcement?: { id: string };
    plans: readonly { name: string }[];
    plansErrorMessage?: string;
    series: readonly { title: string }[];
    seriesErrorMessage?: string;
  }) => (
    <>
      <p>Form for {announcement?.id ?? "a new announcement"}</p>
      <p>Plans: {plans.map(({ name }) => name).join(", ")}</p>
      {plansErrorMessage ? <p>{plansErrorMessage}</p> : null}
      <p>Series: {series.map(({ title }) => title).join(", ")}</p>
      {seriesErrorMessage ? <p>{seriesErrorMessage}</p> : null}
    </>
  ),
}));

const scheduled: AnnouncementItem = {
  audience: null,
  body: "A new chapter goes out on Monday.",
  createdAt: "2099-05-29T00:00:00Z",
  deliverAt: "2099-06-01T00:00:00Z",
  deliveredAt: "",
  deliveredCount: 0n,
  delivery: "preferred",
  id: "018f0f90-0001-7000-8000-000000000101",
  linkUrl: "",
  openedCount: 0n,
  pinned: false,
  pinnedUntil: "",
  title: "Coming on Monday",
  translatedLocales: ["en", "ja"],
  translations: [
    {
      body: "A new chapter goes out on Monday.",
      locale: "en",
      title: "Coming on Monday",
    },
    {
      body: "A new chapter goes out on Monday (Japanese).",
      locale: "ja",
      title: "Coming on Monday (Japanese)",
    },
  ],
};

beforeEach(() => {
  mockListAllSeries.mockResolvedValue({ ok: true, series: [] });
  mockListSubscriptionPlanNames.mockResolvedValue({ ok: true, plans: [] });
  mockFindTenantLocales.mockResolvedValue({
    defaultLocale: "en",
    supportedLocales: ["en", "ja"],
  });
});

afterEach(() => {
  cleanup();
});

describe("AnnouncementFormData", () => {
  it("opens a scheduled announcement for editing once the site's languages are read", async () => {
    render(
      await AnnouncementFormData({
        action: vi.fn(),
        announcement: scheduled,
        tenantId: "TENANT001",
      })
    );

    expect(screen.getByText(`Form for ${scheduled.id}`)).toBeDefined();
  });

  // A save replaces every translation with what the form posts, and without
  // the languages the form would post the default one alone.
  it("does not open the edit form when the site's languages cannot be read", async () => {
    mockFindTenantLocales.mockResolvedValue(null);

    render(
      await AnnouncementFormData({
        action: vi.fn(),
        announcement: scheduled,
        tenantId: "TENANT001",
      })
    );

    expect(screen.queryByText(`Form for ${scheduled.id}`)).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain(
      "Could not open the announcement for editing"
    );
  });

  it("still opens the create form in the default language alone when the languages cannot be read", async () => {
    mockFindTenantLocales.mockResolvedValue(null);

    render(
      await AnnouncementFormData({ action: vi.fn(), tenantId: "TENANT001" })
    );

    expect(screen.getByText("Form for a new announcement")).toBeDefined();
  });

  // The plans are read by name alone, which every member of staff may read,
  // so the form offers them whoever writes the announcement.
  it("offers the subscription condition every plan of the tenant by name", async () => {
    mockListSubscriptionPlanNames.mockResolvedValue({
      ok: true,
      plans: [
        { name: "Monthly pass", publicId: "PLAN0001" },
        { name: "Yearly pass", publicId: "PLAN0002" },
      ],
    });

    render(
      await AnnouncementFormData({ action: vi.fn(), tenantId: "TENANT001" })
    );

    expect(mockListSubscriptionPlanNames).toHaveBeenCalledWith(
      "TENANT001",
      "en"
    );
    expect(screen.getByText("Plans: Monthly pass, Yearly pass")).toBeDefined();
  });

  it("leaves the plan select empty with the reason beside it when the plans cannot be read", async () => {
    mockListSubscriptionPlanNames.mockResolvedValue({
      message: "Could not load the subscription plans.",
      ok: false,
      plans: [],
      requiresSignIn: false,
    });

    render(
      await AnnouncementFormData({ action: vi.fn(), tenantId: "TENANT001" })
    );

    expect(screen.getByText("Form for a new announcement")).toBeDefined();
    expect(
      screen.getByText("Could not load the subscription plans.")
    ).toBeDefined();
  });

  it("offers the series condition every series of the tenant", async () => {
    mockListAllSeries.mockResolvedValue({
      ok: true,
      series: [{ title: "Harbor Lights" }, { title: "Night Ferry" }],
    });

    render(
      await AnnouncementFormData({ action: vi.fn(), tenantId: "TENANT001" })
    );

    expect(
      screen.getByText("Series: Harbor Lights, Night Ferry")
    ).toBeDefined();
  });

  it("leaves the series picker empty with the reason beside it when the series cannot be read", async () => {
    mockListAllSeries.mockResolvedValue({
      message: "Could not load the series.",
      ok: false,
      series: [],
    });

    render(
      await AnnouncementFormData({ action: vi.fn(), tenantId: "TENANT001" })
    );

    expect(screen.getByText("Form for a new announcement")).toBeDefined();
    expect(screen.getByText("Series:")).toBeDefined();
    expect(screen.getByText("Could not load the series.")).toBeDefined();
  });
});
