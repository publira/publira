// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AccessTicketItem } from "#lib/access-ticket-shared";

import { TicketManager } from "./ticket-manager";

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

// The revoke button is a client component carrying a Server Action and
// useRouter, so all that is checked here is that the list renders one per row.
vi.mock("#components/revoke-access-ticket-button", () => ({
  RevokeTicketButton: ({ ticketId }: { ticketId: string }) => (
    <button type="button">{`Revoke ${ticketId}`}</button>
  ),
}));

const ticket = (publicId: string): AccessTicketItem => ({
  publicId,
  createdAt: "2026-06-01T00:00:00Z",
  episodePublicId: "EPISODE001",
  episodeTitle: "Episode 1",
  expiresAt: "",
  id: `id-${publicId}`,
  note: "",
  revokedAt: "",
  seriesPublicId: "SERIES001",
  seriesTitle: "Series A",
  status: "active",
  userEmail: "reader@example.com",
  userName: "Reader",
  userPublicId: "USER001",
});

afterEach(() => {
  cleanup();
});

describe("TicketManager", () => {
  it("says nothing is registered yet when the first page is empty", async () => {
    render(
      await TicketManager({
        locale: "en",
        pageSize: 20,
        tenantId: "TENANT001",
        tickets: [],
        timeZone: "UTC",
      })
    );

    expect(screen.getByText("There are no tickets yet.")).toBeDefined();
    expect(screen.queryByLabelText("Access tickets pagination")).toBeNull();
  });

  it("does not say the whole list is empty when a later page is empty", async () => {
    render(
      await TicketManager({
        locale: "en",
        pageSize: 20,
        previousHref: "?token=previous",
        tenantId: "TENANT001",
        tickets: [],
        timeZone: "UTC",
      })
    );

    expect(screen.getByText("No tickets to show on this page.")).toBeDefined();
    // The recovery links stay. Hiding them would leave no way back to the list.
    const previous = screen.getByRole("link", { name: "Previous" });
    expect(previous.getAttribute("href")).toBe("?token=previous");
    expect(screen.queryByRole("link", { name: "Next" })).toBeNull();
  });

  it("lists the status and the note of an active ticket", async () => {
    render(
      await TicketManager({
        locale: "en",
        pageSize: 20,
        tenantId: "TENANT001",
        tickets: [
          {
            ...ticket("TICKET001"),
            note: "For review",
            status: "active",
          },
        ],
        timeZone: "UTC",
      })
    );

    expect(screen.getByText("Active")).toBeDefined();
    expect(screen.getByText("For review")).toBeDefined();
    expect(screen.getByText("Revoke id-TICKET001")).toBeDefined();
  });

  it("names the reader, the episode, and the series without their public IDs", async () => {
    const { container } = render(
      await TicketManager({
        locale: "en",
        pageSize: 20,
        tenantId: "TENANT001",
        tickets: [ticket("TICKET001")],
        timeZone: "UTC",
      })
    );

    expect(screen.getByText("Reader")).toBeDefined();
    expect(screen.getByText("reader@example.com")).toBeDefined();
    expect(screen.getByText("Episode 1")).toBeDefined();
    expect(screen.getByText("Series A")).toBeDefined();
    expect(container.textContent).not.toMatch(/USER001|EPISODE001|SERIES001/u);
    // The mocked Revoke button prints the ticket's key, which holds its ID.
    expect(screen.queryByText("TICKET001")).toBeNull();
  });

  it("shows a reader without a name by email address, once", async () => {
    render(
      await TicketManager({
        locale: "en",
        pageSize: 20,
        tenantId: "TENANT001",
        tickets: [{ ...ticket("TICKET001"), userName: "" }],
        timeZone: "UTC",
      })
    );

    expect(screen.getAllByText("reader@example.com")).toHaveLength(1);
  });

  it("renders the per-row actions and the pager on a later page", async () => {
    render(
      await TicketManager({
        locale: "en",
        nextHref: "?token=next",
        pageSize: 20,
        previousHref: "?token=previous",
        tenantId: "TENANT001",
        tickets: [ticket("TICKET001")],
        timeZone: "UTC",
      })
    );

    expect(screen.getByText("Revoke id-TICKET001")).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Previous" }).getAttribute("href")
    ).toBe("?token=previous");
    expect(
      screen.getByRole("link", { name: "Next" }).getAttribute("href")
    ).toBe("?token=next");
  });

  it("shows only the error and does not call the list empty when the fetch fails", async () => {
    render(
      await TicketManager({
        listErrorMessage: "Could not load the tickets.",
        locale: "en",
        nextHref: "?token=next",
        pageSize: 20,
        previousHref: "?token=previous",
        tenantId: "TENANT001",
        tickets: [],
        timeZone: "UTC",
      })
    );

    // A failed read is a failed section, so it is reported the way every other
    // screen reports one: `SectionError`, with role="alert" and a title naming
    // the list that is missing.
    const sectionError = screen.getByRole("alert");
    expect(sectionError.textContent).toContain(
      "Could not display the access tickets"
    );
    expect(sectionError.textContent).toContain("Could not load the tickets.");
    expect(screen.queryByText("There are no tickets yet.")).toBeNull();
    expect(screen.queryByText("No tickets to show on this page.")).toBeNull();
    expect(screen.queryByLabelText("Access tickets pagination")).toBeNull();
  });
});
