import type { Locale } from "@publira/i18n";
import { formatDateTime } from "@publira/utils";
import type { JSX } from "react";
import { z } from "zod";

import { EmailLayout } from "../layout";
import { emailMessage } from "../messages";
import type { Messages } from "../messages";
import {
  EmailDetail,
  EmailHeading,
  EmailIntro,
  EmailMeta,
  EmailQuote,
} from "../text";
import {
  displayNameField,
  instantField,
  optionalQuotedTextField,
  optionalSingleLineField,
} from "./fields";

export const readerContactMessageReceivedDataSchema: z.ZodObject<
  {
    body: z.ZodString;
    received_at: z.ZodString;
    reference: z.ZodString;
    subject: z.ZodString;
    tenant_name: z.ZodString;
  },
  z.core.$strip
> = z.object({
  /** Empty unless the mail goes to the sending account's confirmed address. */
  body: optionalQuotedTextField("body", 4000),
  received_at: instantField("received_at"),
  reference: optionalSingleLineField("reference", 11).min(1),
  /** Empty with the body, and for a message the reader gave no subject. */
  subject: optionalSingleLineField("subject", 200),
  tenant_name: displayNameField("tenant_name"),
});

export type ReaderContactMessageReceivedData = z.output<
  typeof readerContactMessageReceivedDataSchema
>;

export interface ReaderContactMessageReceivedEmailProps {
  data: ReaderContactMessageReceivedData;
  locale: Locale;
  messages: Messages;
  timeZone: string;
}

export const readerContactMessageReceivedPreview = (
  data: ReaderContactMessageReceivedData,
  messages: Messages
): string =>
  emailMessage(messages, "email.reader_contact_message_received.preview", {
    tenant_name: data.tenant_name,
  });

/**
 * The mail that acknowledges a contact message to whoever sent it. The address
 * is one typed into a form and may be a stranger's, so the message is quoted
 * only when the sender of the mail filled it in, and the last line is for
 * somebody who sent nothing.
 */
export const ReaderContactMessageReceivedEmail = ({
  data,
  locale,
  messages,
  timeZone,
}: ReaderContactMessageReceivedEmailProps): JSX.Element => (
  <EmailLayout
    brand={data.tenant_name}
    locale={locale}
    messages={messages}
    preview={readerContactMessageReceivedPreview(data, messages)}
  >
    <EmailHeading>
      {emailMessage(messages, "email.reader_contact_message_received.heading")}
    </EmailHeading>
    <EmailIntro>
      {emailMessage(messages, "email.reader_contact_message_received.intro", {
        tenant_name: data.tenant_name,
      })}
    </EmailIntro>
    <EmailDetail>
      {emailMessage(
        messages,
        "email.reader_contact_message_received.reference",
        { reference: data.reference }
      )}
    </EmailDetail>
    <EmailDetail>
      {emailMessage(
        messages,
        "email.reader_contact_message_received.received",
        {
          received_at: formatDateTime(data.received_at, { locale, timeZone }),
        }
      )}
    </EmailDetail>
    <EmailDetail>
      {emailMessage(
        messages,
        "email.reader_contact_message_received.reference_help"
      )}
    </EmailDetail>
    {data.body === "" ? null : (
      <>
        <EmailHeading>
          {emailMessage(
            messages,
            "email.reader_contact_message_received.body_heading"
          )}
        </EmailHeading>
        {data.subject === "" ? null : (
          <EmailDetail>
            {emailMessage(
              messages,
              "email.reader_contact_message_received.subject_line",
              { subject: data.subject }
            )}
          </EmailDetail>
        )}
        <EmailQuote>{data.body}</EmailQuote>
      </>
    )}
    <EmailMeta>
      {emailMessage(messages, "email.reader_contact_message_received.ignore")}
    </EmailMeta>
  </EmailLayout>
);
