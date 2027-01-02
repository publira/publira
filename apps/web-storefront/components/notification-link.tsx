"use client";

import type { ComponentProps } from "react";

import type { NotificationItem } from "#lib/notification";
import { markOpenedNotificationAsReadAction } from "#lib/notification-actions";

import { useLocale } from "./locale-context";
import { LocaleLink } from "./locale-link";

type NotificationLinkProps = Omit<
  ComponentProps<typeof LocaleLink>,
  "onAuxClick"
> & {
  notification: Pick<NotificationItem, "id" | "isRead">;
  tenantId: string;
};

/**
 * A link to what a notification is about, which marks the notification read
 * when it is followed, in this tab or in a new one.
 *
 * The router lets a navigation overtake an Action dispatched before it, and
 * refreshes the destination once that Action has cleared a cache tag, which is
 * what brings the bell's count down. An Action dispatched after the navigation,
 * or in a transition, holds the destination back until it answers instead. So
 * it is called here with its arguments: one a Server Component bound them to
 * is dispatched only after the click handler has returned.
 */
export const NotificationLink = ({
  notification,
  onClick,
  tenantId,
  ...props
}: NotificationLinkProps) => {
  const locale = useLocale();

  const markOpened = async () => {
    if (notification.isRead) {
      return;
    }

    try {
      await markOpenedNotificationAsReadAction(
        tenantId,
        locale,
        notification.id
      );
    } catch {
      // The notification stays unread, and its destination opens all the same.
    }
  };

  return (
    <LocaleLink
      {...props}
      onAuxClick={(event) => {
        // A middle click opens a new tab without a `click` event.
        if (event.button === 1) {
          void markOpened();
        }
      }}
      onClick={(event) => {
        onClick?.(event);
        void markOpened();
      }}
    />
  );
};
