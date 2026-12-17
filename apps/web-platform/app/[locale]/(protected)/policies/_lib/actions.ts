"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toFieldErrors, toFormErrorMessage } from "@publira/utils/field-errors";
import type { FormDataFieldOptions } from "@publira/utils/form-data";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import type { z } from "zod";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import { withPlatformSessionReauth } from "#lib/auth-session";
import { assertSameOrigin } from "#lib/csrf";
import { getPlatformLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { PLATFORM_MFA_STATUS_CACHE_TAG } from "#lib/platform-mfa";
import {
  platformPolicyCacheTag,
  platformRetentionDefaultsCacheTag,
  updatePlatformCommunityLimits,
  updatePlatformRateLimits,
  updatePlatformRetentionDefaults,
  updatePlatformSecuritySettings,
} from "#lib/platform-policy";
import {
  isReauthenticationRequired,
  withReauthentication,
} from "#lib/reauthentication";

import {
  communityLimitsFormFields,
  communityLimitsFormSchema,
  rateLimitsFormFields,
  rateLimitsFormSchema,
  retentionDefaultsFormFields,
  retentionDefaultsFormSchema,
  securitySettingsFormFields,
  securitySettingsFormSchema,
} from "./form-schemas";

/**
 * A refused form, with each field's refusal keyed by the input it was read
 * from: that is the name `PolicyLimitField` shows it under, so a daily limit
 * below its shorter window is reported beside the daily field.
 */
const refusedForm = <T extends Record<string, unknown>>(
  error: z.ZodError<T>,
  fields: Partial<Record<string, FormDataFieldOptions>>,
  locale: Locale
): ActionForm.State => {
  const fieldErrors: ActionForm.FieldErrors = {};
  const refusals: ActionForm.FieldErrors = toFieldErrors(error);

  for (const [key, message] of Object.entries(refusals)) {
    fieldErrors[fields[key]?.name ?? key] = message;
  }

  return {
    fieldErrors,
    message: toFormErrorMessage(error, { locale }),
    ok: false,
  };
};

export const updatePlatformSecurityPolicyAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const schema = await securitySettingsFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, securitySettingsFormFields)
  );

  if (!parsed.success) {
    return refusedForm(parsed.error, securitySettingsFormFields, locale);
  }

  const { revision, ...settings } = parsed.data;

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      updatePlatformSecuritySettings(settings, revision, locale)
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(platformPolicyCacheTag);
  updateTag(platformAuditLogsCacheTag);
  // The operator requirement is part of what the account screen's status read
  // answers, so a save that may have switched it clears that read too.
  updateTag(PLATFORM_MFA_STATUS_CACHE_TAG);

  const t = await getMessagesFor(locale);

  return { message: t("platform.policy.security.saved"), ok: true };
};

