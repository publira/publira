// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SeriesEpisodeFilterTarget } from "#lib/list-filter-target";

import { CommentFilterForm } from "./comment-filter-form";

vi.mock("#lib/messages", () => ({
  getMessagesFor: () =>
    Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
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

// The series and episode pickers read the tenant's catalog on their own; what
// is checked here is where the form's Reset leads, not what they offer.
vi.mock("#components/series-episode-filter-fields", () => ({
  SeriesEpisodeFilterFields: () => null,
}));

afterEach(() => {
  cleanup();
});

const unnarrowedTarget: SeriesEpisodeFilterTarget = {
  episodeFilter: { id: "", publicId: "" },
  episodes: [],
  series: [],
  seriesFilter: { id: "", publicId: "" },
};

describe("CommentFilterForm", () => {
  it("resets the comment filters and keeps the report queue's state and page", async () => {
    render(
      await CommentFilterForm({
        filters: {
          episode: "EPISODE001",
          reportStatus: "open",
          reportToken: "report-cursor-token",
          series: "SERIES001",
          status: "pending",
          token: "cursor-token",
        },
        locale: "en",
        target: unnarrowedTarget,
        tenantId: "tenant-1",
        timeZone: "Asia/Tokyo",
      })
    );

    const href = screen
      .getByRole("link", { name: "Reset" })
      .getAttribute("href");

    const url = new URL(href ?? "", "https://admin.example.com");

    expect(url.pathname).toBe("/comments");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      report_status: "open",
      report_token: "report-cursor-token",
    });
  });

  it("resets to the bare screen when the report queue is not narrowed either", async () => {
    render(
      await CommentFilterForm({
        filters: {
          episode: "",
          reportStatus: "",
          reportToken: "",
          series: "SERIES001",
          status: "hidden",
          token: "",
        },
        locale: "en",
        target: unnarrowedTarget,
        tenantId: "tenant-1",
        timeZone: "Asia/Tokyo",
      })
    );

    expect(
      screen.getByRole("link", { name: "Reset" }).getAttribute("href")
    ).toBe("/comments");
  });
});
