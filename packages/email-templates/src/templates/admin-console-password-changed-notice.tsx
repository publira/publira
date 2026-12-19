import type { Locale } from "@publira/i18n";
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
import { displayNameField, emailAddressField, httpUrlField } from "./fields";

export const adminConsolePasswordChangedNoticeDataSchema: z.ZodObject<
  {
    email: z.ZodString;
    reset_url: z.ZodString;
    tenant_name: z.ZodString;
  },
  z.core.$strip
> = z.object({
  email: emailAddressField("email"),
  reset_url: httpUrlField("reset_url"),
  tenant_name: displayNameField("tenant_name"),
});

export type AdminConsolePasswordChangedNoticeData = z.output<
  typeof adminConsolePasswordChangedNoticeDataSchema
>;

export interface AdminConsolePasswordChangedNoticeEmailProps {
  data: AdminConsolePasswordChangedNoticeData;
  locale: Locale;
  messages: Messages;
}

export const adminConsolePasswordChangedNoticePreview = (
  _data: AdminConsolePasswordChangedNoticeData,
  messages: Messages
): string =>
  emailMessage(messages, "email.admin_console_password_changed_notice.preview");

export const AdminConsolePasswordChangedNoticeEmail = ({
  data,
  locale,
  messages,
}: AdminConsolePasswordChangedNoticeEmailProps): JSX.Element => (
  <EmailLayout
    brand={data.tenant_name}
    locale={locale}
    messages={messages}
    preview={adminConsolePasswordChangedNoticePreview(data, messages)}
  >
    <EmailHeading>
      {emailMessage(
        messages,
        "email.admin_console_password_changed_notice.heading"
      )}
    </EmailHeading>
    <EmailBody>
      {emailMessage(
        messages,
        "email.admin_console_password_changed_notice.body"
      )}
    </EmailBody>
    <EmailDetail>
      {emailMessage(
        messages,
        "email.admin_console_password_changed_notice.email",
        {
          email: data.email,
        }
      )}
    </EmailDetail>
    <EmailMeta>
      {emailMessage(
        messages,
        "email.admin_console_password_changed_notice.sessions"
      )}
    </EmailMeta>
    <EmailMeta>
      {emailMessage(
        messages,
        "email.admin_console_password_changed_notice.warning"
      )}
    </EmailMeta>
    <EmailButton href={data.reset_url}>
      {emailMessage(
        messages,
        "email.admin_console_password_changed_notice.action"
      )}
    </EmailButton>
    <EmailFallbackLink href={data.reset_url}>
      {emailMessage(
        messages,
        "email.admin_console_password_changed_notice.fallback_link"
      )}
    </EmailFallbackLink>
  </EmailLayout>
);
