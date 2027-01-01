import type { Locale } from "@publira/i18n";
import { z } from "zod";

import {
  boundedIntFormSchema,
  optionalTrimmedString,
  revisionFormSchema,
} from "#lib/form-schemas";
import { getMessagesFor } from "#lib/messages";

/**
 * The largest limit the API can carry (`int32`). The server sets no lower
 * ceiling of its own, and neither does the form.
 */
const MAX_LIMIT = 2_147_483_647;

/** Mirrors `platformpolicy.MaxDuplicateCommentWindow` (one week). */
const MAX_DUPLICATE_COMMENT_WINDOW_MINUTES = 10_080;

/**
 * Mirrors `platformpolicy.MaxDisposableEmailDomainsURLLength`, which Go counts
 * in UTF-8 bytes rather than in the UTF-16 units a JavaScript string has.
 */
const MAX_LIST_URL_BYTES = 2048;

/**
 * The scheme and the start of the host, spelled out. The WHATWG parser behind
 * `URL` also reads `https:host/path` and `https:///host/path` as having a host,
 * where Go's `net/url` finds none, so the raw value is checked rather than the
 * normalized one.
 */
const LIST_URL_START_RE = /^https?:\/\/[^/?#]/iu;

/** A `%` that starts no escape, which `net/url` refuses and WHATWG keeps. */
const BROKEN_ESCAPE_RE = /%(?![0-9a-f]{2})/iu;

/** Mirrors `platformpolicy.validateListURL`: empty, or http(s) with a host. */
const isListUrl = (value: string): boolean =>
  value === "" ||
  (LIST_URL_START_RE.test(value) &&
    !BROKEN_ESCAPE_RE.test(value) &&
    URL.canParse(value) &&
    new URL(value).host !== "");

const fitsListUrlBytes = (value: string): boolean =>
  new TextEncoder().encode(value).length <= MAX_LIST_URL_BYTES;

/**
 * Mirrors `platformpolicy.EdgeReadLimits()`: what the sample edge
 * configurations admit from one client in 10 seconds, which is the least an
 * anonymous read limit may be.
 */
export const MIN_ANONYMOUS_READS = {
  images: 1200,
  publicApi: 320,
  search: 40,
} as const;

/** Mirrors `retention.MaxDays`. */
const MAX_RETENTION_DAYS = 36_500;

/** Mirrors `retention.MinContentEventDays`. */
export const MIN_CONTENT_EVENT_DAYS = 30;

/** Builds the schema of one limit, which its refusals name by `setting`. */
const limitSchemaFor = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  return (setting: string) =>
    boundedIntFormSchema(
      t("platform.policy.validation.limit_invalid", { setting }),
      {
        max: MAX_LIMIT,
        maxMessage: t("platform.policy.validation.limit_too_large", {
          setting,
        }),
        min: 1,
      }
    );
};

interface WindowPair<K extends string> {
  day: K;
  message: string;
  short: K;
}

/**
 * The server refuses a daily limit below its shorter window, because such a
 * burst rule can never bind. The check is repeated here so the operator hears
 * which setting it is.
 */
const refineWindowPairs =
  <K extends string>(pairs: WindowPair<K>[]) =>
  (value: Record<K, number>, ctx: z.RefinementCtx) => {
    for (const { day, message, short } of pairs) {
      if (value[day] < value[short]) {
        ctx.addIssue({ message, code: "custom", path: [day] });
      }
    }
  };

export const securitySettingsFormFields = {
  disposableEmailDomainsUrl: {
    kind: "value",
    name: "disposable_email_domains_url",
  },
  mfaRequiredForPlatformOperator: {
    kind: "value",
    name: "mfa_required_for_platform_operator",
  },
  mfaRequiredForTenantAdmin: {
    kind: "value",
    name: "mfa_required_for_tenant_admin",
  },
  revision: { kind: "value", name: "revision" },
  tenantCoinsAllowed: {
    kind: "value",
    name: "tenant_coins_allowed",
  },
} as const;

