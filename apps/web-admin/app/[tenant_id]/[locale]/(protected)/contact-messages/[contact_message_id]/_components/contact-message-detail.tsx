import type { Locale } from "@publira/i18n";
import * as ConsoleSection from "@publira/layouts/admin/console-section";
import { StatusChip } from "@publira/ui-components/badge";
import * as Identifier from "@publira/ui-components/identifier";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { cn, encodePath, formatDateTime, MISSING_VALUE } from "@publira/utils";
import Link from "next/link";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getMessagesFor } from "#lib/messages";

import { ContactMessageAssignee } from "../../_components/contact-message-assignee";
import {
  ContactMessageStatusMessage,
  contactMessageStatusTone,
} from "../../_components/contact-message-status-label";
import type { ContactMessageItem } from "../../contact-message-types";
import { mailtoHref } from "../_lib/mailto-href";
import { MarkHandledButton } from "./mark-handled-button";
import { ReopenMessageButton } from "./reopen-message-button";

interface ContactMessageDetailProps {
  contactMessage: ContactMessageItem;
  locale: Locale;
  tenantId: string;
  timeZone: string;
}

const labelClassName = cn("text-sm text-muted-foreground");
const valueClassName = cn("min-w-0 text-sm");

export const ContactMessageDetail = async ({
  contactMessage,
  locale,
  tenantId,
  timeZone,
}: ContactMessageDetailProps) => {
  const t = await getMessagesFor(locale);
  const { reference, status } = contactMessage;

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="admin.contact_messages.detail_section_title" />
            </Suspense>
          </ConsoleSection.Title>
        </ConsoleSection.Heading>
        <ConsoleSection.Actions>
          {status === "handled" ? (
            <ReopenMessageButton
              contactMessageId={contactMessage.id}
              publicId={contactMessage.publicId}
              tenantId={tenantId}
            />
          ) : (
            <MarkHandledButton
              contactMessageId={contactMessage.id}
              publicId={contactMessage.publicId}
              tenantId={tenantId}
            />
          )}
        </ConsoleSection.Actions>
      </ConsoleSection.Header>
      <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.contact_messages.reference" />
          </Suspense>
        </dt>
        <dd className={valueClassName}>
          {reference ? (
            <Identifier.Root>
              <Identifier.Value>{reference}</Identifier.Value>
              <Identifier.Copy
                aria-label={t("admin.contact_messages.reference_copy")}
                value={reference}
              />
            </Identifier.Root>
          ) : (
            <span className="text-muted-foreground">
              <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
                <Message message="admin.contact_messages.reference_none" />
              </Suspense>
            </span>
          )}
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.contact_messages.columns.status" />
          </Suspense>
        </dt>
        <dd className={valueClassName}>
          <StatusChip status={contactMessageStatusTone(status)}>
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <ContactMessageStatusMessage status={status} />
            </Suspense>
          </StatusChip>
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.contact_messages.columns.assignee" />
          </Suspense>
        </dt>
        <dd className={valueClassName}>
          <ContactMessageAssignee message={contactMessage} />
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.contact_messages.columns.created_at" />
          </Suspense>
        </dt>
        <dd className={cn(valueClassName, "tabular-nums")}>
          {formatDateTime(contactMessage.createdAt, {
            fallback: MISSING_VALUE,
            locale,
            timeZone,
          })}
        </dd>

        {contactMessage.handledAt ? (
          <>
            <dt className={labelClassName}>
              <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                <Message message="admin.contact_messages.handled_at" />
              </Suspense>
            </dt>
            <dd className={cn(valueClassName, "tabular-nums")}>
              {formatDateTime(contactMessage.handledAt, { locale, timeZone })}
            </dd>
          </>
        ) : null}

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.contact_messages.columns.sender" />
          </Suspense>
        </dt>
        <dd className={valueClassName}>
          {contactMessage.senderPublicId ? (
            <Link
              className="underline-offset-4 hover:underline"
              href={encodePath("readers", contactMessage.senderPublicId)}
            >
              {contactMessage.senderName || contactMessage.senderPublicId}
            </Link>
          ) : (
            <span className="text-muted-foreground">
              <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                <Message message="admin.contact_messages.sender_guest" />
              </Suspense>
            </span>
          )}
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.contact_messages.columns.reply_to" />
          </Suspense>
        </dt>
        <dd className={valueClassName}>
          {/* The answer form below mails the reader from the console, and
              the address still opens a mail client for staff who would rather
              answer from their own. */}
          <a
            className="underline underline-offset-4"
            href={mailtoHref(contactMessage.replyToEmail)}
          >
            {contactMessage.replyToEmail}
          </a>
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.contact_messages.columns.subject" />
          </Suspense>
        </dt>
        <dd className={valueClassName}>
          {contactMessage.subject || (
            <span className="text-muted-foreground">
              <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                <Message message="admin.contact_messages.subject_none" />
              </Suspense>
            </span>
          )}
        </dd>

        <dt className={labelClassName}>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="admin.contact_messages.body" />
          </Suspense>
        </dt>
        {/* The reader's own line breaks are the only structure the body has. */}
        <dd className={cn(valueClassName, "whitespace-pre-wrap")}>
          {contactMessage.body}
        </dd>
      </dl>
    </ConsoleSection.Root>
  );
};
