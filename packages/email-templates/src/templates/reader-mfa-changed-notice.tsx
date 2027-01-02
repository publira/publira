import type { Locale } from "@publira/i18n";
import { formatDateTime } from "@publira/utils";
import type { JSX } from "react";
import { z } from "zod";

import { EmailButton } from "../button";
import { EmailLayout } from "../layout";
import { emailMessage } from "../messages";
import type { EmailMessageKey, Messages } from "../messages";
import {
  EmailBody,
  EmailDetail,
  EmailFallbackLink,
  EmailHeading,
  EmailMeta,
} from "../text";
import {
  displayNameField,
  emailAddressField,
  httpUrlField,
  instantField,
} from "./fields";

export const readerMfaChangedNoticeDataSchema: z.ZodObject<
  {
    change: z.ZodEnum<{
      recovery_codes_regenerated: "recovery_codes_regenerated";
      removed_by_staff: "removed_by_staff";
      totp_disabled: "totp_disabled";
      totp_enabled: "totp_enabled";
    }>;
    changed_at: z.ZodString;
    email: z.ZodString;
    settings_url: z.ZodString;
    tenant_name: z.ZodString;
  },
  z.core.$strip
> = z.object({
  change: z.enum([
    "totp_enabled",
    "totp_disabled",
    "recovery_codes_regenerated",
    "removed_by_staff",
  ]),
  changed_at: instantField("changed_at"),
  email: emailAddressField("email"),
  settings_url: httpUrlField("settings_url"),
  tenant_name: displayNameField("tenant_name"),
});

export type ReaderMfaChangedNoticeData = z.output<
  typeof readerMfaChangedNoticeDataSchema
>;

export interface ReaderMfaChangedNoticeEmailProps {
  data: ReaderMfaChangedNoticeData;
  locale: Locale;
  messages: Messages;
  timeZone: string;
}

const changeKeys = {
  recovery_codes_regenerated: {
    body: "email.reader_mfa_changed_notice.recovery_codes_regenerated.body",
    heading:
      "email.reader_mfa_changed_notice.recovery_codes_regenerated.heading",
    preview:
      "email.reader_mfa_changed_notice.recovery_codes_regenerated.preview",
  },
  removed_by_staff: {
    body: "email.reader_mfa_changed_notice.removed_by_staff.body",
    heading: "email.reader_mfa_changed_notice.removed_by_staff.heading",
    preview: "email.reader_mfa_changed_notice.removed_by_staff.preview",
  },
  totp_disabled: {
    body: "email.reader_mfa_changed_notice.totp_disabled.body",
    heading: "email.reader_mfa_changed_notice.totp_disabled.heading",
    preview: "email.reader_mfa_changed_notice.totp_disabled.preview",
  },
  totp_enabled: {
    body: "email.reader_mfa_changed_notice.totp_enabled.body",
    heading: "email.reader_mfa_changed_notice.totp_enabled.heading",
    preview: "email.reader_mfa_changed_notice.totp_enabled.preview",
  },
} as const satisfies Record<
  ReaderMfaChangedNoticeData["change"],
  Record<"body" | "heading" | "preview", EmailMessageKey>
>;

export const readerMfaChangedNoticePreview = (
  data: ReaderMfaChangedNoticeData,
  messages: Messages
): string => emailMessage(messages, changeKeys[data.change].preview);

export const ReaderMfaChangedNoticeEmail = ({
  data,
  locale,
  messages,
  timeZone,
}: ReaderMfaChangedNoticeEmailProps): JSX.Element => {
  const keys = changeKeys[data.change];
  const tenant = { tenant_name: data.tenant_name };

  return (
    <EmailLayout
      brand={data.tenant_name}
      locale={locale}
      messages={messages}
      preview={readerMfaChangedNoticePreview(data, messages)}
    >
      <EmailHeading>{emailMessage(messages, keys.heading)}</EmailHeading>
      <EmailBody>{emailMessage(messages, keys.body, tenant)}</EmailBody>
      <EmailDetail>
        {emailMessage(messages, "email.reader_mfa_changed_notice.email", {
          email: data.email,
        })}
      </EmailDetail>
      <EmailDetail>
        {emailMessage(messages, "email.reader_mfa_changed_notice.changed_at", {
          changed_at: formatDateTime(data.changed_at, { locale, timeZone }),
        })}
      </EmailDetail>
      <EmailMeta>
        {emailMessage(
          messages,
          "email.reader_mfa_changed_notice.warning",
          tenant
        )}
      </EmailMeta>
      <EmailButton href={data.settings_url}>
        {emailMessage(messages, "email.reader_mfa_changed_notice.action")}
      </EmailButton>
      <EmailFallbackLink href={data.settings_url}>
        {emailMessage(
          messages,
          "email.reader_mfa_changed_notice.fallback_link"
        )}
      </EmailFallbackLink>
    </EmailLayout>
  );
};
