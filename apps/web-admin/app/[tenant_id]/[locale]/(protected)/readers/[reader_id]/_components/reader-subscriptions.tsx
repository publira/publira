import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import type { BadgeTone } from "@publira/ui-components/badge";
import { StatusChip } from "@publira/ui-components/badge";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as Identifier from "@publira/ui-components/identifier";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import {
  encodePath,
  formatDateTime,
  MISSING_VALUE,
  parseInstant,
} from "@publira/utils";
import Link from "next/link";
import { Suspense } from "react";

import { CursorPageEmptyState } from "#components/cursor-page-empty-state";
import { Message } from "#components/message";
import * as PaginationFooter from "#components/pagination-controls";
import { PurchasePaidThrough } from "#components/purchase-status";
import type { CursorPageHrefs } from "#lib/cursor-page";
import { hasCursorPageLinks } from "#lib/cursor-page";
import { getMessagesFor } from "#lib/messages";
import type {
  ReaderSubscriptionItem,
  ReaderSubscriptionStatusValue,
} from "#lib/reader-subscription";

type ReaderSubscriptionsProps = CursorPageHrefs & {
  listErrorMessage?: string;
  locale: Locale;
  /** The instant a period paid for is judged over against. */
  now: Temporal.Instant;
  pageSize: number;
  /** The public ID each plan's screen is addressed by, by its primary key. */
  planPublicIds: ReadonlyMap<string, string>;
  providerNames: ReadonlyMap<string, string>;
  subscriptions: ReaderSubscriptionItem[];
  timeZone: string;
};

/**
 * What the chip says: the recorded status, except that an active one whose
 * period has passed is `lapsed`. The server closes the plan's episodes at that
 * moment whatever the status says, so calling it active would tell staff the
 * reader can read.
 */
type SubscriptionState = ReaderSubscriptionStatusValue | "lapsed";

const isOver = (at: string, now: Temporal.Instant): boolean => {
  const instant = parseInstant(at);

  return instant ? Temporal.Instant.compare(instant, now) <= 0 : false;
};

const subscriptionState = (
  {
    currentPeriodEnd,
    status,
  }: Pick<ReaderSubscriptionItem, "currentPeriodEnd" | "status">,
  now: Temporal.Instant
): SubscriptionState =>
  (status === "active" || status === "trialing") &&
  isOver(currentPeriodEnd, now)
    ? "lapsed"
    : status;

const stateTone: Record<Exclude<SubscriptionState, "">, BadgeTone> = {
  active: "success",
  canceled: "muted",
  incomplete: "info",
  incomplete_expired: "muted",
  lapsed: "warning",
  past_due: "warning",
  paused: "muted",
  trialing: "success",
  unpaid: "warning",
};

const StateLabel = ({ state }: { state: Exclude<SubscriptionState, ""> }) => {
  switch (state) {
    case "active": {
      return <Message message="admin.readers.subscriptions_status.active" />;
    }

    case "canceled": {
      return <Message message="admin.readers.subscriptions_status.canceled" />;
    }

    case "incomplete": {
      return (
        <Message message="admin.readers.subscriptions_status.incomplete" />
      );
    }

    case "incomplete_expired": {
      return (
        <Message message="admin.readers.subscriptions_status.incomplete_expired" />
      );
    }

    case "lapsed": {
      return <Message message="admin.readers.subscriptions_status.lapsed" />;
    }

    case "past_due": {
      return <Message message="admin.readers.subscriptions_status.past_due" />;
    }

    case "paused": {
      return <Message message="admin.readers.subscriptions_status.paused" />;
    }

    case "trialing": {
      return <Message message="admin.readers.subscriptions_status.trialing" />;
    }

    case "unpaid": {
      return <Message message="admin.readers.subscriptions_status.unpaid" />;
    }

    default: {
      return null;
    }
  }
};

/**
 * The date that decides what the subscription opens. A subscription waiting
 * for its first payment, unpaid, or paused is given none: the provider moves
 * its period on without a payment, so that date is not one the reader paid to.
 */
