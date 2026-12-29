// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen, within } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderServerComponent } from "#lib/render-server-component";

import type { SeriesListItem } from "../series-types";
import { SeriesManager } from "./series-manager";

vi.mock("#lib/messages", () => ({
  getMessagesFor: () =>
    Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
  loadAdminMessages: () => Promise.resolve(sharedCatalog("en")),
}));

vi.mock("#components/client-message", () => ({
  ClientMessage: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
  useClientMessages: () => bindMessages(sharedCatalog("en"), "en"),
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

vi.mock("next/link", () => ({
  default: ({ children, href }: React.ComponentProps<"a">) => (
    <a href={href}>{children}</a>
  ),
}));

afterEach(() => {
  cleanup();
});

const series: SeriesListItem = {
  ageRating: "all",
  availability: "all",
  bundleDiscountPercent: 0,
  creatorCredits: [],
  eyeCatchImageUpdatedAt: "",
  eyeCatchImageVariants: [],
  genreIds: [],
  id: "SERIES001-ID",
  isPublished: false,
  labelId: "LABEL001",
  labelName: "Label A",
  publicId: "SERIES001",
  publishedAt: "",
  readingPeriodHours: 72,
  rentalPeriodHours: 0,
  scheduleWeekdays: [],
  status: "ongoing",
  synopsis: "A synopsis",
  tagNames: [],
  title: "Existing Series",
};

const now = Temporal.Instant.from("2026-10-10T00:00:00Z");

describe("SeriesManager", () => {
  it("says nothing is registered yet when the first page is empty", async () => {
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: true,
        filters: {
          ageRating: "",
          labelId: "",
          query: "",
          status: "",
          token: "",
        },
        labels: [],
        locale: "en",
        pageSize: 20,
        series: [],
        timeZone: "UTC",
      })
    );

    expect(
      screen.getByText("No series have been registered yet.")
    ).toBeDefined();
    expect(screen.queryByLabelText("Series list pagination")).toBeNull();
  });

  it("says nothing matches when a search narrows the list to nothing", async () => {
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: true,
        filters: {
          ageRating: "",
          labelId: "",
          query: "Moonlit",
          status: "",
          token: "",
        },
        labels: [],
        locale: "en",
        pageSize: 20,
        series: [],
        timeZone: "UTC",
      })
    );

    expect(screen.getByText("No series match these filters.")).toBeDefined();
    expect(
      screen.queryByText("No series have been registered yet.")
    ).toBeNull();
    expect(
      screen.getByRole<HTMLInputElement>("searchbox", { name: "Title or ID" })
        .value
    ).toBe("Moonlit");
  });

  it("tells series of the same title apart by their IDs", async () => {
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: true,
        filters: {
          ageRating: "",
          labelId: "",
          query: "",
          status: "",
          token: "",
        },
        labels: [],
        locale: "en",
        pageSize: 20,
        series: [
          series,
          { ...series, id: "SERIES002-ID", publicId: "SERIES002" },
        ],
        timeZone: "UTC",
      })
    );

    expect(
      within(screen.getByRole("row", { name: /SERIES002/u }))
        .getByRole("link", { name: "Episodes" })
        .getAttribute("href")
    ).toBe("/series/SERIES002/episodes");
  });

  it("shows the publication time as a wall clock in the tenant time zone", async () => {
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: true,
        filters: {
          ageRating: "",
          labelId: "",
          query: "",
          status: "",
          token: "",
        },
        labels: [],
        locale: "en",
        pageSize: 20,
        series: [
          {
            ...series,
            isPublished: true,
            publishedAt: "2026-10-01T00:00:00Z",
          },
        ],
        timeZone: "America/Los_Angeles",
      })
    );

    expect(
      screen.getByRole("cell", { name: "Sep 30, 2026, 5:00 PM" })
    ).toBeDefined();
  });

  it("does not say the whole list is empty when a later page is empty", async () => {
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: true,
        filters: {
          ageRating: "",
          labelId: "",
          query: "",
          status: "",
          token: "",
        },
        labels: [],
        locale: "en",
        pageSize: 20,
        previousHref: "?token=previous",
        series: [],
        timeZone: "UTC",
      })
    );

    expect(screen.getByText("No Series to show on this page.")).toBeDefined();
    // The recovery links stay. Hiding them would leave no way back to the list.
    expect(screen.getByLabelText("Series list pagination")).toBeDefined();
  });

  it("shows only the error and does not call the list empty when the fetch fails", async () => {
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: true,
        filters: {
          ageRating: "",
          labelId: "",
          query: "",
          status: "",
          token: "",
        },
        labels: [],
        listErrorMessage: "Could not load the series.",
        locale: "en",
        nextHref: "?token=next",
        pageSize: 20,
        previousHref: "?token=previous",
        series: [],
        timeZone: "UTC",
      })
    );

    // A failed read is a failed section, so it is reported the way every other
    // screen reports one: `SectionError`, with role="alert" and a title naming
    // the list that is missing.
    const sectionError = screen.getByRole("alert");
    expect(sectionError.textContent).toContain("Could not display series");
    expect(sectionError.textContent).toContain("Could not load the series.");
    expect(
      screen.queryByText("No series have been registered yet.")
    ).toBeNull();
    expect(screen.queryByText("No Series to show on this page.")).toBeNull();
    expect(screen.queryByLabelText("Series list pagination")).toBeNull();
  });

  it("keeps the chosen status and age rating in the filters", async () => {
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: true,
        filters: {
          ageRating: "r15",
          labelId: "",
          query: "",
          status: "completed",
          token: "",
        },
        labels: [],
        locale: "en",
        pageSize: 20,
        series: [],
        timeZone: "UTC",
      })
    );

    expect(screen.getByText("Serialization status")).toBeDefined();
    expect(screen.getByText("Age rating")).toBeDefined();
    const form = screen.getByRole("button", { name: "Apply" }).closest("form");
    expect(Object.fromEntries(new FormData(form ?? undefined))).toMatchObject({
      age_rating: "r15",
      status: "completed",
    });
  });

  it("offers an editor to edit each series", async () => {
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: true,
        filters: {
          ageRating: "",
          labelId: "",
          query: "",
          status: "",
          token: "",
        },
        labels: [],
        locale: "en",
        pageSize: 20,
        series: [series],
        timeZone: "UTC",
      })
    );

    expect(
      screen.getByRole("link", { name: "Edit" }).getAttribute("href")
    ).toBe("/series/SERIES001");
    expect(screen.queryByRole("link", { name: "View" })).toBeNull();
  });

  it("offers an auditor only to view each series", async () => {
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: false,
        filters: {
          ageRating: "",
          labelId: "",
          query: "",
          status: "",
          token: "",
        },
        labels: [],
        locale: "en",
        pageSize: 20,
        series: [series],
        timeZone: "UTC",
      })
    );

    expect(
      screen.getByRole("link", { name: "View" }).getAttribute("href")
    ).toBe("/series/SERIES001");
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
  });

  it("narrows the list by the tenant's labels", async () => {
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: true,
        filters: {
          ageRating: "",
          labelId: "LABEL002-ID",
          query: "",
          status: "",
          token: "",
        },
        labels: [
          { id: "LABEL001-ID", name: "Harbor Press" },
          { id: "LABEL002-ID", name: "Lighthouse Books" },
        ],
        locale: "en",
        pageSize: 20,
        series: [],
        timeZone: "UTC",
      })
    );

    expect(screen.getByText("Label")).toBeDefined();
    expect(
      document.querySelector<HTMLInputElement>('input[name="label_id"]')?.value
    ).toBe("LABEL002-ID");
  });

  it("says the list cannot be narrowed by label when the labels cannot be read", async () => {
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: true,
        filters: {
          ageRating: "",
          labelId: "",
          query: "",
          status: "",
          token: "",
        },
        labels: null,
        locale: "en",
        pageSize: 20,
        series: [],
        timeZone: "UTC",
      })
    );

    expect(
      screen.getByText(
        "Could not load the labels, so the list cannot be narrowed by one right now. Please try again later."
      )
    ).toBeDefined();
    expect(document.querySelector('input[name="label_id"]')).toBeNull();
  });

  // Apply must not drop a label the URL names just because the labels could
  // not be read for the picker.
  it("carries the label the URL names when the labels cannot be read", async () => {
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: true,
        filters: {
          ageRating: "",
          labelId: "LABEL002-ID",
          query: "",
          status: "",
          token: "",
        },
        labels: null,
        locale: "en",
        pageSize: 20,
        series: [],
        timeZone: "UTC",
      })
    );

    expect(
      screen.getByText(
        "Could not load the labels. The list stays narrowed to the label it was opened with; choose Reset to see every series."
      )
    ).toBeDefined();
    expect(
      document.querySelector<HTMLInputElement>('input[name="label_id"]')?.value
    ).toBe("LABEL002-ID");
  });

  it("shows the synopsis whole, leaving the cut to the line clamp, so a character is never split", async () => {
    // The emoji is one character in two UTF-16 code units, at the 56th and
    // 57th: a cut by code units leaves half of it, drawn as U+FFFD.
    const synopsis = `${"a".repeat(55)}\u{1F4D6} continues on the next line`;
    await renderServerComponent(
      await SeriesManager({
        now,
        canEdit: true,
        filters: {
          ageRating: "",
          labelId: "",
          query: "",
          status: "",
          token: "",
        },
        labels: [],
        locale: "en",
        pageSize: 20,
        series: [{ ...series, synopsis }],
        timeZone: "UTC",
      })
    );

    const row = screen.getByRole("row", { name: /Existing Series/u });
    const cell = within(row).getByText(synopsis);
    expect(cell.textContent).not.toContain("\uFFFD");
  });

  // The site hides a series until its publication time passes, so a time still
  // ahead must not read as live on the list.
  it.each([
    { expected: "Draft", isPublished: false, publishedAt: "" },
    {
      expected: "Scheduled",
      isPublished: true,
      publishedAt: "2026-11-01T01:00:00Z",
    },
    {
      expected: "Published",
      isPublished: true,
      publishedAt: now.toString(),
    },
    {
      expected: "Published",
      isPublished: true,
      publishedAt: "2026-10-01T01:00:00Z",
    },
    { expected: "Published", isPublished: true, publishedAt: "" },
    { expected: "Published", isPublished: true, publishedAt: "not-a-time" },
  ])(
    'shows a series published at "$publishedAt" as $expected',
    async ({ expected, isPublished, publishedAt }) => {
      await renderServerComponent(
        await SeriesManager({
          now,
          canEdit: true,
          filters: {
            ageRating: "",
            labelId: "",
            query: "",
            status: "",
            token: "",
          },
          labels: [],
          locale: "en",
          pageSize: 20,
          series: [{ ...series, isPublished, publishedAt }],
          timeZone: "UTC",
        })
      );

      const row = screen.getByRole("row", { name: /Existing Series/u });
      expect(within(row).getByText(expected)).toBeDefined();
    }
  );
});
