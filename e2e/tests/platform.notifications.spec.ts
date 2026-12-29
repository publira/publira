import { expect, test } from "@playwright/test";

import {
  clearPlatformNotifications,
  deliverPlatformNotification,
} from "../src/notifications";
import { signInAsSeedPlatformSuperAdmin } from "../src/platform";
import { SEED_PLATFORM_SUPER_ADMIN } from "../src/scenarios/platform-tenants";

/**
 * The platform inbox, empty and with a notification in it: header chrome plus
 * `/notifications`.
 */
test.describe("web-platform notification bell", () => {
  test.beforeEach(() => {
    clearPlatformNotifications(SEED_PLATFORM_SUPER_ADMIN.publicId);
  });

  // Other platform suites sign in as this operator.
  test.afterAll(() => {
    clearPlatformNotifications(SEED_PLATFORM_SUPER_ADMIN.publicId);
  });

  test("opens the empty notification menu and moves to the notification list", async ({
    page,
  }) => {
    await signInAsSeedPlatformSuperAdmin(page, "/");

    const bell = page.getByRole("button", {
      name: "Notifications, none unread",
    });

    await expect(bell).toBeVisible();

    await bell.click();
    const menu = page.getByRole("dialog");
    await expect(
      menu.getByRole("heading", { exact: true, name: "Notifications" })
    ).toBeVisible();
    await expect(menu.getByText("No notifications yet.")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(bell).toBeFocused();

    await bell.click();
    const more = menu.getByRole("link", { name: "View all" });
    await expect(more).toHaveAttribute("href", "/notifications");
    await Promise.all([page.waitForURL(/\/notifications\/?$/u), more.click()]);
    // Scoped to the page body: the menu titles itself "Notifications" too, and
    // it is still closing its way out of the document as the screen arrives.
    const main = page.getByRole("main");
    await expect(
      main.getByRole("heading", { exact: true, name: "Notifications" })
    ).toBeVisible();
    await expect(main.getByText("No notifications yet.")).toBeVisible();
  });

  test("counts a delivered notification as unread until it is marked as read", async ({
    page,
  }) => {
    const title = "A tenant was deleted";

    const description =
      "The tenant “Inbox Tenant” (inbox.example.com) has been deleted, together with everything the install kept for it.";

    deliverPlatformNotification(SEED_PLATFORM_SUPER_ADMIN.publicId, {
      payload: {
        tenant_domain: "inbox.example.com",
        tenant_name: "Inbox Tenant",
      },
      subjectKey: "tenant:InbxTNNTAAA1",
      type: "tenant_deleted",
    });

    await signInAsSeedPlatformSuperAdmin(page, "/");

    const unreadBell = page.getByRole("button", {
      name: "Notifications, 1 unread",
    });

    await expect(unreadBell).toBeVisible();
    await unreadBell.click();
    const menu = page.getByRole("dialog");
    // The row links nowhere, since a deleted tenant has no page left.
    await expect(menu.getByText(title, { exact: true })).toBeVisible();
    await expect(menu.getByText("Unread", { exact: true })).toBeAttached();
    await expect(menu.getByText(description)).toBeVisible();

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
