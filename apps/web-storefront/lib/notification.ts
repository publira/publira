/**
 * The signed-in member's notification inbox.
 *
 * `locale` reaches every read here as an argument rather than being resolved
 * inside the cached scope, so both the row copy and the failure wording belong
 * to the cache key instead of to whichever request filled the entry.
 */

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
import { dropFailedCacheEntry } from "@publira/utils/cached-read";

import type {
  CountUnreadNotificationsResult,
  ListNotificationsResult,
  NotificationItem,
} from "../app/[tenant_id]/[locale]/(site)/notifications/notification-types";
import {
  apiClient,
  buildSessionHeaders,
  resolveAccessToken,
} from "./api-client";
import { applyCacheTag, tenantNotificationsTag } from "./cache-tags";
import { getMessagesFor } from "./messages";
import {
  notificationDisplay,
  parseNotificationPayload,
} from "./notification-copy";
import { getTenantDisplayTimeZone } from "./tenant";

const defaultPageSize = 20;

/**
 * Tag the cached inbox read carries, so `updateTag` in the Server Action makes
 * a mark-read visible in the same session — both on the list and on the header
 * bell.
 */
export const notificationsCacheTag = tenantNotificationsTag;

const mapErrorMessage = (
  cause: unknown,
  fallback: string,
  locale: Locale
): string => rpcErrorMessage(cause, fallback, { locale });

const isUnexpectedError = (cause: unknown): boolean =>
  rpcErrorDisposition(cause) === "unexpected";

/**
 * Only an expired or missing session sends the reader back through login.
 * `InvalidArgument` is not a session problem here: a cursor token can pass
 * the base64url shape check and still be rejected by `ListNotifications`.
 * Treating that as sign-in would bounce the same `?token=` URL after login.
 */
const isSignInRequiredError = (cause: unknown): boolean =>
  isRpcError(cause, Code.Unauthenticated);

/**
 * A `"use cache"` fill must not throw. Classify inside the cache scope, return
 * the failure as a value, then throw here so an unexpected error still reaches
 * the boundary with the fill already committed.
 */
const throwIfUnexpected = (unexpected: boolean, message: string): void => {
  if (unexpected) {
    throw new Error(message);
  }
};

/**
 * The generated `NotificationItem` fields {@link mapNotification} reads. Naming
 * them against the message type is what makes a proto rename fail here — a
 * restated structural type keeps compiling, and the inbox then renders rows
 * whose copy falls back to the unknown-type wording with nothing pointing at
 * the cause.
 */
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

type CachedListNotificationsResult = ListNotificationsResult & {
  unexpected: boolean;
};

type CachedUnreadCountResult = CountUnreadNotificationsResult & {
  unexpected: boolean;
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
  sessionId: string
): Promise<CachedListNotificationsResult> => {
  "use cache: private";
  applyCacheTag(notificationsCacheTag(tenantId));

  const { locale } = input;
  const t = await getMessagesFor(locale);

  if (!sessionId) {
    return {
      ...emptyListPage,
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      requiresSignIn: true,
      unexpected: false,
    };
  }

  try {
    const response = await apiClient.notification.listNotifications(
      {
        limit: input.limit ?? defaultPageSize,
        tenant: { tenantId },
        token: input.token ?? "",
      },
      buildSessionHeaders(sessionId)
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
      unexpected: false,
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
      unexpected: isUnexpectedError(error),
    };
  }
};

const readUnreadNotificationCount = async (
  tenantId: string,
  locale: Locale,
  sessionId: string
): Promise<CachedUnreadCountResult> => {
  "use cache: private";
  applyCacheTag(notificationsCacheTag(tenantId));

  const t = await getMessagesFor(locale);

  if (!sessionId) {
    return {
      message: t("errors.rpc.unauthenticated"),
      ok: false,
      unexpected: false,
      unreadCount: 0,
    };
  }

  try {
    const response = await apiClient.notification.countUnreadNotifications(
      { tenant: { tenantId } },
      buildSessionHeaders(sessionId)
    );

    return {
      ok: true,
      unexpected: false,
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
      unexpected: isUnexpectedError(error),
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
  const [{ unexpected, ...result }, t] = await Promise.all([
    resolveAccessToken().then((accessToken) =>
      readNotificationList(tenantId, input, accessToken)
    ),
    getMessagesFor(input.locale),
  ]);

  throwIfUnexpected(
    unexpected,
    result.ok ? t("storefront.notifications.list_failed") : result.message
  );

  return result;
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
  const [{ unexpected, ...result }, t] = await Promise.all([
    resolveAccessToken().then((accessToken) =>
      readUnreadNotificationCount(tenantId, locale, accessToken)
    ),
    getMessagesFor(locale),
  ]);

  throwIfUnexpected(
    unexpected,
    result.ok ? t("storefront.notifications.count_failed") : result.message
  );

  return result;
};

export const markNotificationAsRead = async (input: {
  locale: Locale;
  notificationId: string;
  tenantId: string;
}): Promise<{ message: string; ok: false } | { ok: true }> => {
  const [t, sessionId] = await Promise.all([
    getMessagesFor(input.locale),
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
      {
        notificationId: input.notificationId,
        tenant: { tenantId: input.tenantId },
      },
      buildSessionHeaders(sessionId)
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
      { tenant: { tenantId } },
      buildSessionHeaders(sessionId)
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