export const securitySettingsFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const listUrlInvalid = t(
    "platform.policy.security.validation.disposable_email_domains_url_invalid"
  );

  return z.object({
    disposableEmailDomainsUrl: optionalTrimmedString(
      MAX_LIST_URL_BYTES,
      listUrlInvalid
    )
      .refine(fitsListUrlBytes, listUrlInvalid)
      .refine(isListUrl, listUrlInvalid),
    mfaRequiredForPlatformOperator: z.preprocess(
      (value) => value === "on",
      z.boolean()
    ),
    mfaRequiredForTenantAdmin: z.preprocess(
      (value) => value === "on",
      z.boolean()
    ),
    revision: revisionFormSchema(
      t("platform.policy.validation.revision_invalid")
    ),
    tenantCoinsAllowed: z.preprocess((value) => value === "on", z.boolean()),
  });
};

export const rateLimitsFormFields = {
  anonymousReadImages: {
    kind: "value",
    name: "anonymous_read_images_per_10_seconds",
  },
  anonymousReadPublicApi: {
    kind: "value",
    name: "anonymous_read_public_api_per_10_seconds",
  },
  anonymousReadSearch: {
    kind: "value",
    name: "anonymous_read_search_per_10_seconds",
  },
  apiKeyRequestPerDay: {
    kind: "value",
    name: "api_key_request_per_day",
  },
  apiKeyRequestPerMinute: {
    kind: "value",
    name: "api_key_request_per_minute",
  },
  coinPaymentPerDay: {
    kind: "value",
    name: "coin_payment_per_day",
  },
  coinPaymentPerMinute: {
    kind: "value",
    name: "coin_payment_per_minute",
  },
  commentWithdrawalPerDay: {
    kind: "value",
    name: "comment_withdrawal_per_day",
  },
  commentWithdrawalPerMinute: {
    kind: "value",
    name: "comment_withdrawal_per_minute",
  },
  contentViewPerClientPerDay: {
    kind: "value",
    name: "content_view_per_client_per_day",
  },
  contentViewPerClientPerMinute: {
    kind: "value",
    name: "content_view_per_client_per_minute",
  },
  dataExportPerDay: {
    kind: "value",
    name: "data_export_per_day",
  },
  dataExportPerHour: {
    kind: "value",
    name: "data_export_per_hour",
  },
  followPerDay: {
    kind: "value",
    name: "follow_per_day",
  },
  followPerMinute: {
    kind: "value",
    name: "follow_per_minute",
  },
  iconChangePerDay: {
    kind: "value",
    name: "icon_change_per_day",
  },
  iconChangePerMinute: {
    kind: "value",
    name: "icon_change_per_minute",
  },
  identityLinkPerDay: {
    kind: "value",
    name: "identity_link_per_day",
  },
  identityLinkPerMinute: {
    kind: "value",
    name: "identity_link_per_minute",
  },
  inboundEmailRepliesPerMessagePerDay: {
    kind: "value",
    name: "inbound_email_replies_per_message_per_day",
  },
  inboundEmailRepliesPerMessagePerHour: {
    kind: "value",
    name: "inbound_email_replies_per_message_per_hour",
  },
  inboundEmailRepliesPerTenantPerDay: {
    kind: "value",
    name: "inbound_email_replies_per_tenant_per_day",
  },
  inboundEmailRepliesPerTenantPerHour: {
    kind: "value",
    name: "inbound_email_replies_per_tenant_per_hour",
  },
  legalPageAgreementPerDay: {
    kind: "value",
    name: "legal_page_agreement_per_day",
  },
  legalPageAgreementPerMinute: {
    kind: "value",
    name: "legal_page_agreement_per_minute",
  },
  loginAttemptsPerAccountPerDay: {
    kind: "value",
    name: "login_attempts_per_account_per_day",
  },
  loginAttemptsPerAccountPerMinute: {
    kind: "value",
    name: "login_attempts_per_account_per_minute",
  },
  loginAttemptsPerSourcePerDay: {
    kind: "value",
    name: "login_attempts_per_source_per_day",
  },
  loginAttemptsPerSourcePerHour: {
    kind: "value",
    name: "login_attempts_per_source_per_hour",
  },
  mailPerAddressPerDay: {
    kind: "value",
    name: "mail_requests_per_address_per_day",
  },
  mailPerAddressPerHour: {
    kind: "value",
    name: "mail_requests_per_address_per_hour",
  },
  mailPerSourcePerDay: {
    kind: "value",
    name: "mail_requests_per_source_per_day",
  },
  mailPerSourcePerHour: {
    kind: "value",
    name: "mail_requests_per_source_per_hour",
  },
  markAsReadPerDay: {
    kind: "value",
    name: "mark_as_read_per_day",
  },
  markAsReadPerMinute: {
    kind: "value",
    name: "mark_as_read_per_minute",
  },
  passkeyPerDay: {
    kind: "value",
    name: "passkey_per_day",
  },
  passkeyPerMinute: {
    kind: "value",
    name: "passkey_per_minute",
  },
  passwordVerificationPerDay: {
    kind: "value",
    name: "password_verification_per_day",
  },
  passwordVerificationPerMinute: {
    kind: "value",
    name: "password_verification_per_minute",
  },
  paymentWebhookPerClientPerDay: {
    kind: "value",
    name: "payment_webhook_per_client_per_day",
  },
  paymentWebhookPerClientPerMinute: {
    kind: "value",
    name: "payment_webhook_per_client_per_minute",
  },
  profileUpdatePerDay: {
    kind: "value",
    name: "profile_update_per_day",
  },
  profileUpdatePerMinute: {
    kind: "value",
    name: "profile_update_per_minute",
  },
  promotionCodeAttemptPerDay: {
    kind: "value",
    name: "promotion_code_attempt_per_day",
  },
  promotionCodeAttemptPerMinute: {
    kind: "value",
    name: "promotion_code_attempt_per_minute",
  },
  purchaseCheckoutPerDay: {
    kind: "value",
    name: "purchase_checkout_per_day",
  },
  purchaseCheckoutPerMinute: {
    kind: "value",
    name: "purchase_checkout_per_minute",
  },
  pushDevicePerDay: {
    kind: "value",
    name: "push_device_per_day",
  },
  pushDevicePerMinute: {
    kind: "value",
    name: "push_device_per_minute",
  },
  readingProgressPerDay: {
    kind: "value",
    name: "reading_progress_per_day",
  },
  readingProgressPerMinute: {
    kind: "value",
    name: "reading_progress_per_minute",
  },
  revision: { kind: "value", name: "revision" },
  seriesRemainderCheckoutPerDay: {
    kind: "value",
    name: "series_remainder_checkout_per_day",
  },
  seriesRemainderCheckoutPerMinute: {
    kind: "value",
    name: "series_remainder_checkout_per_minute",
  },
  storePurchaseConfirmationPerDay: {
    kind: "value",
    name: "store_purchase_confirmation_per_day",
  },
  storePurchaseConfirmationPerMinute: {
    kind: "value",
    name: "store_purchase_confirmation_per_minute",
  },
  subscriptionCheckoutPerDay: {
    kind: "value",
    name: "subscription_checkout_per_day",
  },
  subscriptionCheckoutPerMinute: {
    kind: "value",
    name: "subscription_checkout_per_minute",
  },
  waitFreeTicketUsePerDay: {
    kind: "value",
    name: "wait_free_ticket_use_per_day",
  },
  waitFreeTicketUsePerMinute: {
    kind: "value",
    name: "wait_free_ticket_use_per_minute",
  },
} as const;

