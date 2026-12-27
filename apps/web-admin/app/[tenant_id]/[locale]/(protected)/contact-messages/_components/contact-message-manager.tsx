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
import type { ContactMessageItem } from "#lib/contact-message-shared";
import type { CursorPageHrefs } from "#lib/cursor-page";
import { hasCursorPageLinks } from "#lib/cursor-page";
import { getMessagesFor } from "#lib/messages";

import { ContactMessageAssignee } from "./contact-message-assignee";
import {
  ContactMessageStatusMessage,
  contactMessageStatusTone,
} from "./contact-message-status-label";

/** What the inbox was narrowed by, which words its empty state. */
export type ContactMessageNarrowing = "none" | "reference" | "status";

type ContactMessageManagerProps = CursorPageHrefs & {
  listErrorMessage?: string;
  locale: Locale;
  messages: ContactMessageItem[];
  narrowedBy: ContactMessageNarrowing;
  pageSize: number;
  timeZone: string;
};

/**
 * Who wrote the message: the account that sent it, linked to the reader it
 * belongs to, or the guest a message with no account came from. A reader who
 * has closed their account since reads as a guest, because that is all the
 * message still carries of them.
 */
const ContactMessageSender = ({ message }: { message: ContactMessageItem }) => {
  if (!message.senderPublicId) {
    return (
      <span className="text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
          <Message message="admin.contact_messages.sender_guest" />
        </Suspense>
      </span>
    );
  }

  return (
    <Link
      className="underline-offset-4 hover:underline"
      href={encodePath("readers", message.senderPublicId)}
    >
      {message.senderName || message.senderPublicId}
    </Link>
  );
};

const EmptyDescription = ({
  narrowedBy,
}: {
  narrowedBy: ContactMessageNarrowing;
}) => {
  switch (narrowedBy) {
    case "reference": {
      return (
        <Message message="admin.contact_messages.empty_reference_description" />
      );
    }

    case "status": {
      return (
        <Message message="admin.contact_messages.empty_filtered_description" />
      );
    }

    default: {
      return <Message message="admin.contact_messages.empty_description" />;
    }
  }
};

const ContactMessageListBody = ({
  hasPageLinks,
  itemLabel,
  listErrorMessage,
  locale,
  messages,
  narrowedBy,
  timeZone,
}: {
  hasPageLinks: boolean;
  itemLabel: string;
  listErrorMessage?: string;
  locale: Locale;
  messages: ContactMessageItem[];
  narrowedBy: ContactMessageNarrowing;
  timeZone: string;
}) => {
  if (listErrorMessage) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.contact_messages.list_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>
            {listErrorMessage}
          </SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  if (messages.length === 0) {
    return (
      <CursorPageEmptyState hasPageLinks={hasPageLinks} itemLabel={itemLabel}>
        <EmptyState.Heading>
          <EmptyState.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="admin.contact_messages.empty_title" />
            </Suspense>
          </EmptyState.Title>
          <EmptyState.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <EmptyDescription narrowedBy={narrowedBy} />
            </Suspense>
          </EmptyState.Description>
        </EmptyState.Heading>
      </CursorPageEmptyState>
    );
  }

  return (
    <Table.Root>
      <Table.Header>
        <Table.Row>
          <Table.Head>
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message message="admin.contact_messages.columns.subject" />
            </Suspense>
          </Table.Head>
          <Table.Head>
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message message="admin.contact_messages.columns.sender" />
            </Suspense>
          </Table.Head>
          <Table.Head>
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <Message message="admin.contact_messages.columns.reply_to" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-36">
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message message="admin.contact_messages.columns.status" />
            </Suspense>
          </Table.Head>
          <Table.Head>
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <Message message="admin.contact_messages.columns.assignee" />
            </Suspense>
          </Table.Head>
          <Table.Head className="w-48">
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <Message message="admin.contact_messages.columns.created_at" />
            </Suspense>
          </Table.Head>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {messages.map((message) => (
          <Table.Row key={message.publicId}>
            <Table.Cell>
              <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                <Link
                  className="font-medium underline-offset-4 hover:underline"
                  href={encodePath("contact-messages", message.publicId)}
                >
                  {message.subject || (
                    <Message message="admin.contact_messages.subject_none" />
                  )}
                </Link>
              </Suspense>
            </Table.Cell>
            <Table.Cell>
              <ContactMessageSender message={message} />
            </Table.Cell>
            <Table.Cell>{message.replyToEmail}</Table.Cell>
            <Table.Cell>
              <div className="flex flex-col items-start gap-1">
                <StatusChip status={contactMessageStatusTone(message.status)}>
                  <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                    <ContactMessageStatusMessage status={message.status} />
                  </Suspense>
                </StatusChip>
                {/* An entry exists only once staff have answered, because the
                    reader can only write back to an answer. */}
                {message.entryCount > 0 ? (
                  <span className="text-xs text-muted-foreground">
                    <Suspense fallback={<SkeletonLine className="h-3 w-16" />}>
                      <Message message="admin.contact_messages.answered" />
                    </Suspense>
                  </span>
                ) : null}
              </div>
            </Table.Cell>
            <Table.Cell>
              <ContactMessageAssignee message={message} />
            </Table.Cell>
            <Table.Cell className="tabular-nums">
              {formatDateTime(message.createdAt, {
                fallback: MISSING_VALUE,
                locale,
                timeZone,
              })}
            </Table.Cell>
          </Table.Row>
        ))}
      </Table.Body>
    </Table.Root>
  );
};

export const ContactMessageManager = async ({
  listErrorMessage,
  locale,
  messages,
  narrowedBy,
  nextHref,
  pageSize,
  previousHref,
  timeZone,
}: ContactMessageManagerProps) => {
  const t = await getMessagesFor(locale);
  const hasPageLinks = hasCursorPageLinks({ nextHref, previousHref });

  const showPagination =
    !listErrorMessage && (messages.length > 0 || hasPageLinks);

  return (
    <ConsoleSection.Root>
      <ContactMessageListBody
        hasPageLinks={hasPageLinks}
        itemLabel={t("admin.contact_messages.item_label")}
        listErrorMessage={listErrorMessage}
        locale={locale}
        messages={messages}
        narrowedBy={narrowedBy}
        timeZone={timeZone}
      />

      {showPagination ? (
        <PaginationFooter.Root>
          <PaginationFooter.Description>
            {t("admin.contact_messages.pagination_description", {
              count: pageSize,
            })}
          </PaginationFooter.Description>
          <PaginationFooter.Controls
            aria-label={t("admin.contact_messages.pagination_aria")}
            nextHref={nextHref}
            previousHref={previousHref}
          />
        </PaginationFooter.Root>
      ) : null}
    </ConsoleSection.Root>
  );
};
