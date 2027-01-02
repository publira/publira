"use client";

import { BellIcon } from "@publira/icons";
import { buttonVariants } from "@publira/ui-components/button";
import * as Popover from "@publira/ui-components/popover";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { cn } from "@publira/utils";
import Link from "next/link";
import { createContext, useCallback, useContext, useState } from "react";
import type { ReactNode } from "react";

import type { NotificationItem } from "#lib/notification";

import { NotificationLink } from "./notification-link";

const NotificationBellCloseContext = createContext<(() => void) | null>(null);

const useNotificationBellClose = () => {
  const close = useContext(NotificationBellCloseContext);

  if (!close) {
    throw new Error(
      "NotificationBell links must be rendered inside NotificationBell"
    );
  }

  return close;
};

const NotificationBellSkeleton = () => (
  <span
    aria-hidden="true"
    className="inline-flex size-9 items-center justify-center pointer-coarse:size-11"
  >
    <SkeletonLine className="size-5" />
  </span>
);

/**
 * Header notification menu frame. Its trigger, state, and rows are explicit
 * child slots so callers keep copy and loading boundaries at their call sites.
 */
const NotificationBell = ({ children }: { children: ReactNode }) => {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  return (
    <NotificationBellCloseContext.Provider value={close}>
      <Popover.Root onOpenChange={setOpen} open={open}>
        {children}
      </Popover.Root>
    </NotificationBellCloseContext.Provider>
  );
};

const NotificationBellTrigger = ({
  children,
  unreadCount,
}: {
  children: ReactNode;
  unreadCount: number;
}) => {
  const count = Math.max(0, unreadCount);

  return (
    <Popover.Trigger
      className={cn(
        buttonVariants({ size: "icon", variant: "ghost" }),
        "relative data-popup-open:bg-muted"
      )}
    >
      <BellIcon aria-hidden="true" className="size-5" />
      <span className="sr-only">{children}</span>
      {count > 0 ? (
        <span
          aria-hidden="true"
          className="absolute -top-1 -right-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1 text-xs leading-none font-medium text-destructive-foreground"
        >
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Popover.Trigger>
  );
};

const NotificationBellContent = ({ children }: { children: ReactNode }) => (
  <Popover.Content align="end" className="w-80" sideOffset={8}>
    {children}
  </Popover.Content>
);

const NotificationBellHeader = ({
  children,
  unreadCount,
}: {
  children: ReactNode;
  unreadCount: number;
}) => (
  <div className="flex items-center justify-between gap-3 px-2.5 pt-2 pb-1.5">
    <Popover.Title className="text-sm font-semibold">{children}</Popover.Title>
    {unreadCount > 0 ? (
      <span className="text-xs text-muted-foreground">
        {unreadCount > 99 ? "99+" : unreadCount}
      </span>
    ) : null}
  </div>
);

const NotificationBellError = ({ children }: { children: ReactNode }) => (
  <p className="px-2.5 py-4 text-sm text-muted-foreground" role="alert">
    {children}
  </p>
);

const NotificationBellEmpty = ({ children }: { children: ReactNode }) => (
  <div className="px-2.5 py-4 text-sm text-muted-foreground">{children}</div>
);

const NotificationBellEmptyTitle = ({ children }: { children: ReactNode }) => (
  <p className="font-medium text-foreground">{children}</p>
);

const NotificationBellEmptyDescription = ({
  children,
}: {
  children: ReactNode;
}) => <p className="mt-1">{children}</p>;

const NotificationBellList = ({ children }: { children: ReactNode }) => (
  <div className="grid gap-1">{children}</div>
);

const NotificationBellItem = ({
  children,
  notification,
  tenantId,
}: {
  children: ReactNode;
  notification: Pick<NotificationItem, "href" | "id" | "isRead">;
  tenantId: string;
}) => {
  const close = useNotificationBellClose();

  const content = (
    <span className="flex items-start gap-2">
      <span
        aria-hidden="true"
        className={
          notification.isRead
            ? "mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/50"
            : "mt-1.5 size-1.5 shrink-0 rounded-full bg-primary"
        }
      />
      <span className="min-w-0">{children}</span>
    </span>
  );

  return notification.href ? (
    <NotificationLink
      className="block cursor-default rounded-control px-2.5 py-2.5 text-left outline-hidden select-none data-highlighted:bg-muted/70"
      href={notification.href}
      notification={notification}
      onClick={close}
      tenantId={tenantId}
    >
      {content}
    </NotificationLink>
  ) : (
    <div className="px-2.5 py-2.5 text-left">{content}</div>
  );
};

const NotificationBellItemState = ({ children }: { children: ReactNode }) => (
  <span className="sr-only">{children}</span>
);

const NotificationBellItemTitle = ({ children }: { children: ReactNode }) => (
  <span className="block truncate text-sm font-medium">{children}</span>
);

const NotificationBellItemDescription = ({
  children,
}: {
  children: ReactNode;
}) => (
  <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
    {children}
  </span>
);

const NotificationBellMore = ({
  children,
  href,
}: {
  children: ReactNode;
  href: string;
}) => {
  const close = useNotificationBellClose();

  return (
    <>
      <div className="my-1.5 h-px bg-border/70" />
      <Link
        className="flex items-center justify-center rounded-control px-3 py-2 text-sm font-medium text-foreground underline underline-offset-4 outline-hidden hover:bg-muted pointer-coarse:py-3"
        href={href}
        onClick={close}
      >
        {children}
      </Link>
    </>
  );
};

export {
  NotificationBell as Root,
  NotificationBellContent as Content,
  NotificationBellEmpty as Empty,
  NotificationBellEmptyDescription as EmptyDescription,
  NotificationBellEmptyTitle as EmptyTitle,
  NotificationBellError as Error,
  NotificationBellHeader as Header,
  NotificationBellItem as Item,
  NotificationBellItemDescription as ItemDescription,
  NotificationBellItemState as ItemState,
  NotificationBellItemTitle as ItemTitle,
  NotificationBellList as List,
  NotificationBellMore as More,
  NotificationBellSkeleton as Skeleton,
  NotificationBellTrigger as Trigger,
};