export const rateLimitsFormSchema = async (locale: Locale) => {
  const [t, limitSchema] = await Promise.all([
    getMessagesFor(locale),
    limitSchemaFor(locale),
  ]);

  const anonymousReadSchema = (setting: string, min: number) =>
    boundedIntFormSchema(
      t("platform.policy.rate_limits.validation.anonymous_read_invalid", {
        min,
        setting,
      }),
      {
        max: MAX_LIMIT,
        maxMessage: t("platform.policy.validation.limit_too_large", {
          setting,
        }),
        min,
      }
    );

  const password = t("platform.policy.rate_limits.limit.password_verification");

  const perAddress = t(
    "platform.policy.rate_limits.limit.mail_requests_per_address"
  );

  const perSource = t(
    "platform.policy.rate_limits.limit.mail_requests_per_source"
  );

  const storePurchase = t(
    "platform.policy.rate_limits.limit.store_purchase_confirmation"
  );

  const waitFreeTicketUse = t(
    "platform.policy.rate_limits.limit.wait_free_ticket_use"
  );

  const loginPerAccount = t(
    "platform.policy.rate_limits.limit.login_attempts_per_account"
  );

  const loginPerSource = t(
    "platform.policy.rate_limits.limit.login_attempts_per_source"
  );

  const legalPageAgreement = t(
    "platform.policy.rate_limits.limit.legal_page_agreement"
  );

  const identityLink = t("platform.policy.rate_limits.limit.identity_link");

  const iconChange = t("platform.policy.rate_limits.limit.icon_change");

  const passkey = t("platform.policy.rate_limits.limit.passkey");

  const pushDevice = t("platform.policy.rate_limits.limit.push_device");

  const follow = t("platform.policy.rate_limits.limit.follow");

  const profileUpdate = t("platform.policy.rate_limits.limit.profile_update");

  const markAsRead = t("platform.policy.rate_limits.limit.mark_as_read");

  const readingProgress = t(
    "platform.policy.rate_limits.limit.reading_progress"
  );

  const commentWithdrawal = t(
    "platform.policy.rate_limits.limit.comment_withdrawal"
  );

  const seriesRemainderCheckout = t(
    "platform.policy.rate_limits.limit.series_remainder_checkout"
  );

  const subscriptionCheckout = t(
    "platform.policy.rate_limits.limit.subscription_checkout"
  );

  const coinPayment = t("platform.policy.rate_limits.limit.coin_payment");

  const purchaseCheckout = t(
    "platform.policy.rate_limits.limit.purchase_checkout"
  );

  const promotionCodeAttempt = t(
    "platform.policy.rate_limits.limit.promotion_code_attempt"
  );

  const dataExport = t("platform.policy.rate_limits.limit.data_export");

  const contentViewPerClient = t(
    "platform.policy.rate_limits.limit.content_view_per_client"
  );

  const paymentWebhookPerClient = t(
    "platform.policy.rate_limits.limit.payment_webhook_per_client"
  );

  const inboundEmailRepliesPerMessage = t(
    "platform.policy.rate_limits.limit.inbound_email_replies_per_message"
  );

  const inboundEmailRepliesPerTenant = t(
    "platform.policy.rate_limits.limit.inbound_email_replies_per_tenant"
  );

  const apiKeyRequest = t("platform.policy.rate_limits.limit.api_key_request");

  return z
    .object({
      anonymousReadImages: anonymousReadSchema(
        t("platform.policy.rate_limits.limit.anonymous_read_images"),
        MIN_ANONYMOUS_READS.images
      ),
      anonymousReadPublicApi: anonymousReadSchema(
        t("platform.policy.rate_limits.limit.anonymous_read_public_api"),
        MIN_ANONYMOUS_READS.publicApi
      ),
      anonymousReadSearch: anonymousReadSchema(
        t("platform.policy.rate_limits.limit.anonymous_read_search"),
        MIN_ANONYMOUS_READS.search
      ),
      apiKeyRequestPerDay: limitSchema(apiKeyRequest),
      apiKeyRequestPerMinute: limitSchema(apiKeyRequest),
      coinPaymentPerDay: limitSchema(coinPayment),
      coinPaymentPerMinute: limitSchema(coinPayment),
      commentWithdrawalPerDay: limitSchema(commentWithdrawal),
      commentWithdrawalPerMinute: limitSchema(commentWithdrawal),
      contentViewPerClientPerDay: limitSchema(contentViewPerClient),
      contentViewPerClientPerMinute: limitSchema(contentViewPerClient),
      dataExportPerDay: limitSchema(dataExport),
      dataExportPerHour: limitSchema(dataExport),
      followPerDay: limitSchema(follow),
      followPerMinute: limitSchema(follow),
      iconChangePerDay: limitSchema(iconChange),
      iconChangePerMinute: limitSchema(iconChange),
      identityLinkPerDay: limitSchema(identityLink),
      identityLinkPerMinute: limitSchema(identityLink),
      inboundEmailRepliesPerMessagePerDay: limitSchema(
        inboundEmailRepliesPerMessage
      ),
      inboundEmailRepliesPerMessagePerHour: limitSchema(
        inboundEmailRepliesPerMessage
      ),
      inboundEmailRepliesPerTenantPerDay: limitSchema(
        inboundEmailRepliesPerTenant
      ),
      inboundEmailRepliesPerTenantPerHour: limitSchema(
        inboundEmailRepliesPerTenant
      ),
      legalPageAgreementPerDay: limitSchema(legalPageAgreement),
      legalPageAgreementPerMinute: limitSchema(legalPageAgreement),
      loginAttemptsPerAccountPerDay: limitSchema(loginPerAccount),
      loginAttemptsPerAccountPerMinute: limitSchema(loginPerAccount),
      loginAttemptsPerSourcePerDay: limitSchema(loginPerSource),
      loginAttemptsPerSourcePerHour: limitSchema(loginPerSource),
      mailPerAddressPerDay: limitSchema(perAddress),
      mailPerAddressPerHour: limitSchema(perAddress),
      mailPerSourcePerDay: limitSchema(perSource),
      mailPerSourcePerHour: limitSchema(perSource),
      markAsReadPerDay: limitSchema(markAsRead),
      markAsReadPerMinute: limitSchema(markAsRead),
      passkeyPerDay: limitSchema(passkey),
      passkeyPerMinute: limitSchema(passkey),
      passwordVerificationPerDay: limitSchema(password),
      passwordVerificationPerMinute: limitSchema(password),
      paymentWebhookPerClientPerDay: limitSchema(paymentWebhookPerClient),
      paymentWebhookPerClientPerMinute: limitSchema(paymentWebhookPerClient),
      profileUpdatePerDay: limitSchema(profileUpdate),
      profileUpdatePerMinute: limitSchema(profileUpdate),
      promotionCodeAttemptPerDay: limitSchema(promotionCodeAttempt),
      promotionCodeAttemptPerMinute: limitSchema(promotionCodeAttempt),
      purchaseCheckoutPerDay: limitSchema(purchaseCheckout),
      purchaseCheckoutPerMinute: limitSchema(purchaseCheckout),
      pushDevicePerDay: limitSchema(pushDevice),
      pushDevicePerMinute: limitSchema(pushDevice),
      readingProgressPerDay: limitSchema(readingProgress),
      readingProgressPerMinute: limitSchema(readingProgress),
      revision: revisionFormSchema(
        t("platform.policy.validation.revision_invalid")
      ),
      seriesRemainderCheckoutPerDay: limitSchema(seriesRemainderCheckout),
      seriesRemainderCheckoutPerMinute: limitSchema(seriesRemainderCheckout),
      storePurchaseConfirmationPerDay: limitSchema(storePurchase),
      storePurchaseConfirmationPerMinute: limitSchema(storePurchase),
      subscriptionCheckoutPerDay: limitSchema(subscriptionCheckout),
      subscriptionCheckoutPerMinute: limitSchema(subscriptionCheckout),
      waitFreeTicketUsePerDay: limitSchema(waitFreeTicketUse),
      waitFreeTicketUsePerMinute: limitSchema(waitFreeTicketUse),
    })
    .superRefine(
      refineWindowPairs([
        {
          day: "passwordVerificationPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: password,
          }),
          short: "passwordVerificationPerMinute",
        },
        {
          day: "mailPerAddressPerDay",
          message: t("platform.policy.validation.day_below_hour", {
            setting: perAddress,
          }),
          short: "mailPerAddressPerHour",
        },
        {
          day: "mailPerSourcePerDay",
          message: t("platform.policy.validation.day_below_hour", {
            setting: perSource,
          }),
          short: "mailPerSourcePerHour",
        },
        {
          day: "storePurchaseConfirmationPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: storePurchase,
          }),
          short: "storePurchaseConfirmationPerMinute",
        },
        {
          day: "waitFreeTicketUsePerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: waitFreeTicketUse,
          }),
          short: "waitFreeTicketUsePerMinute",
        },
        {
          day: "loginAttemptsPerAccountPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: loginPerAccount,
          }),
          short: "loginAttemptsPerAccountPerMinute",
        },
        {
          day: "loginAttemptsPerSourcePerDay",
          message: t("platform.policy.validation.day_below_hour", {
            setting: loginPerSource,
          }),
          short: "loginAttemptsPerSourcePerHour",
        },
        {
          day: "legalPageAgreementPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: legalPageAgreement,
          }),
          short: "legalPageAgreementPerMinute",
        },
        {
          day: "identityLinkPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: identityLink,
          }),
          short: "identityLinkPerMinute",
        },
        {
          day: "iconChangePerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: iconChange,
          }),
          short: "iconChangePerMinute",
        },
        {
          day: "passkeyPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: passkey,
          }),
          short: "passkeyPerMinute",
        },
        {
          day: "pushDevicePerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: pushDevice,
          }),
          short: "pushDevicePerMinute",
        },
        {
          day: "followPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: follow,
          }),
          short: "followPerMinute",
        },
        {
          day: "profileUpdatePerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: profileUpdate,
          }),
          short: "profileUpdatePerMinute",
        },
        {
          day: "markAsReadPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: markAsRead,
          }),
          short: "markAsReadPerMinute",
        },
        {
          day: "readingProgressPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: readingProgress,
          }),
          short: "readingProgressPerMinute",
        },
        {
          day: "commentWithdrawalPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: commentWithdrawal,
          }),
          short: "commentWithdrawalPerMinute",
        },
        {
          day: "seriesRemainderCheckoutPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: seriesRemainderCheckout,
          }),
          short: "seriesRemainderCheckoutPerMinute",
        },
        {
          day: "subscriptionCheckoutPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: subscriptionCheckout,
          }),
          short: "subscriptionCheckoutPerMinute",
        },
        {
          day: "coinPaymentPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: coinPayment,
          }),
          short: "coinPaymentPerMinute",
        },
        {
          day: "purchaseCheckoutPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: purchaseCheckout,
          }),
          short: "purchaseCheckoutPerMinute",
        },
        {
          day: "promotionCodeAttemptPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: promotionCodeAttempt,
          }),
          short: "promotionCodeAttemptPerMinute",
        },
        {
          day: "dataExportPerDay",
          message: t("platform.policy.validation.day_below_hour", {
            setting: dataExport,
          }),
          short: "dataExportPerHour",
        },
        {
          day: "contentViewPerClientPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: contentViewPerClient,
          }),
          short: "contentViewPerClientPerMinute",
        },
        {
          day: "paymentWebhookPerClientPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: paymentWebhookPerClient,
          }),
          short: "paymentWebhookPerClientPerMinute",
        },
        {
          day: "inboundEmailRepliesPerMessagePerDay",
          message: t("platform.policy.validation.day_below_hour", {
            setting: inboundEmailRepliesPerMessage,
          }),
          short: "inboundEmailRepliesPerMessagePerHour",
        },
        {
          day: "inboundEmailRepliesPerTenantPerDay",
          message: t("platform.policy.validation.day_below_hour", {
            setting: inboundEmailRepliesPerTenant,
          }),
          short: "inboundEmailRepliesPerTenantPerHour",
        },
        {
          day: "apiKeyRequestPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: apiKeyRequest,
          }),
          short: "apiKeyRequestPerMinute",
        },
      ])
    );
};