export const updatePlatformRateLimitsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const schema = await rateLimitsFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, rateLimitsFormFields)
  );

  if (!parsed.success) {
    return refusedForm(parsed.error, rateLimitsFormFields, locale);
  }

  const { data } = parsed;

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      updatePlatformRateLimits(
        {
          anonymousReadLimits: {
            images: data.anonymousReadImages,
            publicApi: data.anonymousReadPublicApi,
            search: data.anonymousReadSearch,
          },
          apiKeyRequest: {
            perDay: data.apiKeyRequestPerDay,
            perMinute: data.apiKeyRequestPerMinute,
          },
          coinPayment: {
            perDay: data.coinPaymentPerDay,
            perMinute: data.coinPaymentPerMinute,
          },
          commentWithdrawal: {
            perDay: data.commentWithdrawalPerDay,
            perMinute: data.commentWithdrawalPerMinute,
          },
          contentViewPerClient: {
            perDay: data.contentViewPerClientPerDay,
            perMinute: data.contentViewPerClientPerMinute,
          },
          dataExport: {
            perDay: data.dataExportPerDay,
            perHour: data.dataExportPerHour,
          },
          follow: {
            perDay: data.followPerDay,
            perMinute: data.followPerMinute,
          },
          iconChange: {
            perDay: data.iconChangePerDay,
            perMinute: data.iconChangePerMinute,
          },
          identityLink: {
            perDay: data.identityLinkPerDay,
            perMinute: data.identityLinkPerMinute,
          },
          inboundEmailRepliesPerMessage: {
            perDay: data.inboundEmailRepliesPerMessagePerDay,
            perHour: data.inboundEmailRepliesPerMessagePerHour,
          },
          inboundEmailRepliesPerTenant: {
            perDay: data.inboundEmailRepliesPerTenantPerDay,
            perHour: data.inboundEmailRepliesPerTenantPerHour,
          },
          legalPageAgreement: {
            perDay: data.legalPageAgreementPerDay,
            perMinute: data.legalPageAgreementPerMinute,
          },
          loginAttemptsPerAccount: {
            perDay: data.loginAttemptsPerAccountPerDay,
            perMinute: data.loginAttemptsPerAccountPerMinute,
          },
          loginAttemptsPerSource: {
            perDay: data.loginAttemptsPerSourcePerDay,
            perHour: data.loginAttemptsPerSourcePerHour,
          },
          mailRequestsPerAddress: {
            perDay: data.mailPerAddressPerDay,
            perHour: data.mailPerAddressPerHour,
          },
          mailRequestsPerSource: {
            perDay: data.mailPerSourcePerDay,
            perHour: data.mailPerSourcePerHour,
          },
          markAsRead: {
            perDay: data.markAsReadPerDay,
            perMinute: data.markAsReadPerMinute,
          },
          passkey: {
            perDay: data.passkeyPerDay,
            perMinute: data.passkeyPerMinute,
          },
          passwordVerification: {
            perDay: data.passwordVerificationPerDay,
            perMinute: data.passwordVerificationPerMinute,
          },
          paymentWebhookPerClient: {
            perDay: data.paymentWebhookPerClientPerDay,
            perMinute: data.paymentWebhookPerClientPerMinute,
          },
          profileUpdate: {
            perDay: data.profileUpdatePerDay,
            perMinute: data.profileUpdatePerMinute,
          },
          promotionCodeAttempt: {
            perDay: data.promotionCodeAttemptPerDay,
            perMinute: data.promotionCodeAttemptPerMinute,
          },
          purchaseCheckout: {
            perDay: data.purchaseCheckoutPerDay,
            perMinute: data.purchaseCheckoutPerMinute,
          },
          pushDevice: {
            perDay: data.pushDevicePerDay,
            perMinute: data.pushDevicePerMinute,
          },
          readingProgress: {
            perDay: data.readingProgressPerDay,
            perMinute: data.readingProgressPerMinute,
          },
          seriesRemainderCheckout: {
            perDay: data.seriesRemainderCheckoutPerDay,
            perMinute: data.seriesRemainderCheckoutPerMinute,
          },
          storePurchaseConfirmation: {
            perDay: data.storePurchaseConfirmationPerDay,
            perMinute: data.storePurchaseConfirmationPerMinute,
          },
          subscriptionCheckout: {
            perDay: data.subscriptionCheckoutPerDay,
            perMinute: data.subscriptionCheckoutPerMinute,
          },
          waitFreeTicketUse: {
            perDay: data.waitFreeTicketUsePerDay,
            perMinute: data.waitFreeTicketUsePerMinute,
          },
        },
        data.revision,
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(platformPolicyCacheTag);
  updateTag(platformAuditLogsCacheTag);

  const t = await getMessagesFor(locale);

  return { message: t("platform.policy.rate_limits.saved"), ok: true };
};

export const updatePlatformCommunityLimitsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const schema = await communityLimitsFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, communityLimitsFormFields)
  );

  if (!parsed.success) {
    return refusedForm(parsed.error, communityLimitsFormFields, locale);
  }

  const { data } = parsed;

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      updatePlatformCommunityLimits(
        {
          commentPost: {
            perDay: data.commentPostPerDay,
            perMinute: data.commentPostPerMinute,
          },
          commentReport: {
            perDay: data.commentReportPerDay,
            perMinute: data.commentReportPerMinute,
          },
          contactMessagePerAccount: {
            perDay: data.contactPerAccountPerDay,
            perHour: data.contactPerAccountPerHour,
          },
          contactMessagePerClient: {
            perDay: data.contactPerClientPerDay,
            perHour: data.contactPerClientPerHour,
          },
          duplicateCommentWindowMinutes: data.duplicateCommentWindowMinutes,
          episodeRating: {
            perDay: data.episodeRatingPerDay,
            perMinute: data.episodeRatingPerMinute,
          },
          notificationSettings: {
            perDay: data.notificationSettingsPerDay,
            perMinute: data.notificationSettingsPerMinute,
          },
          viewerPreferences: {
            perDay: data.viewerPreferencesPerDay,
            perMinute: data.viewerPreferencesPerMinute,
          },
        },
        data.revision,
        locale
      )
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(platformPolicyCacheTag);
  updateTag(platformAuditLogsCacheTag);

  const t = await getMessagesFor(locale);

  return { message: t("platform.policy.community.saved"), ok: true };
};

export const updatePlatformRetentionDefaultsAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const schema = await retentionDefaultsFormSchema(locale);

  const parsed = schema.safeParse(
    toFormDataInput(formData, retentionDefaultsFormFields)
  );

  if (!parsed.success) {
    return refusedForm(parsed.error, retentionDefaultsFormFields, locale);
  }

  const { revision, ...defaults } = parsed.data;

  const result = await withPlatformSessionReauth(() =>
    withReauthentication(locale, "platform_operator", () =>
      updatePlatformRetentionDefaults(defaults, revision, locale)
    )
  );

  if (isReauthenticationRequired(result)) {
    return result;
  }

  if (!result.ok) {
    return { message: result.message, ok: false };
  }

  updateTag(platformRetentionDefaultsCacheTag);
  updateTag(platformAuditLogsCacheTag);

  const t = await getMessagesFor(locale);

  return { message: t("platform.policy.retention.saved"), ok: true };
};
