import type { AdminNotification } from "@publira/api-client/admin/types";
import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import type {
  CountUnreadNotificationsResult,
  ListNotificationsResult,
  NotificationItem,
} from "../app/[tenant_id]/[locale]/(protected)/notifications/notification-types";
import { apiClient, withSessionHeaders } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import type { CursorPageOptions } from "./cursor-page";
import {
  cursorPageRequest,
  cursorPageTokens,
  emptyCursorPageTokens,
} from "./cursor-page";
import { getMessagesFor } from "./messages";
import {
  notificationDisplay,
  parseNotificationPayload,
} from "./notification-copy";
import { getAccessToken } from "./session";

/**
 * The tag the notification list and the unread count carry. The server adds a
 * notification without this console, so both reads also declare
 * `OUTSIDE_CHANGE_CACHE_LIFE`.
 */
export const notificationsCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "notifications");

const mapErrorMessage = (
  cause: unknown,
  fallback: string,
  locale: Locale
): string => rpcErrorMessage(cause, fallback, { locale });

/** The generated `AdminNotification` fields {@link mapNotification} reads. */
type RawNotification = Pick<
  AdminNotification,
  "createdAt" | "id" | "isRead" | "notificationType" | "payload"
>;

const mapNotification = async (
  item: RawNotification,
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

const readNotificationList = async (
  tenantId: string,
  options: CursorPageOptions,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<ListNotificationsResult>> => {
  "use cache: private";
  cacheTag(notificationsCacheTag(tenantId));
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: t("errors.rpc.unauthenticated"),
      notifications: [],
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.notification.listNotifications(
      {
        ...cursorPageRequest(options),
        tenant: { tenantId },
      },
      withSessionHeaders(sessionId)
    );

    const notifications = await Promise.all(
      (response.notifications ?? []).map((item) =>
        mapNotification(item, locale)
      )
    );

    return {
      ...cursorPageTokens(response),
      notifications,
      ok: true,
    };
  } catch (error) {
    dropFailedCacheEntry();

    return {
      ...emptyCursorPageTokens,
      message: mapErrorMessage(
        error,
        t("admin.notifications.list_failed"),
        locale
      ),
      notifications: [],
      ok: false,
      requiresSignIn: isUnauthenticatedRpcError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

const readUnreadNotificationCount = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedRead<CountUnreadNotificationsResult>> => {
  "use cache: private";
  cacheTag(notificationsCacheTag(tenantId));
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
      { tenant: { tenantId } },
      withSessionHeaders(sessionId)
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
        t("admin.notifications.count_failed"),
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
 * One page of the signed-in admin's inbox, newest first.
 *
 * The rows keep the server's keyset order (`created_at`, `id` descending).
 * Sorting them here would only sort the rows that happen to share a page.
 */
export const listNotifications = async (
  tenantId: string,
  locale: Locale,
  options: CursorPageOptions = {}
): Promise<ListNotificationsResult> =>
  settleCachedRead(
    await readNotificationList(
      tenantId,
      options,
      locale,
      await getAccessToken()
    )
  );

/**
 * Unread count for the header bell. A classified failure is an empty bell, not
 * a header crash — the count is chrome, and the list page is the source of
 * truth when the operator opens it.
 */
export const countUnreadNotifications = async (
  tenantId: string,
  locale: Locale
): Promise<CountUnreadNotificationsResult> =>
  settleCachedRead(
    await readUnreadNotificationCount(tenantId, locale, await getAccessToken())
  );

export const markNotificationAsRead = async (
  input: {
    notificationId: string;
    tenantId: string;
  },
  locale: Locale
): Promise<{ message: string; ok: false } | { ok: true }> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    await apiClient.notification.markNotificationAsRead(
      {
        notificationId: input.notificationId,
        tenant: { tenantId: input.tenantId },
      },
      withSessionHeaders(sessionId)
    );

    return { ok: true };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return {
      message: mapErrorMessage(
        error,
        t("admin.notifications.mark_read_failed"),
        locale
      ),
      ok: false,
    };
  }
};

export const markAllNotificationsAsRead = async (
  tenantId: string,
  locale: Locale
): Promise<
  { message: string; ok: false } | { markedCount: number; ok: true }
> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.notification.markAllNotificationsAsRead(
      { tenant: { tenantId } },
      withSessionHeaders(sessionId)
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
        t("admin.notifications.mark_all_read_failed"),
        locale
      ),
      ok: false,
    };
  }
};
