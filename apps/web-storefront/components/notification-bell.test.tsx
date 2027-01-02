// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { NotificationItem } from "#lib/notification";

import * as NotificationBell from "./notification-bell";

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const { mockMarkOpenedNotificationAsRead } = vi.hoisted(() => ({
  mockMarkOpenedNotificationAsRead: vi.fn(),
}));

vi.mock("#lib/notification-actions", () => ({
  markOpenedNotificationAsReadAction: mockMarkOpenedNotificationAsRead,
}));

vi.mock("./locale-context", () => ({
  useLocale: () => "ja",
  useTenantDefaultLocale: () => "en",
}));

afterEach(cleanup);

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const unreadNotification = {
  href: "/series/SR01/episodes/EP01",
  id: "n1",
  isRead: false,
} satisfies Partial<NotificationItem>;

const renderBell = ({
  state = "empty",
  unreadCount = 0,
}: {
  state?: "empty" | "error" | "notification";
  unreadCount?: number;
} = {}) =>
  render(
    <NotificationBell.Root>
      <NotificationBell.Trigger unreadCount={unreadCount}>
        {unreadCount > 0
          ? `Notifications, ${unreadCount} unread`
          : "Notifications, none unread"}
      </NotificationBell.Trigger>
      <NotificationBell.Content>
        <NotificationBell.Header unreadCount={unreadCount}>
          Notifications
        </NotificationBell.Header>
        {state === "empty" ? (
          <NotificationBell.Empty>
            <NotificationBell.EmptyTitle>
              You have no notifications yet.
            </NotificationBell.EmptyTitle>
            <NotificationBell.EmptyDescription>
              When an episode is published, your notifications appear here.
            </NotificationBell.EmptyDescription>
          </NotificationBell.Empty>
        ) : null}
        {state === "error" ? (
          <NotificationBell.Error>
            Could not display your notifications.
          </NotificationBell.Error>
        ) : null}
        {state === "notification" ? (
          <NotificationBell.List>
            <NotificationBell.Item
              notification={unreadNotification}
              tenantId={tenantId}
            >
              <NotificationBell.ItemState>Unread</NotificationBell.ItemState>
              <NotificationBell.ItemTitle>
                A new episode has been published
              </NotificationBell.ItemTitle>
              <NotificationBell.ItemDescription>
                “Episode 1” has been published.
              </NotificationBell.ItemDescription>
            </NotificationBell.Item>
          </NotificationBell.List>
        ) : null}
        <NotificationBell.More href="/ja/notifications">
          View all
        </NotificationBell.More>
      </NotificationBell.Content>
    </NotificationBell.Root>
  );

describe("NotificationBell", () => {
  it("shows no number while nothing is unread, and opens an empty menu that links to every notification", () => {
    renderBell();

    const trigger = screen.getByRole("button", {
      name: "Notifications, none unread",
    });

    expect(trigger.textContent).not.toContain("0");
    fireEvent.click(trigger);
    expect(screen.getByText("You have no notifications yet.")).toBeDefined();
    expect(
      screen.getByText(
        "When an episode is published, your notifications appear here."
      )
    ).toBeDefined();
    const more = screen.getByRole("link", { name: "View all" });
    expect(more.getAttribute("href")).toBe("/ja/notifications");
    fireEvent.click(more);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows how many notifications are unread", () => {
    renderBell({ unreadCount: 3 });
    expect(
      screen.getByRole("button", { name: "Notifications, 3 unread" })
    ).toBeDefined();
    expect(screen.getByText("3")).toBeDefined();
  });

  it("shows 99+ for more than 99 unread notifications", () => {
    renderBell({ unreadCount: 120 });
    expect(
      screen.getByRole("button", { name: "Notifications, 120 unread" })
    ).toBeDefined();
    expect(screen.getByText("99+")).toBeDefined();
  });

  it("links the latest notification in the menu to what it is about", () => {
    renderBell({ state: "notification" });
    fireEvent.click(
      screen.getByRole("button", { name: "Notifications, none unread" })
    );
    expect(
      screen
        .getByRole("link", { name: /A new episode has been published/u })
        .getAttribute("href")
    ).toBe("/ja/series/SR01/episodes/EP01");
  });

  it("marks a notification as read and closes the menu when its link is followed", () => {
    renderBell({ state: "notification", unreadCount: 1 });
    fireEvent.click(
      screen.getByRole("button", { name: "Notifications, 1 unread" })
    );
    expect(mockMarkOpenedNotificationAsRead).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("link", { name: /A new episode has been published/u })
    );
    expect(mockMarkOpenedNotificationAsRead).toHaveBeenCalledExactlyOnceWith(
      tenantId,
      "ja",
      "n1"
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the notification menu when the notifications fail to load", () => {
    renderBell({ state: "error" });
    fireEvent.click(
      screen.getByRole("button", { name: "Notifications, none unread" })
    );
    expect(
      screen.getByText("Could not display your notifications.")
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "View all" })).toBeDefined();
  });

  it("closes on Escape and returns the focus to the trigger", () => {
    renderBell();

    const trigger = screen.getByRole("button", {
      name: "Notifications, none unread",
    });

    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeDefined();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
