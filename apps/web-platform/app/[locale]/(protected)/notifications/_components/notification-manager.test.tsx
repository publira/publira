// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { NotificationItem } from "#lib/notification";

import { NotificationManager } from "./notification-manager";

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#lib/locale", () => ({ getLocale: () => Promise.resolve("en") }));

vi.mock("next/link", () => ({
  default: ({ children, href }: React.ComponentProps<"a">) => (
    <a href={href}>{children}</a>
  ),
}));

// The Actions are `"use server"`, so the module they live in cannot be
// evaluated here at all.
vi.mock("../_lib/actions", () => ({
  markAllNotificationsAsReadAction: vi.fn(),
  markNotificationAsReadAction: vi.fn(),
}));

const notification = (
  id: string,
  overrides: Partial<NotificationItem> = {}
): NotificationItem => ({
  createdAt: "2026-06-01T00:00:00Z",
  description: "Could not publish Episode 1 (Series A) for the tenant Acme.",
  href: "/tenants/SeedTNNTAAA1",
  id,
  isRead: false,
  notificationType: "episode_publish_failed",
  title: "Could not publish the episode",
  ...overrides,
});

afterEach(() => {
  cleanup();
});

describe("NotificationManager", () => {
  it("shows an empty state when the first page is empty", async () => {
    render(
      await NotificationManager({
        notifications: [],
        pageSize: 10,
        timeZone: "UTC",
        unreadCount: 0,
      })
    );

    expect(screen.getByText("No notifications yet.")).toBeDefined();
    expect(screen.queryByLabelText("Notifications pagination")).toBeNull();
    expect(screen.queryByText("Mark all as read")).toBeNull();
  });

  it("does not show an empty state when a later page is empty", async () => {
    render(
      await NotificationManager({
        notifications: [],
        pageSize: 10,
        previousHref: "/notifications?token=previous",
        timeZone: "UTC",
        unreadCount: 0,
      })
    );

    expect(
      screen.getByText("There are no notifications to show on this page.")
    ).toBeDefined();
    const previous = screen.getByRole("link", { name: "Previous" });
    expect(previous.getAttribute("href")).toBe("/notifications?token=previous");
  });

  it("renders unread rows, links, and read buttons", async () => {
    render(
      await NotificationManager({
        nextHref: "/notifications?token=next",
        notifications: [
          notification("n1"),
          notification("n2", {
            createdAt: "2026-05-31T00:00:00Z",
            href: undefined,
            isRead: true,
            title: "Notification",
          }),
        ],
        pageSize: 10,
        previousHref: "/notifications?token=previous",
        timeZone: "UTC",
        unreadCount: 1,
      })
    );

    const titleLink = screen.getByRole("link", {
      name: "Could not publish the episode",
    });

    expect(titleLink.getAttribute("href")).toBe("/tenants/SeedTNNTAAA1");
    expect(screen.getByText("Jun 1, 2026, 12:00 AM")).toBeDefined();
    expect(screen.getByText("Unread")).toBeDefined();
    expect(screen.getByText("Read")).toBeDefined();
    expect(
      screen.getByRole("button", {
        name: "Mark Could not publish the episode as read",
      }).textContent
    ).toBe("Mark as read");
    expect(
      screen.queryByRole("button", { name: "Mark Notification as read" })
    ).toBeNull();
    expect(screen.getByText("Mark all as read")).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Previous" }).getAttribute("href")
    ).toBe("/notifications?token=previous");
    expect(
      screen.getByRole("link", { name: "Next" }).getAttribute("href")
    ).toBe("/notifications?token=next");
    expect(
      screen.getByText("Showing up to 10 per page, newest first.")
    ).toBeDefined();
  });

  it("shows only an error when loading fails", async () => {
    render(
      await NotificationManager({
        listErrorMessage: "Could not load the notifications.",
        nextHref: "/notifications?token=next",
        notifications: [],
        pageSize: 10,
        previousHref: "/notifications?token=previous",
        timeZone: "UTC",
        unreadCount: 2,
      })
    );

    const sectionError = screen.getByRole("alert");
    expect(sectionError.textContent).toContain(
      "Could not display notifications"
    );
    expect(sectionError.textContent).toContain(
      "Could not load the notifications."
    );
    expect(screen.queryByText("No notifications yet.")).toBeNull();
    expect(screen.queryByLabelText("Notifications pagination")).toBeNull();
    expect(screen.queryByText("Mark all as read")).toBeNull();
  });

  it("shows creation times in the platform default time zone", async () => {
    render(
      await NotificationManager({
        notifications: [notification("n1")],
        pageSize: 10,
        timeZone: "America/Los_Angeles",
        unreadCount: 1,
      })
    );

    expect(screen.getByText("May 31, 2026, 5:00 PM")).toBeDefined();
    expect(screen.queryByText("Jun 1, 2026, 12:00 AM")).toBeNull();
  });
});
