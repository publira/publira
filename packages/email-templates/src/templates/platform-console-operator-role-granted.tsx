import type { Locale } from "@publira/i18n";
import type { JSX } from "react";
import { z } from "zod";

import { EmailButton } from "../button";
import { EmailLayout } from "../layout";
import { emailMessage } from "../messages";
import type { Messages } from "../messages";
import { EmailBody, EmailFallbackLink, EmailHeading, EmailMeta } from "../text";
import { consoleNameField, httpUrlField, platformConsoleBrand } from "./fields";

export const platformConsoleOperatorRoleGrantedDataSchema: z.ZodObject<
  {
    console_name: z.ZodDefault<z.ZodString>;
    sign_in_url: z.ZodString;
  },
  z.core.$strip
> = z.object({
  console_name: consoleNameField(),
  sign_in_url: httpUrlField("sign_in_url"),
});

export type PlatformConsoleOperatorRoleGrantedData = z.output<
  typeof platformConsoleOperatorRoleGrantedDataSchema
>;

export interface PlatformConsoleOperatorRoleGrantedEmailProps {
  data: PlatformConsoleOperatorRoleGrantedData;
  locale: Locale;
  messages: Messages;
}

export const platformConsoleOperatorRoleGrantedPreview = (
  data: PlatformConsoleOperatorRoleGrantedData,
  messages: Messages
): string =>
  emailMessage(
    messages,
    "email.platform_console_operator_role_granted.preview",
    { console_name: data.console_name }
  );

export const PlatformConsoleOperatorRoleGrantedEmail = ({
  data,
  locale,
  messages,
}: PlatformConsoleOperatorRoleGrantedEmailProps): JSX.Element => (
  <EmailLayout
    brand={platformConsoleBrand(data, messages)}
    locale={locale}
    messages={messages}
    preview={platformConsoleOperatorRoleGrantedPreview(data, messages)}
  >
    <EmailHeading>
      {emailMessage(
        messages,
        "email.platform_console_operator_role_granted.heading",
        { console_name: data.console_name }
      )}
    </EmailHeading>
    <EmailBody>
      {emailMessage(
        messages,
        "email.platform_console_operator_role_granted.body",
        { console_name: data.console_name }
      )}
    </EmailBody>
    <EmailButton href={data.sign_in_url}>
      {emailMessage(
        messages,
        "email.platform_console_operator_role_granted.action",
        { console_name: data.console_name }
      )}
    </EmailButton>
    <EmailMeta>
      {emailMessage(
        messages,
        "email.platform_console_operator_role_granted.password_help"
      )}
    </EmailMeta>
    <EmailMeta>
      {emailMessage(
        messages,
        "email.platform_console_operator_role_granted.ignore"
      )}
    </EmailMeta>
    <EmailFallbackLink href={data.sign_in_url}>
      {emailMessage(
        messages,
        "email.platform_console_operator_role_granted.fallback_link"
      )}
    </EmailFallbackLink>
  </EmailLayout>
);
