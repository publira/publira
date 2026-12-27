import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { StatusChip } from "@publira/ui-components/badge";
import * as EmptyState from "@publira/ui-components/empty-state";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import * as Table from "@publira/ui-components/table";
import { encodePath, formatDateTime, MISSING_VALUE } from "@publira/utils";
import Link from "next/link";
import { Suspense } from "react";

import { CursorPageEmptyState } from "#components/cursor-page-empty-state";
import { Message } from "#components/message";
import * as PaginationFooter from "#components/pagination-controls";
import type { CursorPageHrefs } from "#lib/cursor-page";
import { hasCursorPageLinks } from "#lib/cursor-page";
import { getMessagesFor } from "#lib/messages";
import type { ReaderWaitFreeItem } from "#lib/reader-wait-free";

type ReaderWaitFreeProps = CursorPageHrefs & {
  listErrorMessage?: string;
  locale: Locale;
  pageSize: number;
  states: ReaderWaitFreeItem[];
  timeZone: string;
};

const NextTicket = ({
  locale,
  state,
  timeZone,
}: {
  locale: Locale;
  state: ReaderWaitFreeItem;
  timeZone: string;
}) => {
  if (!state.offered) {
    return (
      <StatusChip status="muted">
        <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
          <Message message="admin.readers.wait_free_not_offered" />
        </Suspense>
      </StatusChip>
    );
  }

  if (!state.nextAvailableAt) {
    return (
      <StatusChip status="success">
        <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
          <Message message="admin.readers.wait_free_ready" />
        </Suspense>
      </StatusChip>
    );
  }

  return (
    <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
      <Message
        message="admin.readers.wait_free_ready_at"
        values={{
          at: formatDateTime(state.nextAvailableAt, { locale, timeZone }),
        }}
      />
    </Suspense>
  );
};

/**
 * Where one reader stands with free if you wait, so staff can answer why an
 * episode does not open, or when the next one will. It carries no action: no
 * RPC spends or returns such a ticket for the reader.
 */
export const ReaderWaitFree = async ({
  listErrorMessage,
  locale,
  nextHref,
  pageSize,
  previousHref,
  states,
  timeZone,
}: ReaderWaitFreeProps) => {
  const t = await getMessagesFor(locale);
  const hasPageLinks = hasCursorPageLinks({ nextHref, previousHref });

  const showPagination =
    !listErrorMessage && (states.length > 0 || hasPageLinks);

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.readers.wait_free_title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.readers.wait_free_description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>

      {listErrorMessage ? (
        <SectionError.Root>
          <SectionError.Heading>
            <SectionError.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.readers.wait_free_error" />
              </Suspense>
            </SectionError.Title>
            <SectionError.Description>
              {listErrorMessage}
            </SectionError.Description>
          </SectionError.Heading>
        </SectionError.Root>
      ) : null}

      {!listErrorMessage && states.length === 0 ? (
        <CursorPageEmptyState
          hasPageLinks={hasPageLinks}
          itemLabel={t("admin.readers.wait_free_item_label")}
        >
          <EmptyState.Heading>
            <EmptyState.Title>
              <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
                <Message message="admin.readers.wait_free_empty_title" />
              </Suspense>
            </EmptyState.Title>
            <EmptyState.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
                <Message message="admin.readers.wait_free_empty_description" />
              </Suspense>
            </EmptyState.Description>
          </EmptyState.Heading>
        </CursorPageEmptyState>
      ) : null}

      {!listErrorMessage && states.length > 0 ? (
        <Table.Root>
          <Table.Header>
            <Table.Row>
              <Table.Head>
                <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                  <Message message="admin.readers.wait_free_series" />
                </Suspense>
              </Table.Head>
              <Table.Head className="w-64">
                <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                  <Message message="admin.readers.wait_free_next" />
                </Suspense>
              </Table.Head>
              <Table.Head>
                <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                  <Message message="admin.readers.wait_free_open" />
                </Suspense>
              </Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {states.map((state) => (
              <Table.Row key={state.seriesId}>
                <Table.Cell>
                  <Link
                    className="font-medium underline-offset-4 hover:underline"
                    href={encodePath("series", state.seriesPublicId)}
                  >
                    {state.seriesTitle || state.seriesPublicId}
                  </Link>
                </Table.Cell>
                <Table.Cell className="tabular-nums">
                  <NextTicket
                    locale={locale}
                    state={state}
                    timeZone={timeZone}
                  />
                </Table.Cell>
                <Table.Cell>
                  {state.openTickets.length > 0 ? (
                    <ul className="grid gap-2">
                      {state.openTickets.map((ticket) => (
                        <li className="grid gap-0.5" key={ticket.episodeId}>
                          <Link
                            className="underline-offset-4 hover:underline"
                            href={encodePath(
                              "series",
                              state.seriesPublicId,
                              "episodes",
                              ticket.episodePublicId
                            )}
                          >
                            {ticket.episodeTitle || ticket.episodePublicId}
                          </Link>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            <Suspense
                              fallback={<SkeletonLine className="h-4 w-40" />}
                            >
                              <Message
                                message="admin.readers.wait_free_open_until"
                                values={{
                                  at: formatDateTime(ticket.expiresAt, {
                                    locale,
                                    timeZone,
                                  }),
                                }}
                              />
                            </Suspense>
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="text-sm text-muted-foreground">
                      {MISSING_VALUE}
                    </span>
                  )}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Root>
      ) : null}

      {showPagination ? (
        <PaginationFooter.Root>
          <PaginationFooter.Description>
            {t("admin.readers.wait_free_pagination_description", {
              count: pageSize,
            })}
          </PaginationFooter.Description>
          <PaginationFooter.Controls
            aria-label={t("admin.readers.wait_free_pagination_aria")}
            nextHref={nextHref}
            previousHref={previousHref}
          />
        </PaginationFooter.Root>
      ) : null}
    </ConsoleSection.Root>
  );
};
