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
import {
  consoleNameField,
  emailAddressField,
  httpUrlField,
  platformConsoleBrand,
} from "./fields";

export const platformConsolePasswordChangedNoticeDataSchema: z.ZodObject<
  {
    console_name: z.ZodDefault<z.ZodString>;
    email: z.ZodString;
    reset_url: z.ZodString;
  },
  z.core.$strip
> = z.object({
  console_name: consoleNameField(),
  email: emailAddressField("email"),
  reset_url: httpUrlField("reset_url"),
});

export type PlatformConsolePasswordChangedNoticeData = z.output<
  typeof platformConsolePasswordChangedNoticeDataSchema
>;

export interface PlatformConsolePasswordChangedNoticeEmailProps {
  data: PlatformConsolePasswordChangedNoticeData;
  locale: Locale;
  messages: Messages;
}

export const platformConsolePasswordChangedNoticePreview = (
  data: PlatformConsolePasswordChangedNoticeData,
  messages: Messages
): string =>
  emailMessage(
    messages,
    "email.platform_console_password_changed_notice.preview",
    { console_name: data.console_name }
  );

export const PlatformConsolePasswordChangedNoticeEmail = ({
  data,
  locale,
  messages,
}: PlatformConsolePasswordChangedNoticeEmailProps): JSX.Element => (
  <EmailLayout
    brand={platformConsoleBrand(data, messages)}
    locale={locale}
    messages={messages}
    preview={platformConsolePasswordChangedNoticePreview(data, messages)}
  >
    <EmailHeading>
      {emailMessage(
        messages,
        "email.platform_console_password_changed_notice.heading",
        { console_name: data.console_name }
      )}
    </EmailHeading>
    <EmailBody>
      {emailMessage(
        messages,
        "email.platform_console_password_changed_notice.body",
        { console_name: data.console_name }
      )}
    </EmailBody>
    <EmailDetail>
      {emailMessage(
        messages,
        "email.platform_console_password_changed_notice.email",
        {
          email: data.email,
        }
      )}
    </EmailDetail>
    <EmailMeta>
      {emailMessage(
        messages,
        "email.platform_console_password_changed_notice.sessions"
      )}
    </EmailMeta>
    <EmailMeta>
      {emailMessage(
        messages,
        "email.platform_console_password_changed_notice.warning"
      )}
    </EmailMeta>
    <EmailButton href={data.reset_url}>
      {emailMessage(
        messages,
        "email.platform_console_password_changed_notice.action"
      )}
    </EmailButton>
    <EmailFallbackLink href={data.reset_url}>
      {emailMessage(
        messages,
        "email.platform_console_password_changed_notice.fallback_link"
      )}
    </EmailFallbackLink>
  </EmailLayout>
);
