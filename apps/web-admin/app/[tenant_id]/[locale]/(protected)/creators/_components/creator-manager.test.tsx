// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen, within } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderServerComponent } from "#lib/render-server-component";

import type { CreatorListItem } from "../creator-types";
import { CreatorManager } from "./creator-manager";

vi.mock("#lib/messages", () => ({
  getMessagesFor: () =>
    Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
  loadAdminMessages: () => Promise.resolve(sharedCatalog("en")),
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

const creator: CreatorListItem = {
  iconImageFileSizeBytes: 0n,
  iconImageUpdatedAt: "",
  iconImageUrl: "",
  id: "CREATOR001-ID",
  name: "Existing Author",
  profileText: "A profile",
  publicId: "CREATOR001",
};

const renderManager = async (creators: CreatorListItem[]) =>
  renderServerComponent(
    await CreatorManager({
      canEdit: true,
      locale: "en",
      pageSize: 20,
      creators,
    })
  );

describe("CreatorManager", () => {
  it("shows the profile whole, leaving the cut to the line clamp, so a character is never split", async () => {
    // The emoji is one character in two UTF-16 code units, at the 56th and
    // 57th: a cut by code units leaves half of it, drawn as U+FFFD.
    const profileText = `${"a".repeat(55)}\u{1F4D6} continues on the next line`;
    await renderManager([{ ...creator, profileText }]);

    const row = screen.getByRole("row", { name: /Existing Author/u });
    const cell = within(row).getByText(profileText);
    expect(cell.textContent).not.toContain("\uFFFD");
  });

  it("shows a dash for an empty profile", async () => {
    await renderManager([{ ...creator, profileText: " " }]);

    const row = screen.getByRole("row", { name: /Existing Author/u });
    expect(within(row).getByText("-")).toBeDefined();
  });
});
