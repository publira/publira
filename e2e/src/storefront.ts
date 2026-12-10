import type { Page } from "@playwright/test";

import { recordIssuedSessionCookies } from "./known-secrets";
import { ANNOUNCEMENT_BANNER_MEMBER } from "./scenarios/announcement-banner";
import { ANNOUNCEMENT_DELIVERY_MEMBER } from "./scenarios/announcement-delivery";
import { SEED_MEMBER } from "./scenarios/member-announcements";
import { NOTIFICATION_INBOX_MEMBER } from "./scenarios/notification-inbox";
import { fillLoginForm, openAccountMenu } from "./session";
import {
  storefrontPath,
  WEB_STOREFRONT_ANNOUNCEMENT_BANNER_BASE_URL,
  WEB_STOREFRONT_ANNOUNCEMENT_DELIVERY_BASE_URL,
  WEB_STOREFRONT_BASE_URL,
  WEB_STOREFRONT_NOTIFICATION_INBOX_BASE_URL,
} from "./urls";

const storefrontUrl = (
  pathname: string,
  baseUrl = WEB_STOREFRONT_BASE_URL
): string => `${baseUrl}${storefrontPath(pathname)}`;

export const signInAsMember = async (
  page: Page,
  credentials: { email: string; password: string } = SEED_MEMBER,
  returnTo = "/my",
  baseUrl = WEB_STOREFRONT_BASE_URL
): Promise<void> => {
  const next = encodeURIComponent(returnTo);
  await page.goto(storefrontUrl(`/login?returnTo=${next}`, baseUrl));
  await fillLoginForm(page, credentials);
  await page.waitForURL((url) => !url.pathname.endsWith("/login"));
  await recordIssuedSessionCookies(await page.context().cookies());
};

export const signInAsSeedMember = async (
  page: Page,
  returnTo = "/my"
): Promise<void> => {
  await signInAsMember(page, SEED_MEMBER, returnTo);
};

/** Sign in as the inbox tenant's member, on that tenant's own public site. */
export const signInAsNotificationInboxMember = async (
  page: Page,
  returnTo = "/my"
): Promise<void> => {
  await signInAsMember(
    page,
    NOTIFICATION_INBOX_MEMBER,
    returnTo,
    WEB_STOREFRONT_NOTIFICATION_INBOX_BASE_URL
  );
};

/** Sign in as the banner tenant's reader, on that tenant's own public site. */
export const signInAsAnnouncementBannerMember = async (
  page: Page,
  returnTo = "/my"
): Promise<void> => {
  await signInAsMember(
    page,
    ANNOUNCEMENT_BANNER_MEMBER,
    returnTo,
    WEB_STOREFRONT_ANNOUNCEMENT_BANNER_BASE_URL
  );
};

/** Sign in as the delivery tenant's reader, on that tenant's own public site. */
export const signInAsAnnouncementDeliveryMember = async (
  page: Page,
  returnTo = "/my"
): Promise<void> => {
  await signInAsMember(
    page,
    ANNOUNCEMENT_DELIVERY_MEMBER,
    returnTo,
    WEB_STOREFRONT_ANNOUNCEMENT_DELIVERY_BASE_URL
  );
};

/** Open the public site's header account menu and leave it open. */
export const openStorefrontUserMenu = async (page: Page): Promise<void> => {
  await openAccountMenu(page);
};

export const signOutStorefront = async (page: Page): Promise<void> => {
  await openStorefrontUserMenu(page);
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL((url) => url.pathname.endsWith("/login"));
};
