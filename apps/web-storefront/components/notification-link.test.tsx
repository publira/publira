// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NotificationLink } from "./notification-link";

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

vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.ComponentProps<"a">) => (
    <a {...props}>{children}</a>
  ),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const renderLink = (
  props: Partial<React.ComponentProps<typeof NotificationLink>> = {}
) => {
  render(
    <NotificationLink
      href="/announcements"
      notification={{ id: "n1", isRead: false }}
      tenantId={tenantId}
      {...props}
    >
      A new announcement
    </NotificationLink>
  );

  return screen.getByRole("link", { name: "A new announcement" });
};

beforeEach(() => {
  mockMarkOpenedNotificationAsRead.mockReset();
});

afterEach(cleanup);

describe("NotificationLink", () => {
  it("marks the notification as read within the click, and leaves the click to the link", () => {
    const onClick = vi.fn();
    const link = renderLink({ onClick });

    expect(link.getAttribute("href")).toBe("/ja/announcements");
    // `fireEvent` answers `false` when a handler prevented the default.
    expect(fireEvent.click(link)).toBe(true);
    expect(mockMarkOpenedNotificationAsRead).toHaveBeenCalledExactlyOnceWith(
      tenantId,
      "ja",
      "n1"
    );
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("marks the notification as read on a middle click, and not on a right click", () => {
    const link = renderLink();

    fireEvent(link, new MouseEvent("auxclick", { bubbles: true, button: 2 }));
    expect(mockMarkOpenedNotificationAsRead).not.toHaveBeenCalled();

    fireEvent(link, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(mockMarkOpenedNotificationAsRead).toHaveBeenCalledOnce();
  });

  // A rejection nothing caught fails the Vitest run.
  it("leaves the click to the link when marking it as read fails", () => {
    mockMarkOpenedNotificationAsRead.mockRejectedValueOnce(
      new Error("offline")
    );

    expect(fireEvent.click(renderLink())).toBe(true);
  });

  it("is a plain link for a notification that is already read", () => {
    const link = renderLink({ notification: { id: "n1", isRead: true } });

    expect(fireEvent.click(link)).toBe(true);
    expect(mockMarkOpenedNotificationAsRead).not.toHaveBeenCalled();
  });
});
