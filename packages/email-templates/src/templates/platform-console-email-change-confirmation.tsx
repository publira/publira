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
  EmailIntro,
  EmailMeta,
} from "../text";
import {
  consoleNameField,
  emailAddressField,
  httpUrlField,
  instantField,
  platformConsoleBrand,
  recipientKindField,
} from "./fields";

export const platformConsoleEmailChangeConfirmationDataSchema: z.ZodObject<
  {
    confirm_url: z.ZodString;
    console_name: z.ZodDefault<z.ZodString>;
    current_email: z.ZodString;
    expires_at: z.ZodString;
    new_email: z.ZodString;
    recipient_kind: z.ZodEnum<{
      current_email: "current_email";
      new_email: "new_email";
    }>;
  },
  z.core.$strip
> = z.object({
  confirm_url: httpUrlField("confirm_url"),
  console_name: consoleNameField(),
  current_email: emailAddressField("current_email"),
  expires_at: instantField("expires_at"),
  new_email: emailAddressField("new_email"),
  recipient_kind: recipientKindField(),
});

export type PlatformConsoleEmailChangeConfirmationData = z.output<
  typeof platformConsoleEmailChangeConfirmationDataSchema
>;

export interface PlatformConsoleEmailChangeConfirmationEmailProps {
  data: PlatformConsoleEmailChangeConfirmationData;
  locale: Locale;
  messages: Messages;
  timeZone: string;
}

export const platformConsoleEmailChangeConfirmationPreview = (
  data: PlatformConsoleEmailChangeConfirmationData,
  messages: Messages
): string =>
  emailMessage(
    messages,
    "email.platform_console_email_change_confirmation.preview",
    { console_name: data.console_name }
  );

export const PlatformConsoleEmailChangeConfirmationEmail = ({
  data,
  locale,
  messages,
  timeZone,
}: PlatformConsoleEmailChangeConfirmationEmailProps): JSX.Element => (
  <EmailLayout
    brand={platformConsoleBrand(data, messages)}
    locale={locale}
    messages={messages}
    preview={platformConsoleEmailChangeConfirmationPreview(data, messages)}
  >
    <EmailHeading>
      {emailMessage(
        messages,
        "email.platform_console_email_change_confirmation.heading",
        { console_name: data.console_name }
      )}
    </EmailHeading>
    <EmailIntro>
      {emailMessage(
        messages,
        "email.platform_console_email_change_confirmation.intro",
        { console_name: data.console_name }
      )}
    </EmailIntro>
    <EmailBody>
      {emailMessage(
        messages,
        data.recipient_kind === "current_email"
          ? "email.platform_console_email_change_confirmation.body_current_email"
          : "email.platform_console_email_change_confirmation.body_new_email"
      )}
    </EmailBody>
    <EmailButton href={data.confirm_url}>
      {emailMessage(
        messages,
        "email.platform_console_email_change_confirmation.action"
      )}
    </EmailButton>
    <EmailMeta>
      {emailMessage(
        messages,
        "email.platform_console_email_change_confirmation.expires",
        {
          expires_at: formatDateTime(data.expires_at, { locale, timeZone }),
        }
      )}
    </EmailMeta>
    <EmailMeta>
      {emailMessage(
        messages,
        "email.platform_console_email_change_confirmation.ignore"
      )}
    </EmailMeta>
    <EmailDetail>
      {emailMessage(
        messages,
        "email.platform_console_email_change_confirmation.current_email",
        {
          current_email: data.current_email,
        }
      )}
    </EmailDetail>
    <EmailDetail>
      {emailMessage(
        messages,
        "email.platform_console_email_change_confirmation.new_email",
        {
          new_email: data.new_email,
        }
      )}
    </EmailDetail>
    <EmailFallbackLink href={data.confirm_url}>
      {emailMessage(
        messages,
        "email.platform_console_email_change_confirmation.fallback_link"
      )}
    </EmailFallbackLink>
  </EmailLayout>
);
