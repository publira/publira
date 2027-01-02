import type { Locale } from "@publira/i18n";
import type { JSX } from "react";
import { z } from "zod";

import { EmailLayout } from "../layout";
import { emailMessage } from "../messages";
import type { Messages } from "../messages";
import { EmailBody, EmailDetail, EmailHeading, EmailMeta } from "../text";
import {
  consoleNameField,
  emailAddressField,
  platformConsoleBrand,
} from "./fields";

export const platformConsoleEmailChangedNoticeDataSchema: z.ZodObject<
  {
    console_name: z.ZodDefault<z.ZodString>;
    new_email: z.ZodString;
    previous_email: z.ZodString;
  },
  z.core.$strip
> = z.object({
  console_name: consoleNameField(),
  new_email: emailAddressField("new_email"),
  previous_email: emailAddressField("previous_email"),
});

export type PlatformConsoleEmailChangedNoticeData = z.output<
  typeof platformConsoleEmailChangedNoticeDataSchema
>;

export interface PlatformConsoleEmailChangedNoticeEmailProps {
  data: PlatformConsoleEmailChangedNoticeData;
  locale: Locale;
  messages: Messages;
}

export const platformConsoleEmailChangedNoticePreview = (
  data: PlatformConsoleEmailChangedNoticeData,
  messages: Messages
): string =>
  emailMessage(
    messages,
    "email.platform_console_email_changed_notice.preview",
    { console_name: data.console_name }
  );

export const PlatformConsoleEmailChangedNoticeEmail = ({
  data,
  locale,
  messages,
}: PlatformConsoleEmailChangedNoticeEmailProps): JSX.Element => (
  <EmailLayout
    brand={platformConsoleBrand(data, messages)}
    locale={locale}
    messages={messages}
    preview={platformConsoleEmailChangedNoticePreview(data, messages)}
  >
    <EmailHeading>
      {emailMessage(
        messages,
        "email.platform_console_email_changed_notice.heading",
        { console_name: data.console_name }
      )}
    </EmailHeading>
    <EmailBody>
      {emailMessage(
        messages,
        "email.platform_console_email_changed_notice.body",
        { console_name: data.console_name }
      )}
    </EmailBody>
    <EmailDetail>
      {emailMessage(
        messages,
        "email.platform_console_email_changed_notice.previous_email",
        {
          previous_email: data.previous_email,
        }
      )}
    </EmailDetail>
    <EmailDetail>
      {emailMessage(
        messages,
        "email.platform_console_email_changed_notice.new_email",
        {
          new_email: data.new_email,
        }
      )}
    </EmailDetail>
    <EmailMeta>
      {emailMessage(
        messages,
        "email.platform_console_email_changed_notice.warning"
      )}
    </EmailMeta>
  </EmailLayout>
);
