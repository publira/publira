import type { PlatformMessageKey } from "#components/message";
import type {
  HourDay,
  MinuteDay,
  PlatformRateLimits,
} from "#lib/platform-policy";

import {
  MIN_ANONYMOUS_READS,
  rateLimitsFormFields,
} from "../../_lib/form-schemas";

/** One count of a limit, read and submitted as one number field. */
export interface RateLimitInput {
  /** The smallest value the server accepts; 1 when absent. */
  min?: number;
  /**
   * The form field the count is submitted as, which is also the key a
   * refusal of it comes back under.
   */
  name: string;
  value: (limits: PlatformRateLimits) => number;
  window: PlatformMessageKey;
}

/** One operation, counted per one kind of subject, over one or two windows. */
export interface RateLimitRow {
  inputs: readonly RateLimitInput[];
  scope: PlatformMessageKey;
  /**
   * Also the name a refusal of either count gives the setting, so the
   * message beside a field and the row it sits in say the same thing.
   */
  title: PlatformMessageKey;
}

export interface RateLimitGroup {
  description: PlatformMessageKey;
  /** The fragment the group is linked to from the top of the page. */
  id: string;
  rows: readonly RateLimitRow[];
  title: PlatformMessageKey;
}

type LimitOf<T> = {
  [K in keyof PlatformRateLimits]: PlatformRateLimits[K] extends T ? K : never;
}[keyof PlatformRateLimits];

interface FormField {
  name: string;
}

const perMinuteAndDay = (
  limit: LimitOf<MinuteDay>,
  perMinute: FormField,
  perDay: FormField
): readonly RateLimitInput[] => [
  {
    name: perMinute.name,
    value: (limits) => limits[limit].perMinute,
    window: "platform.policy.rate_limits.window.per_minute",
  },
  {
    name: perDay.name,
    value: (limits) => limits[limit].perDay,
    window: "platform.policy.rate_limits.window.per_day",
  },
];

const perHourAndDay = (
  limit: LimitOf<HourDay>,
  perHour: FormField,
  perDay: FormField
): readonly RateLimitInput[] => [
  {
    name: perHour.name,
    value: (limits) => limits[limit].perHour,
    window: "platform.policy.rate_limits.window.per_hour",
  },
  {
    name: perDay.name,
    value: (limits) => limits[limit].perDay,
    window: "platform.policy.rate_limits.window.per_day",
  },
];

const per10Seconds = (
  read: keyof PlatformRateLimits["anonymousReadLimits"],
  field: FormField
): readonly RateLimitInput[] => [
  {
    min: MIN_ANONYMOUS_READS[read],
    name: field.name,
    value: (limits) => limits.anonymousReadLimits[read],
    window: "platform.policy.rate_limits.window.per_10_seconds",
  },
];

/**
 * Every limit on the **Rate limits** page, grouped by what an operator is
 * looking after when they come to change one. A limit added to the policy is
 * added to the group it serves here, and the page lays it out like the rest.
 */
