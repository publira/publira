import type { Locale } from "@publira/i18n";
import { formatDateTime } from "@publira/utils";
import type { JSX } from "react";
import { z } from "zod";

import { EmailButton } from "../button";
import { EmailLayout } from "../layout";
import { emailMessage } from "../messages";
import type { Messages } from "../messages";
import {
  EmailBody,
  EmailDetail,
  EmailFallbackLink,
  EmailHeading,
  EmailMeta,
} from "../text";
import { displayNameField, httpUrlField, instantField } from "./fields";

export const readerAccountDeletedNoticeDataSchema: z.ZodObject<
  {
    contact_url: z.ZodString;
    deleted_at: z.ZodString;
    tenant_name: z.ZodString;
  },
  z.core.$strip
> = z.object({
  contact_url: httpUrlField("contact_url"),
  deleted_at: instantField("deleted_at"),
  tenant_name: displayNameField("tenant_name"),
});

export type ReaderAccountDeletedNoticeData = z.output<
  typeof readerAccountDeletedNoticeDataSchema
>;

export interface ReaderAccountDeletedNoticeEmailProps {
  data: ReaderAccountDeletedNoticeData;
  locale: Locale;
  messages: Messages;
  timeZone: string;
}

export const readerAccountDeletedNoticePreview = (
  data: ReaderAccountDeletedNoticeData,
  messages: Messages
): string =>
  emailMessage(messages, "email.reader_account_deleted_notice.preview", {
    tenant_name: data.tenant_name,
  });

/**
 * The notice to the address a deleted account held. Its owner can no longer
 * sign in, so the one link is the contact form, which asks for no account.
 */
export const ReaderAccountDeletedNoticeEmail = ({
  data,
  locale,
  messages,
  timeZone,
}: ReaderAccountDeletedNoticeEmailProps): JSX.Element => {
  const tenant = { tenant_name: data.tenant_name };

  return (
    <EmailLayout
      brand={data.tenant_name}
      locale={locale}
      messages={messages}
      preview={readerAccountDeletedNoticePreview(data, messages)}
    >
      <EmailHeading>
        {emailMessage(messages, "email.reader_account_deleted_notice.heading")}
      </EmailHeading>
      <EmailBody>
        {emailMessage(
          messages,
          "email.reader_account_deleted_notice.body",
          tenant
        )}
      </EmailBody>
      <EmailDetail>
        {emailMessage(
          messages,
          "email.reader_account_deleted_notice.deleted_at",
          {
            deleted_at: formatDateTime(data.deleted_at, { locale, timeZone }),
          }
        )}
      </EmailDetail>
      <EmailMeta>
        {emailMessage(
          messages,
          "email.reader_account_deleted_notice.warning",
          tenant
        )}
      </EmailMeta>
      <EmailButton href={data.contact_url}>
        {emailMessage(messages, "email.reader_account_deleted_notice.action")}
      </EmailButton>
      <EmailFallbackLink href={data.contact_url}>
        {emailMessage(
          messages,
          "email.reader_account_deleted_notice.fallback_link"
        )}
      </EmailFallbackLink>
    </EmailLayout>
  );
};
