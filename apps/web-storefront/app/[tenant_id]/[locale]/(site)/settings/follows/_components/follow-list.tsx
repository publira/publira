import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDateTime } from "@publira/utils";
import { Suspense } from "react";

import * as ListPagination from "#components/list-pagination";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import type { FollowListItem } from "#lib/follow-list";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";

import { followsListHref } from "../_lib/search-params";
import { UnfollowButton } from "./unfollow-button";

interface FollowListProps {
  items: FollowListItem[];
  listErrorMessage?: string;
  nextToken: string;
  previousToken: string;
  tenantId: string;
  timeZone: string;
  token: string;
}

const FollowTitle = ({ item }: { item: FollowListItem }) => {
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
export const FollowList = async ({
  items,
  listErrorMessage,
  nextToken,
  previousToken,
  tenantId,
  timeZone,
  token,
}: FollowListProps) => {
  const locale = await getLocale();
  const t = await getMessagesFor(locale);
  const returnTo = followsListHref(token);

  const pagination = (
    <ListPagination.Root
      aria-label={t("storefront.settings.follows_pagination_aria")}
    >
      <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
        <ListPagination.Step
          href={previousToken ? followsListHref(previousToken) : ""}
        >
          <Message message="storefront.common.previous_page" />
        </ListPagination.Step>
      </Suspense>
      <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
        <ListPagination.Step href={nextToken ? followsListHref(nextToken) : ""}>
          <Message message="storefront.common.next_page" />
        </ListPagination.Step>
      </Suspense>
    </ListPagination.Root>
  );

  const emptyState = token ? (
    <div className="grid gap-6">
      <EmptyState.Root>
        <EmptyState.Heading>
          <EmptyState.Title>
            {t("storefront.settings.follows_page_empty")}
          </EmptyState.Title>
        </EmptyState.Heading>
        {previousToken || nextToken ? null : (
          <EmptyState.Actions>
            <LocaleLink
              className="text-sm text-primary underline-offset-4 hover:underline"
              href={followsListHref("")}
            >
              {t("storefront.settings.follows_first_page")}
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
          {t("storefront.settings.follows_empty_title")}
        </EmptyState.Title>
        <EmptyState.Description>
          {t("storefront.settings.follows_empty_description")}
        </EmptyState.Description>
      </EmptyState.Heading>
      <EmptyState.Actions>
        <LocaleLink
          className="text-sm text-primary underline-offset-4 hover:underline"
          href="/series"
        >
          {t("storefront.common.find_series")}
        </LocaleLink>
      </EmptyState.Actions>
    </EmptyState.Root>
  );

  return (
    <section className="border border-border bg-card p-6">
      <div className="mb-4">
        <h2 className="text-lg font-semibold">
          {t("storefront.settings.follows_heading")}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("storefront.settings.follows_description")}
        </p>
      </div>

      {listErrorMessage ? (
        <SectionError.Root>
          <SectionError.Heading>
            <SectionError.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="storefront.settings.follows_error" />
              </Suspense>
            </SectionError.Title>
            <SectionError.Description>
              {listErrorMessage}
            </SectionError.Description>
          </SectionError.Heading>
        </SectionError.Root>
      ) : null}

      {!listErrorMessage && items.length === 0 ? emptyState : null}

      {items.length > 0 ? (
        <div className="grid gap-6">
          <div className="grid gap-3">
            {items.map((item) => (
              <article
                className="border border-border/70 bg-background p-4"
                key={`${item.targetKind}:${item.publicId}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">
                      {item.targetKind === "creator"
                        ? t("storefront.settings.follows_kind_creator")
                        : t("storefront.settings.follows_kind_series")}
                    </p>
                    <FollowTitle item={item} />
                    {item.unavailable ? (
                      <p className="text-sm text-muted-foreground">
                        {t("storefront.settings.follows_unavailable")}
                      </p>
                    ) : null}
                  </div>
                  {item.unavailable ? null : (
                    <UnfollowButton
                      aria-label={t("storefront.follow.unfollow_aria", {
                        name: item.title,
                      })}
                      targetId={item.targetId}
                      returnTo={returnTo}
                      targetKind={item.targetKind}
                      tenantId={tenantId}
                    />
                  )}
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  {t("storefront.settings.follows_followed_at")}{" "}
                  <time dateTime={item.followedAt}>
                    {formatDateTime(item.followedAt, {
                      fallback: "-",
                      locale,
                      timeZone,
                    })}
                  </time>
                </p>
              </article>
            ))}
          </div>
          {listErrorMessage ? null : pagination}
        </div>
      ) : null}
    </section>
  );
};