export const RATE_LIMIT_GROUPS: readonly RateLimitGroup[] = [
  {
    description: "platform.policy.rate_limits.group.sign_in.description",
    id: "sign-in",
    rows: [
      {
        inputs: perMinuteAndDay(
          "loginAttemptsPerAccount",
          rateLimitsFormFields.loginAttemptsPerAccountPerMinute,
          rateLimitsFormFields.loginAttemptsPerAccountPerDay
        ),
        scope: "platform.policy.rate_limits.scope.email_address",
        title: "platform.policy.rate_limits.limit.login_attempts_per_account",
      },
      {
        inputs: perHourAndDay(
          "loginAttemptsPerSource",
          rateLimitsFormFields.loginAttemptsPerSourcePerHour,
          rateLimitsFormFields.loginAttemptsPerSourcePerDay
        ),
        scope: "platform.policy.rate_limits.scope.client",
        title: "platform.policy.rate_limits.limit.login_attempts_per_source",
      },
      {
        inputs: perMinuteAndDay(
          "passwordVerification",
          rateLimitsFormFields.passwordVerificationPerMinute,
          rateLimitsFormFields.passwordVerificationPerDay
        ),
        scope: "platform.policy.rate_limits.scope.account",
        title: "platform.policy.rate_limits.limit.password_verification",
      },
      {
        inputs: perMinuteAndDay(
          "passkey",
          rateLimitsFormFields.passkeyPerMinute,
          rateLimitsFormFields.passkeyPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.passkey",
      },
      {
        inputs: perMinuteAndDay(
          "identityLink",
          rateLimitsFormFields.identityLinkPerMinute,
          rateLimitsFormFields.identityLinkPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.identity_link",
      },
      {
        inputs: perHourAndDay(
          "dataExport",
          rateLimitsFormFields.dataExportPerHour,
          rateLimitsFormFields.dataExportPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.data_export",
      },
    ],
    title: "platform.policy.rate_limits.group.sign_in.title",
  },
  {
    description:
      "platform.policy.rate_limits.group.reader_activity.description",
    id: "reader-activity",
    rows: [
      {
        inputs: perMinuteAndDay(
          "follow",
          rateLimitsFormFields.followPerMinute,
          rateLimitsFormFields.followPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.follow",
      },
      {
        inputs: perMinuteAndDay(
          "profileUpdate",
          rateLimitsFormFields.profileUpdatePerMinute,
          rateLimitsFormFields.profileUpdatePerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.profile_update",
      },
      {
        inputs: perMinuteAndDay(
          "iconChange",
          rateLimitsFormFields.iconChangePerMinute,
          rateLimitsFormFields.iconChangePerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.icon_change",
      },
      {
        inputs: perMinuteAndDay(
          "markAsRead",
          rateLimitsFormFields.markAsReadPerMinute,
          rateLimitsFormFields.markAsReadPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.mark_as_read",
      },
      {
        inputs: perMinuteAndDay(
          "readingProgress",
          rateLimitsFormFields.readingProgressPerMinute,
          rateLimitsFormFields.readingProgressPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.reading_progress",
      },
      {
        inputs: perMinuteAndDay(
          "commentWithdrawal",
          rateLimitsFormFields.commentWithdrawalPerMinute,
          rateLimitsFormFields.commentWithdrawalPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.comment_withdrawal",
      },
      {
        inputs: perMinuteAndDay(
          "legalPageAgreement",
          rateLimitsFormFields.legalPageAgreementPerMinute,
          rateLimitsFormFields.legalPageAgreementPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.legal_page_agreement",
      },
      {
        inputs: perMinuteAndDay(
          "pushDevice",
          rateLimitsFormFields.pushDevicePerMinute,
          rateLimitsFormFields.pushDevicePerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.push_device",
      },
      {
        inputs: perMinuteAndDay(
          "waitFreeTicketUse",
          rateLimitsFormFields.waitFreeTicketUsePerMinute,
          rateLimitsFormFields.waitFreeTicketUsePerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.wait_free_ticket_use",
      },
    ],
    title: "platform.policy.rate_limits.group.reader_activity.title",
  },
  {
    description: "platform.policy.rate_limits.group.purchases.description",
    id: "purchases",
    rows: [
      {
        inputs: perMinuteAndDay(
          "purchaseCheckout",
          rateLimitsFormFields.purchaseCheckoutPerMinute,
          rateLimitsFormFields.purchaseCheckoutPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.purchase_checkout",
      },
      {
        inputs: perMinuteAndDay(
          "seriesRemainderCheckout",
          rateLimitsFormFields.seriesRemainderCheckoutPerMinute,
          rateLimitsFormFields.seriesRemainderCheckoutPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.series_remainder_checkout",
      },
      {
        inputs: perMinuteAndDay(
          "subscriptionCheckout",
          rateLimitsFormFields.subscriptionCheckoutPerMinute,
          rateLimitsFormFields.subscriptionCheckoutPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.subscription_checkout",
      },
      {
        inputs: perMinuteAndDay(
          "coinPayment",
          rateLimitsFormFields.coinPaymentPerMinute,
          rateLimitsFormFields.coinPaymentPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.coin_payment",
      },
      {
        inputs: perMinuteAndDay(
          "promotionCodeAttempt",
          rateLimitsFormFields.promotionCodeAttemptPerMinute,
          rateLimitsFormFields.promotionCodeAttemptPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.promotion_code_attempt",
      },
      {
        inputs: perMinuteAndDay(
          "storePurchaseConfirmation",
          rateLimitsFormFields.storePurchaseConfirmationPerMinute,
          rateLimitsFormFields.storePurchaseConfirmationPerDay
        ),
        scope: "platform.policy.rate_limits.scope.reader",
        title: "platform.policy.rate_limits.limit.store_purchase_confirmation",
      },
      {
        inputs: perMinuteAndDay(
          "paymentWebhookPerClient",
          rateLimitsFormFields.paymentWebhookPerClientPerMinute,
          rateLimitsFormFields.paymentWebhookPerClientPerDay
        ),
        scope: "platform.policy.rate_limits.scope.client_per_tenant",
        title: "platform.policy.rate_limits.limit.payment_webhook_per_client",
      },
    ],
    title: "platform.policy.rate_limits.group.purchases.title",
  },
  {
    description: "platform.policy.rate_limits.group.email.description",
    id: "email",
    rows: [
      {
        inputs: perHourAndDay(
          "mailRequestsPerAddress",
          rateLimitsFormFields.mailPerAddressPerHour,
          rateLimitsFormFields.mailPerAddressPerDay
        ),
        scope: "platform.policy.rate_limits.scope.email_address",
        title: "platform.policy.rate_limits.limit.mail_requests_per_address",
      },
      {
        inputs: perHourAndDay(
          "mailRequestsPerSource",
          rateLimitsFormFields.mailPerSourcePerHour,
          rateLimitsFormFields.mailPerSourcePerDay
        ),
        scope: "platform.policy.rate_limits.scope.client",
        title: "platform.policy.rate_limits.limit.mail_requests_per_source",
      },
      {
        inputs: perHourAndDay(
          "inboundEmailRepliesPerMessage",
          rateLimitsFormFields.inboundEmailRepliesPerMessagePerHour,
          rateLimitsFormFields.inboundEmailRepliesPerMessagePerDay
        ),
        scope: "platform.policy.rate_limits.scope.contact_message",
        title:
          "platform.policy.rate_limits.limit.inbound_email_replies_per_message",
      },
      {
        inputs: perHourAndDay(
          "inboundEmailRepliesPerTenant",
          rateLimitsFormFields.inboundEmailRepliesPerTenantPerHour,
          rateLimitsFormFields.inboundEmailRepliesPerTenantPerDay
        ),
        scope: "platform.policy.rate_limits.scope.tenant",
        title:
          "platform.policy.rate_limits.limit.inbound_email_replies_per_tenant",
      },
    ],
    title: "platform.policy.rate_limits.group.email.title",
  },
  {
    description: "platform.policy.rate_limits.group.api.description",
    id: "api",
    rows: [
      {
        inputs: perMinuteAndDay(
          "apiKeyRequest",
          rateLimitsFormFields.apiKeyRequestPerMinute,
          rateLimitsFormFields.apiKeyRequestPerDay
        ),
        scope: "platform.policy.rate_limits.scope.api_key",
        title: "platform.policy.rate_limits.limit.api_key_request",
      },
      {
        inputs: perMinuteAndDay(
          "contentViewPerClient",
          rateLimitsFormFields.contentViewPerClientPerMinute,
          rateLimitsFormFields.contentViewPerClientPerDay
        ),
        scope: "platform.policy.rate_limits.scope.client",
        title: "platform.policy.rate_limits.limit.content_view_per_client",
      },
    ],
    title: "platform.policy.rate_limits.group.api.title",
  },
  {
    description: "platform.policy.rate_limits.group.anonymous.description",
    id: "anonymous-reads",
    rows: [
      {
        inputs: per10Seconds(
          "publicApi",
          rateLimitsFormFields.anonymousReadPublicApi
        ),
        scope: "platform.policy.rate_limits.scope.client",
        title: "platform.policy.rate_limits.limit.anonymous_read_public_api",
      },
      {
        inputs: per10Seconds(
          "search",
          rateLimitsFormFields.anonymousReadSearch
        ),
        scope: "platform.policy.rate_limits.scope.client",
        title: "platform.policy.rate_limits.limit.anonymous_read_search",
      },
      {
        inputs: per10Seconds(
          "images",
          rateLimitsFormFields.anonymousReadImages
        ),
        scope: "platform.policy.rate_limits.scope.client",
        title: "platform.policy.rate_limits.limit.anonymous_read_images",
      },
    ],
    title: "platform.policy.rate_limits.group.anonymous.title",
  },
];
