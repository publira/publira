// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen, within } from "@testing-library/react";
import type React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ContactMessageItem } from "#lib/contact-message-shared";

import { ContactMessageManager } from "./contact-message-manager";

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

const contactMessage = (
  overrides: Partial<ContactMessageItem> = {}
): ContactMessageItem => ({
  assigneeName: "",
  assigneePublicId: "",
  assigneeUserId: "",
  body: "The second episode will not open for me.",
  createdAt: "2026-06-01T20:00:00Z",
  entries: [],
  entryCount: 0,
  handledAt: "",
  id: "018f0f80-0003-7000-8000-000000000001",
  publicId: "CONTACT0001",
  reference: "7K3MA-9QXTB",
  replyToEmail: "reader@example.com",
  senderName: "Reader One",
  senderPublicId: "READER00001",
  staffNote: "",
  status: "unhandled",
  subject: "Cannot open an episode",
  ...overrides,
});

afterEach(() => {
  cleanup();
});

describe("ContactMessageManager", () => {
  it("lists a message's subject, sender, reply-to address, state, assignee, and arrival in the tenant time zone", async () => {
    render(
      await ContactMessageManager({
        narrowedBy: "none",
        locale: "en",
        messages: [contactMessage()],
        pageSize: 20,
        timeZone: "Asia/Seoul",
      })
    );

    expect(
      screen
        .getByRole("link", { name: "Cannot open an episode" })
        .getAttribute("href")
    ).toBe("/contact-messages/CONTACT0001");
    expect(
      screen.getByRole("link", { name: "Reader One" }).getAttribute("href")
    ).toBe("/readers/READER00001");
    expect(screen.getByText("reader@example.com")).toBeTruthy();
    expect(screen.getByText("Unhandled")).toBeTruthy();
    expect(screen.getByText("Unassigned")).toBeTruthy();
    // 2026-06-01T20:00Z is already 2 June in Asia/Seoul.
    expect(screen.getByText(/Jun 2, 2026/u)).toBeTruthy();
  });

  it("names the message a guest sent without linking it to an account", async () => {
    render(
      await ContactMessageManager({
        narrowedBy: "none",
        locale: "en",
        messages: [contactMessage({ senderName: "", senderPublicId: "" })],
        pageSize: 20,
        timeZone: "Asia/Seoul",
      })
    );

    expect(screen.getByText("Guest")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Reader One" })).toBeNull();
  });

  it("links a message the reader gave no subject by the stand-in for one", async () => {
    render(
      await ContactMessageManager({
        narrowedBy: "none",
        locale: "en",
        messages: [contactMessage({ subject: "" })],
        pageSize: 20,
        timeZone: "Asia/Seoul",
      })
    );

    expect(screen.getByRole("link", { name: "No subject" })).toBeTruthy();
  });

  it("shows a message somebody is assigned to as in progress, naming the assignee", async () => {
    render(
      await ContactMessageManager({
        narrowedBy: "none",
        locale: "en",
        messages: [
          contactMessage({
            assigneeName: "Staff Two",
            assigneePublicId: "STAFF000002",
            assigneeUserId: "018f0f80-0001-7000-8000-000000000002",
            status: "in_progress",
          }),
        ],
        pageSize: 20,
        timeZone: "Asia/Seoul",
      })
    );

    const [, row] = screen.getAllByRole("row");

    if (!row) {
      throw new Error("the message has no row");
    }

    const cells = within(row).getAllByRole("cell");

    const headers = screen
      .getAllByRole("columnheader")
      .map((header) => header.textContent);

    expect(cells[headers.indexOf("Status")]?.textContent).toBe("In progress");
    expect(cells[headers.indexOf("Assignee")]?.textContent).toBe("Staff Two");
    expect(screen.queryByText("Unassigned")).toBeNull();
  });

  it("shows a handled message as handled while it keeps its assignee", async () => {
    render(
      await ContactMessageManager({
        narrowedBy: "none",
        locale: "en",
        messages: [
          contactMessage({
            assigneeName: "Staff Two",
            assigneePublicId: "STAFF000002",
            assigneeUserId: "018f0f80-0001-7000-8000-000000000002",
            handledAt: "2026-06-03T00:00:00Z",
            status: "handled",
          }),
        ],
        pageSize: 20,
        timeZone: "Asia/Seoul",
      })
    );

    expect(screen.getByText("Handled")).toBeTruthy();
    expect(screen.getByText("Staff Two")).toBeTruthy();
  });

  it("marks the messages staff have answered, and only those", async () => {
    render(
      await ContactMessageManager({
        narrowedBy: "none",
        locale: "en",
        messages: [
          contactMessage({
            entryCount: 2,
            handledAt: "2026-06-03T00:00:00Z",
            status: "handled",
          }),
          contactMessage({
            id: "018f0f80-0003-7000-8000-000000000002",
            publicId: "CONTACT0002",
            subject: "Do you have an app?",
          }),
        ],
        pageSize: 20,
        timeZone: "Asia/Seoul",
      })
    );

    const answered = screen.getByRole("row", {
      name: /Cannot open an episode/u,
    });

    const waiting = screen.getByRole("row", { name: /Do you have an app\?/u });
    expect(within(answered).getByText("Answered")).toBeTruthy();
    expect(within(waiting).queryByText("Answered")).toBeNull();
  });

  it("says nothing has arrived yet for a tenant nobody has written to", async () => {
    render(
      await ContactMessageManager({
        narrowedBy: "none",
        locale: "en",
        messages: [],
        pageSize: 20,
        timeZone: "Asia/Seoul",
      })
    );

    expect(
      screen.getByText("There are no contact messages to show.")
    ).toBeTruthy();
    expect(
      screen.getByText("Nothing has arrived through the contact form yet.")
    ).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("points at the filter when no message is in the state that was asked for", async () => {
    render(
      await ContactMessageManager({
        narrowedBy: "status",
        locale: "en",
        messages: [],
        pageSize: 20,
        timeZone: "Asia/Seoul",
      })
    );

    expect(
      screen.getByText(
        "No message is in this state. Try another state, or reset the filter."
      )
    ).toBeTruthy();
  });

  it("says to check the code when no message has the reference that was asked for", async () => {
    render(
      await ContactMessageManager({
        locale: "en",
        messages: [],
        narrowedBy: "reference",
        pageSize: 20,
        timeZone: "Asia/Seoul",
      })
    );

    expect(
      screen.getByText(
        "No message has this reference. Check it against the one the reader was given."
      )
    ).toBeTruthy();
  });

  it("renders the failure instead of the list and the pager when the read failed", async () => {
    render(
      await ContactMessageManager({
        narrowedBy: "none",
        listErrorMessage: "Could not load the contact messages.",
        locale: "en",
        messages: [],
        nextHref: "?token=next-token",
        pageSize: 20,
        timeZone: "Asia/Seoul",
      })
    );

    expect(
      screen.getByText("Could not load the contact messages.")
    ).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it("pages through the inbox when the list spans more than one page", async () => {
    render(
      await ContactMessageManager({
        narrowedBy: "none",
        locale: "en",
        messages: [contactMessage()],
        nextHref: "?token=next-token",
        pageSize: 20,
        previousHref: "?token=previous-token",
        timeZone: "Asia/Seoul",
      })
    );

    const pager = screen.getByRole("navigation", {
      name: "Contact messages pagination",
    });

    const hrefs = [...pager.querySelectorAll("a")].map((link) =>
      link.getAttribute("href")
    );

    expect(hrefs).toEqual(["?token=previous-token", "?token=next-token"]);
  });
});