export const communityLimitsFormFields = {
  commentPostPerDay: { kind: "value", name: "comment_post_per_day" },
  commentPostPerMinute: { kind: "value", name: "comment_post_per_minute" },
  commentReportPerDay: { kind: "value", name: "comment_report_per_day" },
  commentReportPerMinute: { kind: "value", name: "comment_report_per_minute" },
  contactPerAccountPerDay: {
    kind: "value",
    name: "contact_message_per_account_per_day",
  },
  contactPerAccountPerHour: {
    kind: "value",
    name: "contact_message_per_account_per_hour",
  },
  contactPerClientPerDay: {
    kind: "value",
    name: "contact_message_per_client_per_day",
  },
  contactPerClientPerHour: {
    kind: "value",
    name: "contact_message_per_client_per_hour",
  },
  duplicateCommentWindowMinutes: {
    kind: "value",
    name: "duplicate_comment_window_minutes",
  },
  episodeRatingPerDay: { kind: "value", name: "episode_rating_per_day" },
  episodeRatingPerMinute: { kind: "value", name: "episode_rating_per_minute" },
  notificationSettingsPerDay: {
    kind: "value",
    name: "notification_settings_per_day",
  },
  notificationSettingsPerMinute: {
    kind: "value",
    name: "notification_settings_per_minute",
  },
  revision: { kind: "value", name: "revision" },
  viewerPreferencesPerDay: {
    kind: "value",
    name: "viewer_preferences_per_day",
  },
  viewerPreferencesPerMinute: {
    kind: "value",
    name: "viewer_preferences_per_minute",
  },
} as const;