const PeriodDate = ({
  locale,
  now,
  state,
  subscription,
  timeZone,
}: {
  locale: Locale;
  now: Temporal.Instant;
  state: SubscriptionState;
  subscription: Pick<ReaderSubscriptionItem, "currentPeriodEnd" | "endedAt">;
  timeZone: string;
}) => {
  const periodEnd = formatDateTime(subscription.currentPeriodEnd, {
    fallback: "",
    locale,
    timeZone,
  });

  switch (state) {
    case "active":
    case "lapsed": {
      return periodEnd ? (
        <Message
          message="admin.readers.subscriptions_paid_until"
          values={{ at: periodEnd }}
        />
      ) : (
        MISSING_VALUE
      );
    }

    case "trialing": {
      return periodEnd ? (
        <Message
          message="admin.readers.subscriptions_trial_until"
          values={{ at: periodEnd }}
        />
      ) : (
        MISSING_VALUE
      );
    }

    case "past_due": {
      if (!periodEnd) {
        return MISSING_VALUE;
      }

      return isOver(subscription.currentPeriodEnd, now) ? (
        <Message
          message="admin.readers.subscriptions_grace_over"
          values={{ at: periodEnd }}
        />
      ) : (
        <Message
          message="admin.readers.subscriptions_grace_until"
          values={{ at: periodEnd }}
        />
      );
    }

    case "canceled":
    case "incomplete_expired": {
      const endedAt = formatDateTime(subscription.endedAt, {
        fallback: "",
        locale,
        timeZone,
      });

      return endedAt ? (
        <Message
          message="admin.readers.subscriptions_ended_at"
          values={{ at: endedAt }}
        />
      ) : (
        <Message message="admin.readers.subscriptions_end_unknown" />
      );
    }

    default: {
      return MISSING_VALUE;
    }
  }
};

/** What happens to a subscription that has not ended, where that is known. */
const Renewal = ({
  cancelAtPeriodEnd,
  state,
}: {
  cancelAtPeriodEnd: boolean;
  state: SubscriptionState;
}) => {
  if (state === "canceled" || state === "incomplete_expired") {
    return null;
  }

  if (cancelAtPeriodEnd) {
    return <Message message="admin.readers.subscriptions_cancels" />;
  }

  if (state === "active" || state === "trialing") {
    return <Message message="admin.readers.subscriptions_renews" />;
  }

  return state === "lapsed" ? (
    <Message message="admin.readers.subscriptions_not_renewed" />
  ) : null;
};

/**
 * The plans one reader subscribes to or has subscribed to, so that a question
 * about one is answered without the payment provider's dashboard. It carries
 * no action: a subscription is changed where it is billed.
 */
