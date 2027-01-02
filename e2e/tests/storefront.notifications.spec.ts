import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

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

const ANNOUNCEMENT_TITLE = "A new announcement";

/** File one unread notification, whose link opens the announcements screen. */
const deliverAnnouncementNotification = (): void => {
  deliverNotification(NOTIFICATION_INBOX_MEMBER.publicId, {
    category: "announcements",
    payload: { announcement_title: "Inbox Notice" },
    subjectKey: "announcement:018f0f24-0001-7000-8000-000000000001",
    type: "announcement_posted",
  });
};

const unreadBell = (page: Page) =>
  page.getByRole("button", { name: "Notifications, 1 unread" });

const readBell = (page: Page) =>
  page.getByRole("button", { name: "Notifications, none unread" });

const openNotificationFromBell = async (page: Page): Promise<void> => {
  await unreadBell(page).click();
  await page
    .getByRole("dialog")
    .getByRole("link")
    .filter({ hasText: ANNOUNCEMENT_TITLE })
    .click();
};

const expectAnnouncementsScreen = async (page: Page): Promise<void> => {
  await expect(page).toHaveURL(/\/announcements\/?$/u);
  await expect(
    page.getByRole("heading", { exact: true, level: 1, name: "Announcements" })
  ).toBeVisible();
};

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
    const title = ANNOUNCEMENT_TITLE;
    const description = "“Inbox Notice” was posted by the operator.";

    deliverAnnouncementNotification();
    await signInAsNotificationInboxMember(page, "/");

    await unreadBell(page).click();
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

    await expect(row.getByText("Read", { exact: true })).toBeVisible();
    await expect(readBell(page)).toBeVisible();

    // Read again from the server, which is what says the mark was saved.
    await page.reload();
    await expect(row.getByText("Read", { exact: true })).toBeVisible();
    await expect(readBell(page)).toBeVisible();
  });

  test("marks a notification as read when it is opened from the bell", async ({
    page,
  }) => {
    deliverAnnouncementNotification();
    await signInAsNotificationInboxMember(page, "/");

    await openNotificationFromBell(page);

    await expectAnnouncementsScreen(page);
    await expect(readBell(page)).toBeVisible();

    await page.reload();
    await expect(readBell(page)).toBeVisible();
  });

  test("marks a notification as read when it is opened from the notification list", async ({
    page,
  }) => {
    deliverAnnouncementNotification();
    await signInAsNotificationInboxMember(page, "/notifications");
    await expect(unreadBell(page)).toBeVisible();

    await page
      .getByRole("main")
      .getByRole("link", { exact: true, name: ANNOUNCEMENT_TITLE })
      .click();

    await expectAnnouncementsScreen(page);
    await expect(readBell(page)).toBeVisible();
  });

  test("opens the destination of a notification before it is marked as read, and when that fails", async ({
    page,
  }) => {
    deliverAnnouncementNotification();
    await signInAsNotificationInboxMember(page, "/");
    await expect(unreadBell(page)).toBeVisible();

    const opened = Promise.withResolvers<null>();

    await page.route("**/*", async (route) => {
      if (!route.request().headers()["next-action"]) {
        await route.fallback();

        return;
      }

      await opened.promise;
      await route.fulfill({ status: 500 });
    });

    const failed = page.waitForResponse(
      (response) => response.request().method() === "POST"
    );

    await openNotificationFromBell(page);
    await expectAnnouncementsScreen(page);

    opened.resolve(null);
    await failed;
    await expectAnnouncementsScreen(page);
    await expect(unreadBell(page)).toBeVisible();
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
