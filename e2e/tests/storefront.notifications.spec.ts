import { expect, test } from "@playwright/test";

import { applyScenarioSql } from "../src/db";
import { clearNotifications, deliverNotification } from "../src/notifications";
import {
  NOTIFICATION_INBOX_MEMBER,
  NOTIFICATION_INBOX_SCENARIO,
} from "../src/scenarios/notification-inbox";
import { signInAsNotificationInboxMember } from "../src/storefront";
import {
  storefrontUrl,
  WEB_STOREFRONT_NOTIFICATION_INBOX_BASE_URL,
} from "../src/urls";

const inboxUrl = (pathname: string): string =>
  storefrontUrl(pathname, WEB_STOREFRONT_NOTIFICATION_INBOX_BASE_URL);

/**
 * The host inbox, empty and with a notification in it: header chrome plus
 * `/notifications`. `/announcements` stays the delivery list.
 *
 * The member is the inbox tenant's own: publishing an episode notifies every
 * reader who follows it, so what a dev seed reader's bell counts can change
 * while `admin.publish-flow` runs beside this file.
 */

test.describe("web-storefront notification bell", () => {
  test.beforeAll(() => {
    applyScenarioSql(NOTIFICATION_INBOX_SCENARIO);
  });

  test.beforeEach(() => {
    clearNotifications(NOTIFICATION_INBOX_MEMBER.publicId);
  });

  test("shows the empty bell menu and notification list, leaving the announcements screen intact", async ({
    page,
  }) => {
    await signInAsNotificationInboxMember(page, "/notifications");

    const bell = page.getByRole("button", {
      name: "Notifications, none unread",
    });

    await expect(bell).toBeVisible();
    await bell.click();

    const menu = page.getByRole("dialog");
    // `exact`: the empty state below it also says "notifications".
    await expect(
      menu.getByText("Notifications", { exact: true })
    ).toBeVisible();
    await expect(
      menu.getByText("You have no notifications yet.")
    ).toBeVisible();
    await menu.getByRole("link", { name: "View all" }).click();

    await expect(page).toHaveURL(/\/notifications\/?$/u);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(
      page.getByRole("heading", {
        exact: true,
        level: 1,
        name: "Notifications",
      })
    ).toBeVisible();
    await expect(
      page.getByRole("main").getByText("You have no notifications yet.")
    ).toBeVisible();

    await page.goto(inboxUrl("/announcements"));
    await expect(page).toHaveURL(/\/announcements\/?$/u);
    await expect(
      page.getByRole("heading", {
        exact: true,
        level: 1,
        name: "Announcements",
      })
    ).toBeVisible();
    await expect(page.getByText("You have no notifications yet.")).toHaveCount(
      0
    );
  });

  test("counts a delivered notification as unread until it is marked as read", async ({
    page,
  }) => {
    const title = "A new announcement";
    const description = "“Inbox Notice” was posted by the operator.";

    deliverNotification(NOTIFICATION_INBOX_MEMBER.publicId, {
      category: "announcements",
      payload: { announcement_title: "Inbox Notice" },
      subjectKey: "announcement:018f0f24-0001-7000-8000-000000000001",
      type: "announcement_posted",
    });

    await signInAsNotificationInboxMember(page, "/");

    const unreadBell = page.getByRole("button", {
      name: "Notifications, 1 unread",
    });

    await expect(unreadBell).toBeVisible();
    await unreadBell.click();
    const menu = page.getByRole("dialog");
    const item = menu.getByRole("link").filter({ hasText: title });
    await expect(item).toContainText("Unread");
    await expect(item).toContainText(description);

    await menu.getByRole("link", { name: "View all" }).click();
    await expect(page).toHaveURL(/\/notifications\/?$/u);
    await expect(menu).toHaveCount(0);

    const row = page.getByRole("article").filter({
      has: page.getByRole("heading", { exact: true, level: 3, name: title }),
    });

    await expect(row).toContainText(description);
    await expect(row.getByText("Unread", { exact: true })).toBeVisible();

    await row.getByRole("button", { name: `Mark ${title} as read` }).click();

    const readBell = page.getByRole("button", {
      name: "Notifications, none unread",
    });

    await expect(row.getByText("Read", { exact: true })).toBeVisible();
    await expect(readBell).toBeVisible();

    // Read again from the server, which is what says the mark was saved.
    await page.reload();
    await expect(row.getByText("Read", { exact: true })).toBeVisible();
    await expect(readBell).toBeVisible();
  });

  test("/notifications redirects to login while signed out", async ({
    page,
  }) => {
    await page.goto(inboxUrl("/notifications"));
    await expect(page).toHaveURL(/\/login\?returnTo=/u);
    await expect(
      page.getByRole("heading", { exact: true, level: 1, name: "Sign in" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /^Notifications, /u })
    ).toHaveCount(0);
  });
});