export const communityLimitsFormSchema = async (locale: Locale) => {
  const [t, limitSchema] = await Promise.all([
    getMessagesFor(locale),
    limitSchemaFor(locale),
  ]);

  const commentPost = t("platform.policy.community.comment_post_legend");
  const commentReport = t("platform.policy.community.comment_report_legend");
  const perAccount = t("platform.policy.community.contact_per_account_legend");
  const perClient = t("platform.policy.community.contact_per_client_legend");
  const episodeRating = t("platform.policy.community.episode_rating_legend");

  const viewerPreferences = t(
    "platform.policy.community.viewer_preferences_legend"
  );

  const notificationSettings = t(
    "platform.policy.community.notification_settings_legend"
  );

  return z
    .object({
      commentPostPerDay: limitSchema(commentPost),
      commentPostPerMinute: limitSchema(commentPost),
      commentReportPerDay: limitSchema(commentReport),
      commentReportPerMinute: limitSchema(commentReport),
      contactPerAccountPerDay: limitSchema(perAccount),
      contactPerAccountPerHour: limitSchema(perAccount),
      contactPerClientPerDay: limitSchema(perClient),
      contactPerClientPerHour: limitSchema(perClient),
      duplicateCommentWindowMinutes: boundedIntFormSchema(
        t("platform.policy.community.validation.duplicate_window_invalid"),
        { max: MAX_DUPLICATE_COMMENT_WINDOW_MINUTES, min: 1 }
      ),
      episodeRatingPerDay: limitSchema(episodeRating),
      episodeRatingPerMinute: limitSchema(episodeRating),
      notificationSettingsPerDay: limitSchema(notificationSettings),
      notificationSettingsPerMinute: limitSchema(notificationSettings),
      revision: revisionFormSchema(
        t("platform.policy.validation.revision_invalid")
      ),
      viewerPreferencesPerDay: limitSchema(viewerPreferences),
      viewerPreferencesPerMinute: limitSchema(viewerPreferences),
    })
    .superRefine(
      refineWindowPairs([
        {
          day: "commentPostPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: commentPost,
          }),
          short: "commentPostPerMinute",
        },
        {
          day: "commentReportPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: commentReport,
          }),
          short: "commentReportPerMinute",
        },
        {
          day: "episodeRatingPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: episodeRating,
          }),
          short: "episodeRatingPerMinute",
        },
        {
          day: "contactPerAccountPerDay",
          message: t("platform.policy.validation.day_below_hour", {
            setting: perAccount,
          }),
          short: "contactPerAccountPerHour",
        },
        {
          day: "contactPerClientPerDay",
          message: t("platform.policy.validation.day_below_hour", {
            setting: perClient,
          }),
          short: "contactPerClientPerHour",
        },
        {
          day: "viewerPreferencesPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: viewerPreferences,
          }),
          short: "viewerPreferencesPerMinute",
        },
        {
          day: "notificationSettingsPerDay",
          message: t("platform.policy.validation.day_below_minute", {
            setting: notificationSettings,
          }),
          short: "notificationSettingsPerMinute",
        },
      ])
    );
};

