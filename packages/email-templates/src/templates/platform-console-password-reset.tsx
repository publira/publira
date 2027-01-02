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
  EmailFallbackLink,
  EmailHeading,
  EmailIntro,
  EmailMeta,
} from "../text";
import {
  consoleNameField,
  httpUrlField,
  instantField,
  platformConsoleBrand,
} from "./fields";

export const platformConsolePasswordResetDataSchema: z.ZodObject<
  {
    console_name: z.ZodDefault<z.ZodString>;
    expires_at: z.ZodString;
    reset_url: z.ZodString;
  },
  z.core.$strip
> = z.object({
  console_name: consoleNameField(),
  expires_at: instantField("expires_at"),
  reset_url: httpUrlField("reset_url"),
});

export type PlatformConsolePasswordResetData = z.output<
  typeof platformConsolePasswordResetDataSchema
>;

export interface PlatformConsolePasswordResetEmailProps {
  data: PlatformConsolePasswordResetData;
  locale: Locale;
  messages: Messages;
  timeZone: string;
}

export const platformConsolePasswordResetPreview = (
  data: PlatformConsolePasswordResetData,
  messages: Messages
): string =>
  emailMessage(messages, "email.platform_console_password_reset.preview", {
    console_name: data.console_name,
  });

export const PlatformConsolePasswordResetEmail = ({
  data,
  locale,
  messages,
  timeZone,
}: PlatformConsolePasswordResetEmailProps): JSX.Element => (
  <EmailLayout
    brand={platformConsoleBrand(data, messages)}
    locale={locale}
    messages={messages}
    preview={platformConsolePasswordResetPreview(data, messages)}
  >
    <EmailHeading>
      {emailMessage(messages, "email.platform_console_password_reset.heading", {
        console_name: data.console_name,
      })}
    </EmailHeading>
    <EmailIntro>
      {emailMessage(messages, "email.platform_console_password_reset.intro", {
        console_name: data.console_name,
      })}
    </EmailIntro>
    <EmailBody>
      {emailMessage(messages, "email.platform_console_password_reset.body")}
    </EmailBody>
    <EmailButton href={data.reset_url}>
      {emailMessage(messages, "email.platform_console_password_reset.action")}
    </EmailButton>
    <EmailMeta>
      {emailMessage(messages, "email.platform_console_password_reset.expires", {
        expires_at: formatDateTime(data.expires_at, { locale, timeZone }),
      })}
    </EmailMeta>
    <EmailMeta>
      {emailMessage(messages, "email.platform_console_password_reset.ignore")}
    </EmailMeta>
    <EmailFallbackLink href={data.reset_url}>
      {emailMessage(
        messages,
        "email.platform_console_password_reset.fallback_link"
      )}
    </EmailFallbackLink>
  </EmailLayout>
);
