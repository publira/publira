import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  Code,
  isRpcError,
  isUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
} from "@publira/api-client/errors";
import type { NotificationItem as NotificationItemMessage } from "@publira/api-client/public/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { apiClient, buildSessionHeaders } from "./api-client";
import { applyOutsideChangeCacheLife } from "./cached-read";
import { getMessagesFor } from "./messages";
import {
  notificationDisplay,
  parseNotificationPayload,
} from "./notification-copy";
import { resolveAccessToken } from "./session";
import { getTenantDisplayTimeZone } from "./tenant";

const defaultPageSize = 20;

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
      requiresSignIn: boolean;
    };

export type CountUnreadNotificationsResult =
  | { ok: true; unreadCount: number }
  | { message: string; ok: false; unreadCount: number };

/**
 * Tag the cached inbox read carries, so `updateTag` in the Server Action makes
 * a mark-read visible in the same session — both on the list and on the header
 * bell. The server adds a notification without this storefront, so both reads
 * also declare `OUTSIDE_CHANGE_CACHE_LIFE`.
 */
export const notificationsCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:notifications`;

const mapErrorMessage = (
  cause: unknown,
  fallback: string,
  locale: Locale
): string => rpcErrorMessage(cause, fallback, { locale });

/**
 * Only an expired or missing session sends the reader back through login.
 * `InvalidArgument` is not a session problem here: a cursor token can pass
 * the base64url shape check and still be rejected by `ListNotifications`.
 * Treating that as sign-in would bounce the same `?token=` URL after login.
 */
const isSignInRequiredError = (cause: unknown): boolean =>
  isRpcError(cause, Code.Unauthenticated);

type RawNotification = Pick<
  NotificationItemMessage,
  "createdAt" | "id" | "isRead" | "notificationType" | "payload"
>;

const mapNotification = async (
  item: RawNotification,
  locale: Locale,
  timeZone: string
): Promise<NotificationItem> => {
  const display = await notificationDisplay(
    item.notificationType,
    parseNotificationPayload(item.payload),
    locale,
    timeZone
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
  limit?: number;
  /** UI locale the row copy and the failure wording belong to. */
  locale: Locale;
  token?: string;
}

const emptyListPage: Pick<
  ListNotificationsResult,
  "nextToken" | "notifications" | "previousToken"
> = {
  nextToken: "",
  notifications: [],
  previousToken: "",
};

const readNotificationList = async (
  tenantId: string,
  input: ListNotificationsInput,
  accessToken: string
): Promise<CachedRead<ListNotificationsResult>> => {
  "use cache: private";
  cacheTag(notificationsCacheTag(tenantId));
  applyOutsideChangeCacheLife();

  const { locale } = input;
  const t = await getMessagesFor(locale);

  if (!accessToken) {
    return {
      ...emptyListPage,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
    };
  }

  try {
    const response = await apiClient.notification.listNotifications(
      {
        limit: input.limit ?? defaultPageSize,
        tenant: { tenantId },
        token: input.token ?? "",
      },
      buildSessionHeaders(accessToken)
    );

    const timeZone = await getTenantDisplayTimeZone(tenantId);

    const notifications = await Promise.all(
      (response.notifications ?? []).map((item) =>
        mapNotification(item, locale, timeZone)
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
      ...emptyListPage,
      message: mapErrorMessage(
        error,
        t("storefront.notifications.list_failed"),
        locale
      ),
      ok: false,
      requiresSignIn: isSignInRequiredError(error),
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

const readUnreadNotificationCount = async (
  tenantId: string,
  locale: Locale,
  accessToken: string
): Promise<CachedRead<CountUnreadNotificationsResult>> => {
  "use cache: private";
  cacheTag(notificationsCacheTag(tenantId));
  applyOutsideChangeCacheLife();

  const t = await getMessagesFor(locale);

  if (!accessToken) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      unreadCount: 0,
    };
  }

  try {
    const response = await apiClient.notification.countUnreadNotifications(
      { tenant: { tenantId } },
      buildSessionHeaders(accessToken)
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
        t("storefront.notifications.count_failed"),
        locale
      ),
      ok: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
      unreadCount: 0,
    };
  }
};

/**
 * One page of the signed-in member's inbox, newest first.
 *
 * The rows keep the server's keyset order (`created_at`, `id` descending).
 * Sorting them here would only sort the rows that happen to share a page.
 */
export const listNotifications = async (
  tenantId: string,
  input: ListNotificationsInput
): Promise<ListNotificationsResult> => {
  const accessToken = await resolveAccessToken();

  return settleCachedRead(
    await readNotificationList(tenantId, input, accessToken)
  );
};

/**
 * Unread count for the header bell. A classified failure is an empty bell, not
 * a header crash — the count is chrome, and the list page is the source of
 * truth when the member opens it.
 */
export const countUnreadNotifications = async (
  tenantId: string,
  locale: Locale
): Promise<CountUnreadNotificationsResult> => {
  const accessToken = await resolveAccessToken();

  return settleCachedRead(
    await readUnreadNotificationCount(tenantId, locale, accessToken)
  );
};

export const markNotificationAsRead = async (input: {
  locale: Locale;
  notificationId: string;
  tenantId: string;
}): Promise<{ message: string; ok: false } | { ok: true }> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(input.locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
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
      buildSessionHeaders(accessToken)
    );

    return { ok: true };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: mapErrorMessage(
        error,
        t("storefront.notifications.mark_read_failed"),
        input.locale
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
  const [t, accessToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    };
  }

  try {
    const response = await apiClient.notification.markAllNotificationsAsRead(
      { tenant: { tenantId } },
      buildSessionHeaders(accessToken)
    );

    return {
      markedCount: response.markedCount ?? 0,
      ok: true,
    };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      throw error;
    }

    rethrowUnclassifiedRpcError(error);

    return {
      message: mapErrorMessage(
        error,
        t("storefront.notifications.mark_all_read_failed"),
        locale
      ),
      ok: false,
    };
  }
};
