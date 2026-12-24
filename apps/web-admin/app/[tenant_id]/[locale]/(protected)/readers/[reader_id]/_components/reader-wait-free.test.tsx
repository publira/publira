// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen, within } from "@testing-library/react";
import type React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ReaderWaitFreeItem } from "#lib/reader-wait-free";

import { ReaderWaitFree } from "./reader-wait-free";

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

vi.mock("next/link", () => ({
  default: ({ children, href }: React.ComponentProps<"a">) => (
    <a href={href}>{children}</a>
  ),
}));

afterEach(() => {
  cleanup();
});

const state = (
  overrides: Partial<ReaderWaitFreeItem> = {}
): ReaderWaitFreeItem => ({
  nextAvailableAt: "",
  offered: true,
  openTickets: [],
  seriesId: "018f0e6a-5000-7000-8000-000000000201",
  seriesPublicId: "SERIES001",
  seriesTitle: "Series 1",
  ...overrides,
});

const renderStates = async (
  props: Partial<Parameters<typeof ReaderWaitFree>[0]> = {}
) =>
  render(
    await ReaderWaitFree({
      locale: "en",
      pageSize: 20,
      states: [],
      timeZone: "Asia/Seoul",
      ...props,
    })
  );

const row = (name: string) =>
  within(screen.getByRole("row", { name: new RegExp(`^${name} `, "u") }));

describe("ReaderWaitFree", () => {
  it("tells a ticket that is ready from one still to come and one that never will", async () => {
    await renderStates({
      states: [
        state({ nextAvailableAt: "2026-06-01T20:00:00Z" }),
        state({ seriesId: "2", seriesTitle: "Series 2" }),
        state({
          nextAvailableAt: "2026-06-01T20:00:00Z",
          offered: false,
          seriesId: "3",
          seriesTitle: "Series 3",
        }),
      ],
    });

    // 2026-06-01T20:00Z is already 2 June in Asia/Seoul.
    expect(row("Series 1").getByText(/^Ready on Jun 2, 2026/u)).toBeTruthy();
    expect(row("Series 2").getByText("Ready")).toBeTruthy();
    expect(row("Series 3").getByText("No longer offered")).toBeTruthy();
    expect(row("Series 3").queryByText(/^Ready/u)).toBeNull();
  });

  it("links each episode a ticket still opens, with when it closes", async () => {
    await renderStates({
      states: [
        state({
          openTickets: [
            {
              episodeId: "018f0e6a-5000-7000-8000-000000000101",
              episodePublicId: "EPISODE001",
              episodeTitle: "Episode 1",
              expiresAt: "2026-06-03T20:00:00Z",
            },
          ],
        }),
      ],
    });

    expect(
      screen.getByRole("link", { name: "Episode 1" }).getAttribute("href")
    ).toBe("/series/SERIES001/episodes/EPISODE001");
    expect(screen.getByText(/^Open until Jun 4, 2026/u)).toBeTruthy();
  });

  it("says so when the reader has used no free ticket", async () => {
    await renderStates();

    expect(
      screen.getByText("This reader has not used a free ticket.")
    ).toBeTruthy();
  });

  it("renders the failure instead of the list", async () => {
    await renderStates({ listErrorMessage: "Please try again later." });

    expect(
      screen.getByText("Could not display this reader's free tickets")
    ).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(
      screen.queryByText("This reader has not used a free ticket.")
    ).toBeNull();
  });
});