export const retentionDefaultsFormFields = {
  contentEventDays: { kind: "value", name: "content_event_days" },
  dailyRankingSnapshotDays: {
    kind: "value",
    name: "daily_ranking_snapshot_days",
  },
  revision: { kind: "value", name: "revision" },
  weeklyRankingSnapshotDays: {
    kind: "value",
    name: "weekly_ranking_snapshot_days",
  },
  withdrawnCommentDays: { kind: "value", name: "withdrawn_comment_days" },
} as const;

export const retentionDefaultsFormSchema = async (locale: Locale) => {
  const t = await getMessagesFor(locale);

  const days = (setting: string) =>
    boundedIntFormSchema(
      t("platform.policy.retention.validation.days_invalid", { setting }),
      { max: MAX_RETENTION_DAYS, min: 1 }
    );

  return z.object({
    contentEventDays: boundedIntFormSchema(
      t("platform.policy.retention.validation.content_event_days_invalid", {
        setting: t("platform.policy.retention.content_event_label"),
      }),
      { max: MAX_RETENTION_DAYS, min: MIN_CONTENT_EVENT_DAYS }
    ),
    dailyRankingSnapshotDays: days(
      t("platform.policy.retention.daily_ranking_label")
    ),
    revision: revisionFormSchema(
      t("platform.policy.validation.revision_invalid")
    ),
    weeklyRankingSnapshotDays: days(
      t("platform.policy.retention.weekly_ranking_label")
    ),
    withdrawnCommentDays: days(
      t("platform.policy.retention.withdrawn_comment_label")
    ),
  });
};
