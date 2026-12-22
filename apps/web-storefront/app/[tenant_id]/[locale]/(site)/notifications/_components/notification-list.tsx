import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDateTime } from "@publira/utils";
import { Suspense } from "react";

import * as ListPagination from "#components/list-pagination";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";

import { notificationsListHref } from "../_lib/search-params";
import type { NotificationItem } from "../notification-types";
import {
  MarkAllNotificationsAsReadButton,
  MarkNotificationAsReadButton,
} from "./notification-read-actions";

interface NotificationListProps {
  listErrorMessage?: string;
  nextToken: string;
  notifications: NotificationItem[];
  previousToken: string;
  tenantId: string;
  timeZone: string;
  token: string;
  unreadCount: number;
}

const NotificationTitle = ({ item }: { item: NotificationItem }) => {
  const title = item.href ? (
    <LocaleLink className="hover:underline" href={item.href}>
      {item.title}
    </LocaleLink>
  ) : (
    item.title
  );

  return <h3 className="font-medium">{title}</h3>;
};

/**
 * The whole list resolves the accessor once, and the pieces that repeat — the
 * pager above all — are JSX values in this scope rather than components taking
 * a `messages` prop. The page renders this inside the section's own boundary,
 * so nothing here reaches the static shell.
 */
export const NotificationList = async ({
  listErrorMessage,
  nextToken,
  notifications,
  previousToken,
  tenantId,
  timeZone,
  token,
  unreadCount,
}: NotificationListProps) => {
  const locale = await getLocale();
  const t = await getMessagesFor(locale);

  const hasUnread =
    unreadCount > 0 || notifications.some((item) => !item.isRead);

  const pagination = (
    <ListPagination.Root
      aria-label={t("storefront.notifications.pagination_aria")}
    >
      <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
        <ListPagination.Step
          href={previousToken ? notificationsListHref(previousToken) : ""}
        >
          <Message message="storefront.common.previous_page" />
        </ListPagination.Step>
      </Suspense>
      <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
        <ListPagination.Step
          href={nextToken ? notificationsListHref(nextToken) : ""}
        >
          <Message message="storefront.common.next_page" />
        </ListPagination.Step>
      </Suspense>
    </ListPagination.Root>
  );

  // The rows this page pointed at are gone. The server hands back a token for
  // the neighbouring page when it can, and empty tokens when it cannot — then
  // the only way out is the first page (`proto/README.md`).
  const emptyState = token ? (
    <div className="grid gap-6">
      <EmptyState.Root>
        <EmptyState.Heading>
          <EmptyState.Title>
            {t("storefront.notifications.page_empty")}
          </EmptyState.Title>
        </EmptyState.Heading>
        {previousToken || nextToken ? null : (
          <EmptyState.Actions>
            <LocaleLink
              className="text-sm text-primary underline-offset-4 hover:underline"
              href={notificationsListHref("")}
            >
              {t("storefront.notifications.first_page")}
            </LocaleLink>
          </EmptyState.Actions>
        )}
      </EmptyState.Root>
      {previousToken || nextToken ? pagination : null}
    </div>
  ) : (
    <EmptyState.Root>
      <EmptyState.Heading>
        <EmptyState.Title>
          {t("storefront.notifications.empty_title")}
        </EmptyState.Title>
        <EmptyState.Description>
          {t("storefront.notifications.empty_description")}
        </EmptyState.Description>
      </EmptyState.Heading>
    </EmptyState.Root>
  );

  return (
    <section className="border border-border bg-card p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          {t("storefront.notifications.list_heading")}
        </h2>
        {hasUnread && !listErrorMessage ? (
          <MarkAllNotificationsAsReadButton tenantId={tenantId} />
        ) : null}
      </div>

      {listErrorMessage ? (
        <SectionError.Root>
          <SectionError.Heading>
            <SectionError.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="storefront.notifications.list_error" />
              </Suspense>
            </SectionError.Title>
            <SectionError.Description>
              {listErrorMessage}
            </SectionError.Description>
          </SectionError.Heading>
        </SectionError.Root>
      ) : null}

      {!listErrorMessage && notifications.length === 0 ? emptyState : null}

      {notifications.length > 0 ? (
        <div className="grid gap-6">
          <div className="grid gap-3">
            {notifications.map((item) => (
              <article
                className="border border-border/70 bg-background p-4"
                key={item.id}
              >
                <div className="mb-2 flex items-center justify-between gap-3">
                  <NotificationTitle item={item} />
                  <div className="flex items-center gap-2">
                    <span
                      className={
                        item.isRead
                          ? "rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground"
                          : "rounded-full bg-info px-2 py-1 text-xs font-medium text-info-foreground"
                      }
                    >
                      {item.isRead
                        ? t("storefront.common.read")
                        : t("storefront.common.unread")}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(item.createdAt, {
                        fallback: "-",
                        locale,
                        timeZone,
                      })}
                    </span>
                  </div>
                </div>
                <p className="text-sm text-muted-foreground">
                  {item.description}
                </p>
                {item.isRead ? null : (
                  <div className="mt-3">
                    <MarkNotificationAsReadButton
                      aria-label={t("storefront.notifications.mark_read_aria", {
                        title: item.title,
                      })}
                      notificationId={item.id}
                      tenantId={tenantId}
                    />
                  </div>
                )}
              </article>
            ))}
          </div>
          {listErrorMessage ? null : pagination}
        </div>
      ) : null}
    </section>
  );
};
