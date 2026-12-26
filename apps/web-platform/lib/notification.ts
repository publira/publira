import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { PlatformNotification } from "@publira/api-client/platform/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient, buildSessionHeaders } from "./api-client";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import { getMessagesFor } from "./messages";
import {
  notificationDisplay,
  parseNotificationPayload,
} from "./notification-copy";
import { resolveAccessToken } from "./session";

export interface NotificationItem {
  createdAt: string;
  description: string;
  href?: string;
  id: string;
  isRead: boolean;
  notificationType: string;
  title: string;
}

export type ListNotificationsResult =
  | {
      nextToken: string;
      notifications: NotificationItem[];
      ok: true;
      previousToken: string;
    }
  | {
      message: string;
      nextToken: string;
      notifications: NotificationItem[];
      ok: false;
      previousToken: string;
      /** The API rejected the session — the page raises the login redirect. */
      requiresSignIn: boolean;
    };

export type CountUnreadNotificationsResult =
  | { ok: true; unreadCount: number }
  | {
      message: string;
      ok: false;
      /** The API rejected the session — the header bell stays quiet about it. */
      requiresSignIn: boolean;
      unreadCount: number;
    };

/**
 * Tag the cached inbox read carries, so `updateTag` in the Server Action makes
 * a mark-read visible in the same session — both on the list and on the header
 * bell. The server adds a notification without this console, so both reads
 * also declare `OUTSIDE_CHANGE_CACHE_LIFE`.
 */
export const notificationsCacheTag = "platform:notifications";

const mapErrorMessage = (
  cause: unknown,
  fallback: string,
  locale: Locale
): string => rpcErrorMessage(cause, fallback, { locale });

/**
 * The generated `PlatformNotification` fields {@link mapNotification} reads.
 */
type RawPlatformNotification = Pick<
  PlatformNotification,
  "createdAt" | "id" | "isRead" | "notificationType" | "payload"
>;

const mapNotification = async (
  item: RawPlatformNotification,
  locale: Locale
): Promise<NotificationItem> => {
  const display = await notificationDisplay(
    item.notificationType,
    parseNotificationPayload(item.payload),
    locale
  );

  return {
    createdAt: item.createdAt,
    description: display.description,
    href: display.href,
    id: item.id,
    isRead: item.isRead,
    notificationType: item.notificationType,
    title: display.title,
  };
};

export interface ListNotificationsInput {
  limit: number;
  token?: string;
}

const readNotificationList = async (
  input: ListNotificationsInput,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<ListNotificationsResult>> => {
  "use cache: private";
  cacheTag(notificationsCacheTag);
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      message: t("errors.rpc.unauthenticated"),
      nextToken: "",
      notifications: [],
      ok: false,
      previousToken: "",
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.notification.listNotifications(
      {
        limit: input.limit,
        token: input.token ?? "",
      },
      buildSessionHeaders(sessionId)
    );

    const notifications = await Promise.all(
      (response.notifications ?? []).map((item) =>
        mapNotification(item, locale)
      )
    );

    return {
      notifications,
      nextToken: response.nextToken ?? "",
      ok: true,
      previousToken: response.previousToken ?? "",
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: mapErrorMessage(
        error,
        t("platform.notifications.list_failed"),
        locale
      ),
      nextToken: "",
      notifications: [],
      ok: false,
      previousToken: "",
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

const readUnreadNotificationCount = async (
  locale: Locale,
  sessionId: string
): Promise<CachedRead<CountUnreadNotificationsResult>> => {
  "use cache: private";
  cacheTag(notificationsCacheTag);
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
      unreadCount: 0,
    };
  }

  try {
    const response = await apiClient.notification.countUnreadNotifications(
      {},
      buildSessionHeaders(sessionId)
    );

    return {
      ok: true,
      unreadCount: response.unreadCount ?? 0,
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      message: mapErrorMessage(
        error,
        t("platform.notifications.count_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
      unreadCount: 0,
    };
  }
};

/**
 * One page of the signed-in operator's inbox, newest first.
 *
 * The rows keep the server's keyset order (`created_at`, `id` descending).
 * Sorting them here would only sort the rows that happen to share a page.
 */
export const listNotifications = async (
  locale: Locale,
  input: ListNotificationsInput
): Promise<ListNotificationsResult> =>
  settleCachedRead(
    await readNotificationList(input, locale, await resolveAccessToken())
  );

/**
 * Unread count for the header bell. A classified failure is an empty bell, not
 * a header crash — the count is chrome, and the list page is the source of
 * truth when the operator opens it.
 */
export const countUnreadNotifications = async (
  locale: Locale
): Promise<CountUnreadNotificationsResult> =>
  settleCachedRead(
    await readUnreadNotificationCount(locale, await resolveAccessToken())
  );

export const markNotificationAsRead = async (
  input: {
    notificationId: string;
  },
  locale: Locale
): Promise<{ message: string; ok: false } | { ok: true }> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    await apiClient.notification.markNotificationAsRead(
      { notificationId: input.notificationId },
      buildSessionHeaders(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: mapErrorMessage(
        error,
        t("platform.notifications.mark_read_failed"),
        locale
      ),
      ok: false,
    };
  }
};

export const markAllNotificationsAsRead = async (
  locale: Locale
): Promise<
  { message: string; ok: false } | { markedCount: number; ok: true }
> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.notification.markAllNotificationsAsRead(
      {},
      buildSessionHeaders(sessionId)
    );

    return {
      markedCount: response.markedCount ?? 0,
      ok: true,
    };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: mapErrorMessage(
        error,
        t("platform.notifications.mark_all_read_failed"),
        locale
      ),
      ok: false,
    };
  }
};
