import { beforeEach, describe, expect, it, vi } from "vitest";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import type * as LocaleModule from "#lib/locale";
import { platformPolicyCacheTag } from "#lib/platform-policy";
import type * as PlatformPolicyModule from "#lib/platform-policy";
import type * as StepUpModule from "#lib/step-up";

import {
  communityLimitsFormFields,
  retentionDefaultsFormFields,
} from "./form-schemas";

const {
  mockAssertSameOrigin,
  mockUpdatePlatformCommunityLimits,
  mockUpdatePlatformRetentionDefaults,
  mockUpdatePlatformSecurityPolicy,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockUpdatePlatformCommunityLimits: vi.fn(),
  mockUpdatePlatformRetentionDefaults: vi.fn(),
  mockUpdatePlatformSecurityPolicy: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

// This browser holds a step-up token, so each Action reaches the call it
// makes; asking before the call is `lib/reauthentication.test.ts`'s.
vi.mock("#lib/step-up", async (importOriginal) => ({
  ...(await importOriginal<typeof StepUpModule>()),
  hasStepUpToken: () => Promise.resolve(true),
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/auth-session", () => ({
  withPlatformSessionReauth: <T>(run: () => Promise<T>) => run(),
}));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return { ...actual, getPlatformLocale: () => Promise.resolve("en") };
});

vi.mock("#lib/platform-policy", async (importOriginal) => {
  const actual = await importOriginal<typeof PlatformPolicyModule>();

  return {
    ...actual,
    updatePlatformCommunityLimits: mockUpdatePlatformCommunityLimits,
    updatePlatformRetentionDefaults: mockUpdatePlatformRetentionDefaults,
    updatePlatformSecurityPolicy: mockUpdatePlatformSecurityPolicy,
  };
});

vi.mock("#lib/platform-mfa", () => ({
  PLATFORM_MFA_STATUS_CACHE_TAG: "platform-mfa-status",
}));

const securityForm = (extra: Record<string, string> = {}): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    anonymous_read_images_per_10_seconds: "2400",
    anonymous_read_public_api_per_10_seconds: "640",
    anonymous_read_search_per_10_seconds: "80",
    api_key_request_per_day: "100000",
    api_key_request_per_minute: "600",
    coin_payment_per_day: "500",
    coin_payment_per_minute: "20",
    content_view_per_client_per_day: "3000",
    content_view_per_client_per_minute: "60",
    data_export_per_day: "1",
    data_export_per_hour: "1",
    disposable_email_domains_url: "",
    icon_change_per_day: "20",
    icon_change_per_minute: "5",
    identity_link_per_day: "20",
    identity_link_per_minute: "5",
    inbound_email_replies_per_message_per_day: "30",
    inbound_email_replies_per_message_per_hour: "10",
    inbound_email_replies_per_tenant_per_day: "3000",
    inbound_email_replies_per_tenant_per_hour: "300",
    legal_page_agreement_per_day: "50",
    legal_page_agreement_per_minute: "10",
    login_attempts_per_account_per_day: "50",
    login_attempts_per_account_per_minute: "5",
    login_attempts_per_source_per_day: "300",
    login_attempts_per_source_per_hour: "60",
    mail_requests_per_address_per_day: "20",
    mail_requests_per_address_per_hour: "5",
    mail_requests_per_source_per_day: "150",
    mail_requests_per_source_per_hour: "30",
    mfa_required_for_platform_operator: "on",
    passkey_per_day: "50",
    passkey_per_minute: "10",
    password_verification_per_day: "50",
    password_verification_per_minute: "5",
    payment_webhook_per_client_per_day: "10000",
    payment_webhook_per_client_per_minute: "120",
    promotion_code_attempt_per_day: "30",
    promotion_code_attempt_per_minute: "5",
    purchase_checkout_per_day: "100",
    purchase_checkout_per_minute: "10",
    push_device_per_day: "50",
    push_device_per_minute: "10",
    follow_per_day: "300",
    follow_per_minute: "30",
    profile_update_per_day: "50",
    profile_update_per_minute: "10",
    mark_as_read_per_day: "1000",
    mark_as_read_per_minute: "60",
    reading_progress_per_day: "3000",
    reading_progress_per_minute: "60",
    comment_withdrawal_per_day: "100",
    comment_withdrawal_per_minute: "10",
    revision: "3",
    series_remainder_checkout_per_day: "50",
    series_remainder_checkout_per_minute: "10",
    store_purchase_confirmation_per_day: "100",
    store_purchase_confirmation_per_minute: "10",
    subscription_checkout_per_day: "50",
    subscription_checkout_per_minute: "10",
    wait_free_ticket_use_per_day: "100",
    wait_free_ticket_use_per_minute: "10",
    ...extra,
  })) {
    data.set(name, value);
  }

  return data;
};

describe("updatePlatformSecurityPolicyAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  // The account screen's status read answers whether the platform requires
  // two-step verification, so a save that may have switched it clears that
  // read along with the policy and the audit log.
  it("saves the operator requirement and the read limits, and clears every read it changes", async () => {
    mockUpdatePlatformSecurityPolicy.mockResolvedValueOnce({ ok: true });

    const { updatePlatformSecurityPolicyAction } = await import("./actions");
    await expect(
      updatePlatformSecurityPolicyAction(null, securityForm())
    ).resolves.toMatchObject({ ok: true });

    expect(mockUpdatePlatformSecurityPolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        anonymousReadLimits: { images: 2400, publicApi: 640, search: 80 },
        mfaRequiredForPlatformOperator: true,
        mfaRequiredForTenantAdmin: false,
      }),
      3n,
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(platformPolicyCacheTag);
    expect(mockUpdateTag).toHaveBeenCalledWith(platformAuditLogsCacheTag);
    expect(mockUpdateTag).toHaveBeenCalledWith("platform-mfa-status");
  });

  it("saves every reader limit under the name the policy reads it by", async () => {
    mockUpdatePlatformSecurityPolicy.mockResolvedValueOnce({ ok: true });

    const { updatePlatformSecurityPolicyAction } = await import("./actions");
    await updatePlatformSecurityPolicyAction(null, securityForm());

    expect(mockUpdatePlatformSecurityPolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        apiKeyRequest: { perDay: 100_000, perMinute: 600 },
        coinPayment: { perDay: 500, perMinute: 20 },
        contentViewPerClient: { perDay: 3000, perMinute: 60 },
        paymentWebhookPerClient: { perDay: 10_000, perMinute: 120 },
        dataExport: { perDay: 1, perHour: 1 },
        iconChange: { perDay: 20, perMinute: 5 },
        identityLink: { perDay: 20, perMinute: 5 },
        inboundEmailRepliesPerMessage: { perDay: 30, perHour: 10 },
        inboundEmailRepliesPerTenant: { perDay: 3000, perHour: 300 },
        legalPageAgreement: { perDay: 50, perMinute: 10 },
        passkey: { perDay: 50, perMinute: 10 },
        promotionCodeAttempt: { perDay: 30, perMinute: 5 },
        purchaseCheckout: { perDay: 100, perMinute: 10 },
        pushDevice: { perDay: 50, perMinute: 10 },
        follow: { perDay: 300, perMinute: 30 },
        profileUpdate: { perDay: 50, perMinute: 10 },
        markAsRead: { perDay: 1000, perMinute: 60 },
        readingProgress: { perDay: 3000, perMinute: 60 },
        commentWithdrawal: { perDay: 100, perMinute: 10 },
        seriesRemainderCheckout: { perDay: 50, perMinute: 10 },
        subscriptionCheckout: { perDay: 50, perMinute: 10 },
      }),
      3n,
      "en"
    );
  });

  // An unticked checkbox submits nothing, which has to save the allowance off
  // rather than leave it as stored.
  it("saves the tenant coin allowance as the checkbox is", async () => {
    mockUpdatePlatformSecurityPolicy.mockResolvedValue({ ok: true });
    const { updatePlatformSecurityPolicyAction } = await import("./actions");

    await updatePlatformSecurityPolicyAction(
      null,
      securityForm({ tenant_coins_allowed: "on" })
    );
    expect(mockUpdatePlatformSecurityPolicy).toHaveBeenLastCalledWith(
      expect.objectContaining({ tenantCoinsAllowed: true }),
      3n,
      "en"
    );

    await updatePlatformSecurityPolicyAction(null, securityForm());
    expect(mockUpdatePlatformSecurityPolicy).toHaveBeenLastCalledWith(
      expect.objectContaining({ tenantCoinsAllowed: false }),
      3n,
      "en"
    );
  });

  it("refuses a daily limit below its hourly one beside the daily field, and saves nothing", async () => {
    const { updatePlatformSecurityPolicyAction } = await import("./actions");

    const refusal =
      "The daily limit for Mailed replies stored per contact message must be at least its per-hour limit.";

    await expect(
      updatePlatformSecurityPolicyAction(
        null,
        securityForm({
          inbound_email_replies_per_message_per_day: "9",
          inbound_email_replies_per_message_per_hour: "10",
        })
      )
    ).resolves.toEqual({
      fieldErrors: { inbound_email_replies_per_message_per_day: refusal },
      message: refusal,
      ok: false,
    });
    expect(mockUpdatePlatformSecurityPolicy).not.toHaveBeenCalled();
  });

  it("clears nothing when the save is refused", async () => {
    mockUpdatePlatformSecurityPolicy.mockResolvedValueOnce({
      message: "conflict",
      ok: false,
    });

    const { updatePlatformSecurityPolicyAction } = await import("./actions");
    await expect(
      updatePlatformSecurityPolicyAction(null, securityForm())
    ).resolves.toEqual({ message: "conflict", ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

/**
 * A form that sets every field the Action reads to one value every limit and
 * retention period accepts, so that what stops the Action is the check under
 * test rather than validation.
 */
const filledForm = (
  fields: Record<string, "value" | { name: string }>
): FormData => {
  const data = new FormData();

  for (const [key, field] of Object.entries(fields)) {
    data.set(field === "value" ? key : field.name, "60");
  }

  data.set("revision", "3");

  return data;
};

describe("the same-origin check", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it.each([
    {
      action: "updatePlatformSecurityPolicyAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.updatePlatformSecurityPolicyAction(null, securityForm()),
    },
    {
      action: "updatePlatformCommunityLimitsAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.updatePlatformCommunityLimitsAction(
          null,
          filledForm(communityLimitsFormFields)
        ),
    },
    {
      action: "updatePlatformRetentionDefaultsAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.updatePlatformRetentionDefaultsAction(
          null,
          filledForm(retentionDefaultsFormFields)
        ),
    },
  ])(
    "$action refuses a cross-origin submission before saving the policy",
    async ({ run }) => {
      mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

      await expect(run(await import("./actions"))).rejects.toThrow("forbidden");
      expect(mockUpdatePlatformSecurityPolicy).not.toHaveBeenCalled();
      expect(mockUpdatePlatformCommunityLimits).not.toHaveBeenCalled();
      expect(mockUpdatePlatformRetentionDefaults).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});
