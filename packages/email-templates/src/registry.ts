import { parseLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import { isValidTimeZone } from "@publira/utils";
import { createElement } from "react";
import type { ReactElement } from "react";
import type { z } from "zod";

import type { Messages } from "./messages";
import {
  AdminConsoleEmailChangeConfirmationEmail,
  adminConsoleEmailChangeConfirmationDataSchema,
  adminConsoleEmailChangeConfirmationPreview,
} from "./templates/admin-console-email-change-confirmation";
import {
  AdminConsoleEmailChangedNoticeEmail,
  adminConsoleEmailChangedNoticeDataSchema,
  adminConsoleEmailChangedNoticePreview,
} from "./templates/admin-console-email-changed-notice";
import {
  AdminConsoleMfaChangedNoticeEmail,
  adminConsoleMfaChangedNoticeDataSchema,
  adminConsoleMfaChangedNoticePreview,
} from "./templates/admin-console-mfa-changed-notice";
import {
  AdminConsolePasswordChangedNoticeEmail,
  adminConsolePasswordChangedNoticeDataSchema,
  adminConsolePasswordChangedNoticePreview,
} from "./templates/admin-console-password-changed-notice";
import {
  AdminConsolePasswordResetEmail,
  adminConsolePasswordResetDataSchema,
  adminConsolePasswordResetPreview,
} from "./templates/admin-console-password-reset";
import {
  PlatformConsoleEmailChangeConfirmationEmail,
  platformConsoleEmailChangeConfirmationDataSchema,
  platformConsoleEmailChangeConfirmationPreview,
} from "./templates/platform-console-email-change-confirmation";
import {
  PlatformConsoleEmailChangedNoticeEmail,
  platformConsoleEmailChangedNoticeDataSchema,
  platformConsoleEmailChangedNoticePreview,
} from "./templates/platform-console-email-changed-notice";
import {
  PlatformConsoleMfaChangedNoticeEmail,
  platformConsoleMfaChangedNoticeDataSchema,
  platformConsoleMfaChangedNoticePreview,
} from "./templates/platform-console-mfa-changed-notice";
import {
  PlatformConsoleOperatorAddedEmail,
  platformConsoleOperatorAddedDataSchema,
  platformConsoleOperatorAddedPreview,
} from "./templates/platform-console-operator-added";
import {
  PlatformConsoleOperatorRoleGrantedEmail,
  platformConsoleOperatorRoleGrantedDataSchema,
  platformConsoleOperatorRoleGrantedPreview,
} from "./templates/platform-console-operator-role-granted";
import {
  PlatformConsolePasswordChangedNoticeEmail,
  platformConsolePasswordChangedNoticeDataSchema,
  platformConsolePasswordChangedNoticePreview,
} from "./templates/platform-console-password-changed-notice";
import {
  PlatformConsolePasswordResetEmail,
  platformConsolePasswordResetDataSchema,
  platformConsolePasswordResetPreview,
} from "./templates/platform-console-password-reset";
import {
  PurchaseReceiptEmail,
  purchaseReceiptDataSchema,
  purchaseReceiptPreview,
} from "./templates/purchase-receipt";
import {
  PurchaseRefundNoticeEmail,
  purchaseRefundNoticeDataSchema,
  purchaseRefundNoticePreview,
} from "./templates/purchase-refund-notice";
import {
  ReaderAnnouncementPostedEmail,
  readerAnnouncementPostedDataSchema,
  readerAnnouncementPostedPreview,
} from "./templates/reader-announcement-posted";
import {
  ReaderCommentApprovedEmail,
  readerCommentApprovedDataSchema,
  readerCommentApprovedPreview,
} from "./templates/reader-comment-approved";
import {
  ReaderContactMessageReceivedEmail,
  readerContactMessageReceivedDataSchema,
  readerContactMessageReceivedPreview,
} from "./templates/reader-contact-message-received";
import {
  ReaderDataExportReadyEmail,
  readerDataExportReadyDataSchema,
  readerDataExportReadyPreview,
} from "./templates/reader-data-export-ready";
import {
  ReaderEmailChangeConfirmationEmail,
  readerEmailChangeConfirmationDataSchema,
  readerEmailChangeConfirmationPreview,
} from "./templates/reader-email-change-confirmation";
import {
  ReaderEmailChangedNoticeEmail,
  readerEmailChangedNoticeDataSchema,
  readerEmailChangedNoticePreview,
} from "./templates/reader-email-changed-notice";
import {
  ReaderEmailVerificationEmail,
  readerEmailVerificationDataSchema,
  readerEmailVerificationPreview,
} from "./templates/reader-email-verification";
import {
  ReaderEpisodePublishedEmail,
  readerEpisodePublishedDataSchema,
  readerEpisodePublishedPreview,
} from "./templates/reader-episode-published";
import {
  ReaderMfaChangedNoticeEmail,
  readerMfaChangedNoticeDataSchema,
  readerMfaChangedNoticePreview,
} from "./templates/reader-mfa-changed-notice";
import {
  ReaderPasswordChangedNoticeEmail,
  readerPasswordChangedNoticeDataSchema,
  readerPasswordChangedNoticePreview,
} from "./templates/reader-password-changed-notice";
import {
  ReaderPasswordResetEmail,
  readerPasswordResetDataSchema,
  readerPasswordResetPreview,
} from "./templates/reader-password-reset";
import {
  ReaderSignInMethodChangedNoticeEmail,
  readerSignInMethodChangedNoticeDataSchema,
  readerSignInMethodChangedNoticePreview,
} from "./templates/reader-sign-in-method-changed-notice";
import {
  ReaderSignupAttemptNoticeEmail,
  readerSignupAttemptNoticeDataSchema,
  readerSignupAttemptNoticePreview,
} from "./templates/reader-signup-attempt-notice";
import {
  StaffContactMessageNoticeEmail,
  staffContactMessageNoticeDataSchema,
  staffContactMessageNoticePreview,
} from "./templates/staff-contact-message-notice";
import {
  StaffContactReplyEmail,
  staffContactReplyDataSchema,
  staffContactReplyPreview,
} from "./templates/staff-contact-reply";
import {
  StaffEpisodeReviewReturnedEmail,
  staffEpisodeReviewReturnedDataSchema,
  staffEpisodeReviewReturnedPreview,
} from "./templates/staff-episode-review-returned";
import {
  SubscriptionEndedEmail,
  subscriptionEndedDataSchema,
  subscriptionEndedPreview,
} from "./templates/subscription-ended";
import { subscriptionPaymentDataSchema } from "./templates/subscription-payment";
import {
  SubscriptionPaymentFailedEmail,
  subscriptionPaymentFailedDataSchema,
  subscriptionPaymentFailedPreview,
} from "./templates/subscription-payment-failed";
import {
  SubscriptionRenewedEmail,
  subscriptionRenewedPreview,
} from "./templates/subscription-renewed";
import {
  SubscriptionStartedEmail,
  subscriptionStartedPreview,
} from "./templates/subscription-started";
import {
  TenantAdminInvitationEmail,
  tenantAdminInvitationDataSchema,
  tenantAdminInvitationPreview,
} from "./templates/tenant-admin-invitation";

export const TEMPLATE_IDS = [
  "tenant_admin_invitation",
  "reader_email_verification",
  "reader_email_change_confirmation",
  "reader_email_changed_notice",
  "reader_password_reset",
  "reader_password_changed_notice",
  "reader_sign_in_method_changed_notice",
  "reader_mfa_changed_notice",
  "reader_signup_attempt_notice",
  "admin_console_email_change_confirmation",
  "admin_console_email_changed_notice",
  "admin_console_mfa_changed_notice",
  "admin_console_password_changed_notice",
  "admin_console_password_reset",
  "platform_console_email_change_confirmation",
  "platform_console_email_changed_notice",
  "platform_console_mfa_changed_notice",
  "platform_console_operator_added",
  "platform_console_operator_role_granted",
  "platform_console_password_changed_notice",
  "platform_console_password_reset",
  "staff_contact_message_notice",
  "staff_contact_reply",
  "reader_contact_message_received",
  "staff_episode_review_returned",
  "purchase_receipt",
  "purchase_refund_notice",
  "subscription_started",
  "subscription_renewed",
  "subscription_payment_failed",
  "subscription_ended",
  "reader_episode_published",
  "reader_announcement_posted",
  "reader_comment_approved",
  "reader_data_export_ready",
] as const;

export type TemplateId = (typeof TEMPLATE_IDS)[number];

const TEMPLATE_ID_SET: ReadonlySet<string> = new Set(TEMPLATE_IDS);

export const isTemplateId = (value: unknown): value is TemplateId =>
  typeof value === "string" && TEMPLATE_ID_SET.has(value);

export interface ResolveEmailInput {
  data: unknown;
  locale: string;
  messages: Messages;
  template: string;
  timeZone: string;
}

export interface ResolveEmailFailure {
  message: string;
  ok: false;
  reason: "invalid_data" | "unknown_template" | "unsupported_locale";
}

export interface ResolveEmailSuccess {
  element: ReactElement;
  locale: Locale;
  ok: true;
  preview: string;
  template: TemplateId;
  timeZone: string;
}

export type ResolveEmailResult = ResolveEmailFailure | ResolveEmailSuccess;

const firstIssueMessage = (error: z.ZodError): string =>
  error.issues[0]?.message ?? "invalid template data";

interface TemplateContext<TData> {
  data: TData;
  locale: Locale;
  messages: Messages;
  timeZone: string;
}

interface TemplateDefinition<TData> {
  element: (context: TemplateContext<TData>) => ReactElement;
  preview: (data: TData, messages: Messages) => string;
  schema: z.ZodType<TData>;
}

type TemplateResolver = (
  context: TemplateContext<unknown>
) =>
  | ResolveEmailFailure
  | Omit<ResolveEmailSuccess, "locale" | "template" | "timeZone">;

/**
 * Bind one template's schema to what a caller gets out of it. The generic is
 * what keeps a template's `data` type flowing into its own preview and
 * component, so the table below can hold templates whose `data` shapes have
 * nothing in common.
 */
const defineTemplate =
  <TData>(definition: TemplateDefinition<TData>): TemplateResolver =>
  (context) => {
    const parsed = definition.schema.safeParse(context.data);

    if (!parsed.success) {
      return {
        message: firstIssueMessage(parsed.error),
        ok: false,
        reason: "invalid_data",
      };
    }

    const { data } = parsed;

    return {
      element: definition.element({ ...context, data }),
      ok: true,
      preview: definition.preview(data, context.messages),
    };
  };

const TEMPLATES: Record<TemplateId, TemplateResolver> = {
  admin_console_email_change_confirmation: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(AdminConsoleEmailChangeConfirmationEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: adminConsoleEmailChangeConfirmationPreview,
    schema: adminConsoleEmailChangeConfirmationDataSchema,
  }),
  admin_console_email_changed_notice: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(AdminConsoleEmailChangedNoticeEmail, {
        data,
        locale,
        messages,
      }),
    preview: adminConsoleEmailChangedNoticePreview,
    schema: adminConsoleEmailChangedNoticeDataSchema,
  }),
  admin_console_mfa_changed_notice: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(AdminConsoleMfaChangedNoticeEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: adminConsoleMfaChangedNoticePreview,
    schema: adminConsoleMfaChangedNoticeDataSchema,
  }),
  admin_console_password_changed_notice: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(AdminConsolePasswordChangedNoticeEmail, {
        data,
        locale,
        messages,
      }),
    preview: adminConsolePasswordChangedNoticePreview,
    schema: adminConsolePasswordChangedNoticeDataSchema,
  }),
  admin_console_password_reset: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(AdminConsolePasswordResetEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: adminConsolePasswordResetPreview,
    schema: adminConsolePasswordResetDataSchema,
  }),
  platform_console_email_change_confirmation: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(PlatformConsoleEmailChangeConfirmationEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: platformConsoleEmailChangeConfirmationPreview,
    schema: platformConsoleEmailChangeConfirmationDataSchema,
  }),
  platform_console_email_changed_notice: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(PlatformConsoleEmailChangedNoticeEmail, {
        data,
        locale,
        messages,
      }),
    preview: platformConsoleEmailChangedNoticePreview,
    schema: platformConsoleEmailChangedNoticeDataSchema,
  }),
  platform_console_mfa_changed_notice: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(PlatformConsoleMfaChangedNoticeEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: platformConsoleMfaChangedNoticePreview,
    schema: platformConsoleMfaChangedNoticeDataSchema,
  }),
  platform_console_operator_added: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(PlatformConsoleOperatorAddedEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: platformConsoleOperatorAddedPreview,
    schema: platformConsoleOperatorAddedDataSchema,
  }),
  platform_console_operator_role_granted: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(PlatformConsoleOperatorRoleGrantedEmail, {
        data,
        locale,
        messages,
      }),
    preview: platformConsoleOperatorRoleGrantedPreview,
    schema: platformConsoleOperatorRoleGrantedDataSchema,
  }),
  platform_console_password_changed_notice: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(PlatformConsolePasswordChangedNoticeEmail, {
        data,
        locale,
        messages,
      }),
    preview: platformConsolePasswordChangedNoticePreview,
    schema: platformConsolePasswordChangedNoticeDataSchema,
  }),
  platform_console_password_reset: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(PlatformConsolePasswordResetEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: platformConsolePasswordResetPreview,
    schema: platformConsolePasswordResetDataSchema,
  }),
  purchase_receipt: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(PurchaseReceiptEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: purchaseReceiptPreview,
    schema: purchaseReceiptDataSchema,
  }),
  purchase_refund_notice: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(PurchaseRefundNoticeEmail, { data, locale, messages }),
    preview: purchaseRefundNoticePreview,
    schema: purchaseRefundNoticeDataSchema,
  }),
  reader_announcement_posted: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(ReaderAnnouncementPostedEmail, { data, locale, messages }),
    preview: readerAnnouncementPostedPreview,
    schema: readerAnnouncementPostedDataSchema,
  }),
  reader_comment_approved: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(ReaderCommentApprovedEmail, { data, locale, messages }),
    preview: readerCommentApprovedPreview,
    schema: readerCommentApprovedDataSchema,
  }),
  reader_contact_message_received: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(ReaderContactMessageReceivedEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: readerContactMessageReceivedPreview,
    schema: readerContactMessageReceivedDataSchema,
  }),
  reader_data_export_ready: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(ReaderDataExportReadyEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: readerDataExportReadyPreview,
    schema: readerDataExportReadyDataSchema,
  }),
  reader_email_change_confirmation: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(ReaderEmailChangeConfirmationEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: readerEmailChangeConfirmationPreview,
    schema: readerEmailChangeConfirmationDataSchema,
  }),
  reader_email_changed_notice: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(ReaderEmailChangedNoticeEmail, { data, locale, messages }),
    preview: readerEmailChangedNoticePreview,
    schema: readerEmailChangedNoticeDataSchema,
  }),
  reader_email_verification: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(ReaderEmailVerificationEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: readerEmailVerificationPreview,
    schema: readerEmailVerificationDataSchema,
  }),
  reader_episode_published: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(ReaderEpisodePublishedEmail, { data, locale, messages }),
    preview: readerEpisodePublishedPreview,
    schema: readerEpisodePublishedDataSchema,
  }),
  reader_mfa_changed_notice: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(ReaderMfaChangedNoticeEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: readerMfaChangedNoticePreview,
    schema: readerMfaChangedNoticeDataSchema,
  }),
  reader_password_changed_notice: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(ReaderPasswordChangedNoticeEmail, {
        data,
        locale,
        messages,
      }),
    preview: readerPasswordChangedNoticePreview,
    schema: readerPasswordChangedNoticeDataSchema,
  }),
  reader_password_reset: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(ReaderPasswordResetEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: readerPasswordResetPreview,
    schema: readerPasswordResetDataSchema,
  }),
  reader_sign_in_method_changed_notice: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(ReaderSignInMethodChangedNoticeEmail, {
        data,
        locale,
        messages,
      }),
    preview: readerSignInMethodChangedNoticePreview,
    schema: readerSignInMethodChangedNoticeDataSchema,
  }),
  reader_signup_attempt_notice: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(ReaderSignupAttemptNoticeEmail, {
        data,
        locale,
        messages,
      }),
    preview: readerSignupAttemptNoticePreview,
    schema: readerSignupAttemptNoticeDataSchema,
  }),
  staff_contact_message_notice: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(StaffContactMessageNoticeEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: staffContactMessageNoticePreview,
    schema: staffContactMessageNoticeDataSchema,
  }),
  staff_contact_reply: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(StaffContactReplyEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: staffContactReplyPreview,
    schema: staffContactReplyDataSchema,
  }),
  staff_episode_review_returned: defineTemplate({
    element: ({ data, locale, messages }) =>
      createElement(StaffEpisodeReviewReturnedEmail, {
        data,
        locale,
        messages,
      }),
    preview: staffEpisodeReviewReturnedPreview,
    schema: staffEpisodeReviewReturnedDataSchema,
  }),
  subscription_ended: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(SubscriptionEndedEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: subscriptionEndedPreview,
    schema: subscriptionEndedDataSchema,
  }),
  subscription_payment_failed: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(SubscriptionPaymentFailedEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: subscriptionPaymentFailedPreview,
    schema: subscriptionPaymentFailedDataSchema,
  }),
  subscription_renewed: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(SubscriptionRenewedEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: subscriptionRenewedPreview,
    schema: subscriptionPaymentDataSchema,
  }),
  subscription_started: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(SubscriptionStartedEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: subscriptionStartedPreview,
    schema: subscriptionPaymentDataSchema,
  }),
  tenant_admin_invitation: defineTemplate({
    element: ({ data, locale, messages, timeZone }) =>
      createElement(TenantAdminInvitationEmail, {
        data,
        locale,
        messages,
        timeZone,
      }),
    preview: tenantAdminInvitationPreview,
    schema: tenantAdminInvitationDataSchema,
  }),
};

export const resolveEmail = (input: ResolveEmailInput): ResolveEmailResult => {
  if (!isTemplateId(input.template)) {
    return {
      message: `unknown template: ${input.template}`,
      ok: false,
      reason: "unknown_template",
    };
  }

  // `isValidTimeZone` checks the trimmed value, as `tenanttz` on the server
  // stores it, so the template has to be given that same value: a padded zone
  // that passed the check would otherwise throw from `Intl.DateTimeFormat`.
  const timeZone = input.timeZone.trim();

  if (!isValidTimeZone(timeZone)) {
    return {
      message: "time_zone must be an IANA time zone",
      ok: false,
      reason: "invalid_data",
    };
  }

  const locale = parseLocale(input.locale);

  if (locale === undefined) {
    return {
      message: `unsupported locale: ${input.locale}`,
      ok: false,
      reason: "unsupported_locale",
    };
  }

  const { messages, template } = input;

  const resolved = TEMPLATES[template]({
    data: input.data,
    locale,
    messages,
    timeZone,
  });

  if (!resolved.ok) {
    return resolved;
  }

  return {
    element: resolved.element,
    ok: true,
    preview: resolved.preview,
    locale,
    template,
    timeZone,
  };
};