export const ReaderSubscriptions = async ({
  listErrorMessage,
  locale,
  nextHref,
  now,
  pageSize,
  planPublicIds,
  previousHref,
  providerNames,
  subscriptions,
  timeZone,
}: ReaderSubscriptionsProps) => {
  const t = await getMessagesFor(locale);
  const hasPageLinks = hasCursorPageLinks({ nextHref, previousHref });

  const showPagination =
    !listErrorMessage && (subscriptions.length > 0 || hasPageLinks);

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
              <Message message="admin.readers.subscriptions_title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.readers.subscriptions_description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>

      {listErrorMessage ? (
        <SectionError.Root>
          <SectionError.Heading>
            <SectionError.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.readers.subscriptions_error" />
              </Suspense>
            </SectionError.Title>
            <SectionError.Description>
              {listErrorMessage}
            </SectionError.Description>
          </SectionError.Heading>
        </SectionError.Root>
      ) : null}

      {!listErrorMessage && subscriptions.length === 0 ? (
        <CursorPageEmptyState
          hasPageLinks={hasPageLinks}
          itemLabel={t("admin.readers.subscriptions_item_label")}
        >
          <EmptyState.Heading>
            <EmptyState.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.readers.subscriptions_empty_title" />
              </Suspense>
            </EmptyState.Title>
            <EmptyState.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
                <Message message="admin.readers.subscriptions_empty_description" />
              </Suspense>
            </EmptyState.Description>
          </EmptyState.Heading>
        </CursorPageEmptyState>
      ) : null}

      {!listErrorMessage && subscriptions.length > 0 ? (
        <Table.Root>
          <Table.Header>
            <Table.Row>
              <Table.Head>
                <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                  <Message message="admin.readers.subscriptions_plan" />
                </Suspense>
              </Table.Head>
              <Table.Head className="w-44">
                <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                  <Message message="admin.readers.columns.status" />
                </Suspense>
              </Table.Head>
              <Table.Head className="w-72">
                <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                  <Message message="admin.readers.subscriptions_period" />
                </Suspense>
              </Table.Head>
              <Table.Head className="w-72">
                <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                  <Message message="admin.readers.subscriptions_billed_through" />
                </Suspense>
              </Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {subscriptions.map((subscription) => {
              const planPublicId = planPublicIds.get(subscription.planId);
              const state = subscriptionState(subscription, now);

              return (
                <Table.Row key={subscription.id}>
                  <Table.Cell>
                    {planPublicId ? (
                      <Link
                        className="font-medium underline-offset-4 hover:underline"
                        href={encodePath("subscription-plans", planPublicId)}
                      >
                        {subscription.planName}
                      </Link>
                    ) : (
                      <span className="font-medium">
                        {subscription.planName}
                      </span>
                    )}
                  </Table.Cell>
                  <Table.Cell>
                    <span className="flex flex-wrap items-center gap-1">
                      {state ? (
                        <StatusChip status={stateTone[state]}>
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-16" />}
                          >
                            <StateLabel state={state} />
                          </Suspense>
                        </StatusChip>
                      ) : (
                        MISSING_VALUE
                      )}
                      {subscription.test ? (
                        <StatusChip status="muted">
                          <Suspense
                            fallback={<SkeletonLine className="h-4 w-10" />}
                          >
                            <Message message="admin.purchases.test_payment" />
                          </Suspense>
                        </StatusChip>
                      ) : null}
                    </span>
                  </Table.Cell>
                  <Table.Cell>
                    <div className="grid gap-0.5">
                      <span className="tabular-nums">
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-48" />}
                        >
                          <PeriodDate
                            locale={locale}
                            now={now}
                            state={state}
                            subscription={subscription}
                            timeZone={timeZone}
                          />
                        </Suspense>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-32" />}
                        >
                          <Renewal
                            cancelAtPeriodEnd={subscription.cancelAtPeriodEnd}
                            state={state}
                          />
                        </Suspense>
                      </span>
                    </div>
                  </Table.Cell>
                  <Table.Cell>
                    <div className="grid max-w-72 gap-0.5">
                      <span>
                        {subscription.provider || subscription.store ? (
                          <PurchasePaidThrough
                            providerNames={providerNames}
                            purchase={subscription}
                          />
                        ) : (
                          MISSING_VALUE
                        )}
                      </span>
                      <Identifier.Root>
                        <Identifier.Value>
                          {/* A Google Play purchase token runs to hundreds of
                              characters. */}
                          <span className="line-clamp-2 break-all">
                            {subscription.providerSubscriptionId}
                          </span>
                        </Identifier.Value>
                        <Identifier.Copy
                          aria-label={t("admin.readers.subscriptions_copy_id", {
                            plan: subscription.planName,
                          })}
                          value={subscription.providerSubscriptionId}
                        />
                      </Identifier.Root>
                    </div>
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table.Root>
      ) : null}

      {showPagination ? (
        <PaginationFooter.Root>
          <PaginationFooter.Description>
            {t("admin.readers.subscriptions_pagination_description", {
              count: pageSize,
            })}
          </PaginationFooter.Description>
          <PaginationFooter.Controls
            aria-label={t("admin.readers.subscriptions_pagination_aria")}
            nextHref={nextHref}
            previousHref={previousHref}
          />
        </PaginationFooter.Root>
      ) : null}
    </ConsoleSection.Root>
  );
};
