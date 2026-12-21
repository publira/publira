import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { Message } from "./message";
import * as NotificationBell from "./notification-bell";
import { NotificationBellErrorCatch } from "./notification-bell-error-catch";

const NotificationBellErrorFallback = () => (
  <NotificationBell.Root>
    <Suspense fallback={<SkeletonButton size="icon" />}>
      <NotificationBell.Trigger unreadCount={0}>
        <Message message="platform.shell.notifications_none" />
      </NotificationBell.Trigger>
    </Suspense>
    <NotificationBell.Content>
      <NotificationBell.Header unreadCount={0}>
        <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
          <Message message="platform.notifications.title" />
        </Suspense>
      </NotificationBell.Header>
      <NotificationBell.Error>
        <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
          <Message message="platform.notifications.list_error" />
        </Suspense>
      </NotificationBell.Error>
      <Suspense fallback={<Skeleton className="h-4 w-16" />}>
        <NotificationBell.More href="/notifications">
          <Message message="platform.notifications.menu_more" />
        </NotificationBell.More>
      </Suspense>
    </NotificationBell.Content>
  </NotificationBell.Root>
);

/**
 * An unexpected notification read must not remove header chrome. This Server
 * Component owns its generic fallback copy; the client catch boundary only
 * receives rendered slots.
 */
export const NotificationBellErrorBoundary = ({
  children,
}: {
  children: ReactNode;
}) => (
  <NotificationBellErrorCatch fallback={<NotificationBellErrorFallback />}>
    {children}
  </NotificationBellErrorCatch>
);
