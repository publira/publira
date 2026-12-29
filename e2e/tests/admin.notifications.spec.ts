import { expect, test } from "@playwright/test";

import { signInAsNotificationInboxAdmin } from "../src/admin";
import { applyScenarioSql } from "../src/db";
import { clearNotifications, deliverNotification } from "../src/notifications";
import {
  NOTIFICATION_INBOX_ADMIN,
  NOTIFICATION_INBOX_SCENARIO,
} from "../src/scenarios/notification-inbox";
import { adminUrl, WEB_ADMIN_NOTIFICATION_INBOX_BASE_URL } from "../src/urls";

const inboxUrl = (pathname: string): string =>
  adminUrl(pathname, WEB_ADMIN_NOTIFICATION_INBOX_BASE_URL);

/**
 * The admin inbox, empty and with a notification in it. It is a different
 * screen from announcement delivery.
 *
 * The admin is the inbox tenant's own: publishing an episode notifies
 * every admin of that episode's tenant, so what the dev seed admin's bell
 * counts changes the moment `admin.publish-flow` runs beside this file.
 */
test.describe("web-admin notification bell", () => {
  test.beforeAll(() => {
    applyScenarioSql(NOTIFICATION_INBOX_SCENARIO);
  });

  test.beforeEach(() => {
    clearNotifications(NOTIFICATION_INBOX_ADMIN.publicId);
  });

  test("shows the empty bell menu and notification list, leaving the announcements screen intact", async ({
    page,
  }) => {
    await signInAsNotificationInboxAdmin(page, "/");

    const bell = page.getByRole("button", {
      name: "Notifications, none unread",
    });

    await expect(bell).toBeVisible();
    await expect(bell).toHaveAttribute("aria-expanded", "false");

    await bell.click();
    const menu = page.getByRole("dialog", { name: "Notifications" });
    await expect(menu).toBeVisible();
    await expect(bell).toHaveAttribute("aria-expanded", "true");
    await expect(page).toHaveURL(/\/$/u);
    await expect(
      menu.getByText("You have no notifications yet.")
    ).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(bell).toBeFocused();

    await bell.click();
    const more = menu.getByRole("link", { name: "View all" });
    await expect(more).toHaveAttribute("href", "/notifications");

    // The trigger sits in the sticky header, so the menu has to hold still in
    // the frame the page scrolls in: a click's press and release are otherwise
    // split across two elements. This tenant's dashboard fits the screen, so
    // the document is stretched to give it somewhere to scroll.
    const { drift, scrolled } = await more.evaluate((link) => {
      document.body.style.minHeight = "200vh";
      const before = link.getBoundingClientRect().y;
      window.scrollBy(0, 200);

      const result = {
        drift: link.getBoundingClientRect().y - before,
        scrolled: window.scrollY,
      };

      window.scrollTo(0, 0);
      document.body.style.minHeight = "";

      return result;
    });

    expect(scrolled).toBeGreaterThan(0);
    expect(drift).toBe(0);
    await Promise.all([page.waitForURL(/\/notifications\/?$/u), more.click()]);
    await expect(page).toHaveURL(/\/notifications\/?$/u);
    // The menu transitions out, so it is still in the document for a frame
    // after the navigation — with a heading and an empty line of its own that
    // would each match twice.
    await expect(menu).toBeHidden();
    await expect(
      page.getByRole("heading", { exact: true, name: "Notifications" })
    ).toBeVisible();
    await expect(
      page.getByText("You have no notifications yet.")
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Create an announcement" })
    ).toHaveCount(0);

    await page.goto(inboxUrl("/announcements"));
    await expect(page).toHaveURL(/\/announcements\/?$/u);
    await expect(
      page.getByRole("heading", { exact: true, name: "Announcements" })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Create an announcement" })
    ).toBeVisible();
    await expect(page.getByText("You have no notifications yet.")).toHaveCount(
      0
    );
  });

  test("counts a delivered notification as unread until it is marked as read", async ({
    page,
  }) => {
    const title = "Comments are waiting for approval";

    const description =
      "New comments on “Inbox Episode” (Inbox Series) are waiting for approval.";

    deliverNotification(NOTIFICATION_INBOX_ADMIN.publicId, {
      category: "staff",
      payload: {
        episode_id: "NtfyEPSDAAA1",
        episode_title: "Inbox Episode",
        series_id: "NtfySERSAAA1",
        series_title: "Inbox Series",
      },
      subjectKey: "episode:NtfyEPSDAAA1",
      type: "comment_awaiting_approval",
    });

    await signInAsNotificationInboxAdmin(page, "/");

    const unreadBell = page.getByRole("button", {
      name: "Notifications, 1 unread",
    });

    await expect(unreadBell).toBeVisible();
    await unreadBell.click();
    const menu = page.getByRole("dialog", { name: "Notifications" });
    const item = menu.getByRole("link").filter({ hasText: title });
    await expect(item).toContainText("Unread");
    await expect(item).toContainText(description);

    await menu.getByRole("link", { name: "View all" }).click();
    await expect(page).toHaveURL(/\/notifications\/?$/u);
    await expect(menu).toBeHidden();

    const row = page.getByRole("row").filter({ hasText: title });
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
});
