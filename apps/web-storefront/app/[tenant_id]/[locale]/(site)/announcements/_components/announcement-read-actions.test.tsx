// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AnnouncementActions,
  MarkAllAnnouncementsAsReadButton,
} from "./announcement-read-actions";

const { markAll, markOne, openAndMark } = vi.hoisted(() => ({
  markAll: vi.fn(),
  markOne: vi.fn(),
  openAndMark: vi.fn(),
}));

vi.mock("../_lib/actions", () => ({
  markAllAnnouncementsAsReadAction: markAll,
  markAnnouncementAsReadAction: markOne,
  markAnnouncementAsReadAndNavigateAction: openAndMark,
}));

// `<Message>` is an async Server Component, which the client renderer cannot
// mount. It resolves through the real catalog here, so the assertions stay on
// the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const announcements = [
  { id: "a1", isRead: false, linkUrl: null, title: "Spring issue" },
  { id: "a2", isRead: false, linkUrl: "/series", title: "Site maintenance" },
  { id: "a3", isRead: true, linkUrl: "/labels", title: "New labels" },
];

/**
 * `AnnouncementActions` is an async Server Component, which the client renderer
 * cannot mount on its own: awaiting it hands `render` the elements.
 */
const renderList = async ({ hasSession = true } = {}) => {
  const rows = await Promise.all(
    announcements.map(async (announcement) => ({
      actions: await AnnouncementActions({
        announcement,
        hasSession,
        tenantId,
      }),
      id: announcement.id,
    }))
  );

  render(
    <>
      <MarkAllAnnouncementsAsReadButton tenantId={tenantId} />
      {rows.map(({ actions, id }) => (
        <React.Fragment key={id}>{actions}</React.Fragment>
      ))}
    </>
  );
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const controls = [
  {
    action: markOne,
    fields: { announcementId: "a2", locale: "en", tenantId },
    label: "Mark as read",
    name: "Mark Site maintenance as read",
  },
  {
    action: openAndMark,
    fields: { announcementId: "a2", locale: "en", tenantId },
    label: "Open and mark as read",
    name: "Open Site maintenance and mark it as read",
  },
  {
    action: markAll,
    fields: { locale: "en", tenantId },
    label: "Mark all as read",
    name: "Mark all as read",
  },
];

describe("the announcements list's mark-as-read controls", () => {
  it("names each unread row's controls after its announcement", async () => {
    await renderList();

    expect(
      screen
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual([
      null,
      "Mark Spring issue as read",
      "Mark Site maintenance as read",
      "Open Site maintenance and mark it as read",
    ]);
  });

  it("leaves a read row its link alone", async () => {
    await renderList();

    const link = screen.getByRole("link", { name: "Open link" });
    expect(link.getAttribute("href")).toBe("/labels");
  });

  it("offers a signed-out visitor the links and nothing to mark", async () => {
    await renderList({ hasSession: false });

    expect(
      screen.getAllByRole("link").map((link) => link.getAttribute("href"))
    ).toEqual(["/series", "/labels"]);
    expect(
      screen.queryByRole("button", { name: "Mark Spring issue as read" })
    ).toBeNull();
  });

  it.each(controls)(
    "$name shows it is being handled, then why it failed",
    async ({ action, fields, label, name }) => {
      const { promise, resolve } = Promise.withResolvers<{
        message: string;
        ok: false;
      }>();

      action.mockReturnValueOnce(promise);
      await renderList();
      const button = screen.getByRole("button", { name });
      expect(button.textContent).toBe(label);

      fireEvent.click(button);

      await waitFor(() => {
        expect(button.textContent).toBe("Updating…");
      });
      expect(button).toHaveProperty("disabled", true);
      expect(action).toHaveBeenCalledOnce();
      expect(Object.fromEntries(action.mock.calls[0]?.[1])).toEqual(fields);

      resolve({ message: "Could not mark it as read.", ok: false });

      await expect(
        screen.findByText("Could not mark it as read.")
      ).resolves.toBeDefined();
      expect(button.textContent).toBe(label);
      expect(button).toHaveProperty("disabled", false);
    }
  );
});
