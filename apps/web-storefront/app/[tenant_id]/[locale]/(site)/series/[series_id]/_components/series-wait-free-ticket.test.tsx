// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderServerTree } from "#lib/render-server-tree";

import { SeriesWaitFreeTicket } from "./series-wait-free-ticket";

const { mockGetMyWaitFreeTicketState } = vi.hoisted(() => ({
  mockGetMyWaitFreeTicketState: vi.fn(),
}));

vi.mock("#lib/wait-free", () => ({
  getMyWaitFreeTicketState: mockGetMyWaitFreeTicketState,
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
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

const renderTicket = async () => {
  await renderServerTree(
    <SeriesWaitFreeTicket
      locale="en"
      seriesId="SERIES_ID"
      tenantId="tenant-1"
      timeZone="Asia/Tokyo"
    />
  );

  return document.body.textContent;
};

describe("SeriesWaitFreeTicket", () => {
  beforeEach(() => {
    mockGetMyWaitFreeTicketState.mockReset();
  });

  it("says a ready ticket is ready", async () => {
    mockGetMyWaitFreeTicketState.mockResolvedValue({
      ok: true,
      value: { openUntil: new Map(), ready: true },
    });

    await expect(renderTicket()).resolves.toBe(
      "Your free ticket for this series is ready."
    );
    expect(mockGetMyWaitFreeTicketState).toHaveBeenCalledWith(
      "tenant-1",
      "SERIES_ID",
      "access-token",
      "en"
    );
  });

  it("says when the next ticket is ready in the tenant's time zone", async () => {
    mockGetMyWaitFreeTicketState.mockResolvedValue({
      ok: true,
      value: {
        nextAvailableAt: "2026-10-06T03:00:00Z",
        openUntil: new Map(),
        ready: false,
      },
    });

    await expect(renderTicket()).resolves.toBe(
      "Your next free ticket is ready on Tue, Oct 6, 12:00 PM."
    );
  });

  it("says nothing to a guest", async () => {
    mockGetMyWaitFreeTicketState.mockResolvedValue({ ok: true, value: null });

    await expect(renderTicket()).resolves.toBe("");
  });

  it("says the ticket could not be checked when its state could not be read", async () => {
    mockGetMyWaitFreeTicketState.mockResolvedValue({
      message: "The service is unavailable.",
      ok: false,
    });
    await renderTicket();

    expect(screen.getByRole("alert").textContent).toBe(
      "Could not check your free ticketThe service is unavailable."
    );
  });
});
