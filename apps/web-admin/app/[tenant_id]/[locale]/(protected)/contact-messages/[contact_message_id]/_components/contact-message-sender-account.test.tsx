// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ContactMessageSenderAccount } from "./contact-message-sender-account";

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

afterEach(() => {
  cleanup();
});

describe("ContactMessageSenderAccount", () => {
  it("links a signed-in sender to what they bought and what opens for them", () => {
    render(
      <ContactMessageSenderAccount
        contactMessage={{
          senderName: "Reader One",
          senderPublicId: "READER00001",
        }}
      />
    );

    const link = screen.getByRole("link", { name: "Open the reader's page" });
    expect(link.getAttribute("href")).toBe("/readers/READER00001");
    // The answer being written is on this page.
    expect(link.getAttribute("target")).toBe("_blank");
    expect(
      screen.getByText(
        /^Reader One was signed in to this account when they sent the message\./u
      )
    ).toBeTruthy();
  });

  it("links a guest to no account and warns that a matching address proves nothing", () => {
    render(
      <ContactMessageSenderAccount
        contactMessage={{ senderName: "", senderPublicId: "" }}
      />
    );

    expect(screen.queryByRole("link")).toBeNull();
    expect(
      screen.getByText(/A reader with the same reply-to address/u)
    ).toBeTruthy();
  });
});
