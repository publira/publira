import { beforeEach, describe, expect, it, vi } from "vitest";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import type * as LocaleModule from "#lib/locale";
import {
  platformPolicyCacheTag,
  platformRetentionDefaultsCacheTag,
} from "#lib/platform-policy";
import type * as PlatformPolicyModule from "#lib/platform-policy";
import type * as StepUpModule from "#lib/step-up";

const {
  mockAssertSameOrigin,
  mockUpdatePlatformCommunityLimits,
  mockUpdatePlatformRateLimits,
  mockUpdatePlatformRetentionDefaults,
  mockUpdatePlatformSecuritySettings,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockUpdatePlatformCommunityLimits: vi.fn(),
  mockUpdatePlatformRateLimits: vi.fn(),
  mockUpdatePlatformRetentionDefaults: vi.fn(),
  mockUpdatePlatformSecuritySettings: vi.fn(),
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
    updatePlatformRateLimits: mockUpdatePlatformRateLimits,
    updatePlatformRetentionDefaults: mockUpdatePlatformRetentionDefaults,
    updatePlatformSecuritySettings: mockUpdatePlatformSecuritySettings,
  };
});

vi.mock("#lib/mfa", () => ({
  PLATFORM_MFA_STATUS_CACHE_TAG: "platform-mfa-status",
}));

/**
 * Every value is its own, so that a limit saved under another's name, or with
 * its two windows swapped, changes what the save is called with.
 */
const rateLimitsForm = (extra: Record<string, string> = {}): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    anonymous_read_images_per_10_seconds: "2400",
    anonymous_read_public_api_per_10_seconds: "640",
    anonymous_read_search_per_10_seconds: "80",
    api_key_request_per_day: "111",
    api_key_request_per_minute: "11",
    coin_payment_per_day: "112",
    coin_payment_per_minute: "12",
    comment_withdrawal_per_day: "113",
    comment_withdrawal_per_minute: "13",
    content_view_per_client_per_day: "114",
    content_view_per_client_per_minute: "14",
    data_export_per_day: "115",
    data_export_per_hour: "15",
    follow_per_day: "116",
    follow_per_minute: "16",
    icon_change_per_day: "117",
    icon_change_per_minute: "17",
    identity_link_per_day: "118",
    identity_link_per_minute: "18",
    inbound_email_replies_per_message_per_day: "119",
    inbound_email_replies_per_message_per_hour: "19",
    inbound_email_replies_per_tenant_per_day: "120",
    inbound_email_replies_per_tenant_per_hour: "20",
    legal_page_agreement_per_day: "121",
    legal_page_agreement_per_minute: "21",
    login_attempts_per_account_per_day: "122",
    login_attempts_per_account_per_minute: "22",
    login_attempts_per_source_per_day: "123",
    login_attempts_per_source_per_hour: "23",
    mail_requests_per_address_per_day: "124",
    mail_requests_per_address_per_hour: "24",
    mail_requests_per_source_per_day: "125",
    mail_requests_per_source_per_hour: "25",
    mark_as_read_per_day: "126",
    mark_as_read_per_minute: "26",
    passkey_per_day: "127",
    passkey_per_minute: "27",
    password_verification_per_day: "128",
    password_verification_per_minute: "28",
    payment_webhook_per_client_per_day: "129",
    payment_webhook_per_client_per_minute: "29",
    profile_update_per_day: "130",
    profile_update_per_minute: "30",
    promotion_code_attempt_per_day: "131",
    promotion_code_attempt_per_minute: "31",
    purchase_checkout_per_day: "132",
    purchase_checkout_per_minute: "32",
    push_device_per_day: "133",
    push_device_per_minute: "33",
    reading_progress_per_day: "134",
    reading_progress_per_minute: "34",
    series_remainder_checkout_per_day: "135",
    series_remainder_checkout_per_minute: "35",
    store_purchase_confirmation_per_day: "136",
    store_purchase_confirmation_per_minute: "36",
    subscription_checkout_per_day: "137",
    subscription_checkout_per_minute: "37",
    wait_free_ticket_use_per_day: "138",
    wait_free_ticket_use_per_minute: "38",
    revision: "3",
    ...extra,
  })) {
    data.set(name, value);
  }

  return data;
};

/** Every value is its own, as in {@link rateLimitsForm}. */
const communityLimitsForm = (extra: Record<string, string> = {}): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    comment_post_per_day: "111",
    comment_post_per_minute: "11",
    comment_report_per_day: "112",
    comment_report_per_minute: "12",
    contact_message_per_account_per_day: "113",
    contact_message_per_account_per_hour: "13",
    contact_message_per_client_per_day: "114",
    contact_message_per_client_per_hour: "14",
    duplicate_comment_window_minutes: "15",
    episode_rating_per_day: "116",
    episode_rating_per_minute: "16",
    notification_settings_per_day: "117",
    notification_settings_per_minute: "17",
    revision: "3",
    viewer_preferences_per_day: "118",
    viewer_preferences_per_minute: "18",
    ...extra,
  })) {
    data.set(name, value);
  }

  return data;
};

/** Every value is its own, as in {@link rateLimitsForm}. */
const retentionDefaultsForm = (
  extra: Record<string, string> = {}
): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    content_event_days: "90",
    daily_ranking_snapshot_days: "91",
    revision: "3",
    weekly_ranking_snapshot_days: "400",
    withdrawn_comment_days: "180",
    ...extra,
  })) {
    data.set(name, value);
  }

  return data;
};

const securityForm = (extra: Record<string, string> = {}): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    disposable_email_domains_url: "",
    mfa_required_for_platform_operator: "on",
    revision: "3",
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
  it("saves the switches and the list, and clears every read it changes", async () => {
    mockUpdatePlatformSecuritySettings.mockResolvedValueOnce({ ok: true });

    const { updatePlatformSecurityPolicyAction } = await import("./actions");
    await expect(
      updatePlatformSecurityPolicyAction(
        null,
        securityForm({
          disposable_email_domains_url: "https://lists.example.com/d.conf",
        })
      )
    ).resolves.toMatchObject({ ok: true });

    expect(mockUpdatePlatformSecuritySettings).toHaveBeenCalledWith(
      {
        disposableEmailDomainsUrl: "https://lists.example.com/d.conf",
        mfaRequiredForPlatformOperator: true,
        mfaRequiredForTenantAdmin: false,
        tenantCoinsAllowed: false,
      },
      3n,
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(platformPolicyCacheTag);
    expect(mockUpdateTag).toHaveBeenCalledWith(platformAuditLogsCacheTag);
    expect(mockUpdateTag).toHaveBeenCalledWith("platform-mfa-status");
  });

  // An unticked checkbox submits nothing, which has to save the allowance off
  // rather than leave it as stored.
  it("saves the tenant coin allowance as the checkbox is", async () => {
    mockUpdatePlatformSecuritySettings.mockResolvedValue({ ok: true });
    const { updatePlatformSecurityPolicyAction } = await import("./actions");

    await updatePlatformSecurityPolicyAction(
      null,
      securityForm({ tenant_coins_allowed: "on" })
    );
    expect(mockUpdatePlatformSecuritySettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ tenantCoinsAllowed: true }),
      3n,
      "en"
    );

    await updatePlatformSecurityPolicyAction(null, securityForm());
    expect(mockUpdatePlatformSecuritySettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ tenantCoinsAllowed: false }),
      3n,
      "en"
    );
  });

  it("clears nothing when the save is refused", async () => {
    mockUpdatePlatformSecuritySettings.mockResolvedValueOnce({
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

describe("updatePlatformRateLimitsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("saves every limit under the name the policy reads it by", async () => {
    mockUpdatePlatformRateLimits.mockResolvedValueOnce({ ok: true });

    const { updatePlatformRateLimitsAction } = await import("./actions");
    await expect(
      updatePlatformRateLimitsAction(null, rateLimitsForm())
    ).resolves.toMatchObject({ ok: true });

    expect(mockUpdatePlatformRateLimits).toHaveBeenCalledWith(
      {
        anonymousReadLimits: { images: 2400, publicApi: 640, search: 80 },
        apiKeyRequest: { perDay: 111, perMinute: 11 },
        coinPayment: { perDay: 112, perMinute: 12 },
        commentWithdrawal: { perDay: 113, perMinute: 13 },
        contentViewPerClient: { perDay: 114, perMinute: 14 },
        dataExport: { perDay: 115, perHour: 15 },
        follow: { perDay: 116, perMinute: 16 },
        iconChange: { perDay: 117, perMinute: 17 },
        identityLink: { perDay: 118, perMinute: 18 },
        inboundEmailRepliesPerMessage: { perDay: 119, perHour: 19 },
        inboundEmailRepliesPerTenant: { perDay: 120, perHour: 20 },
        legalPageAgreement: { perDay: 121, perMinute: 21 },
        loginAttemptsPerAccount: { perDay: 122, perMinute: 22 },
        loginAttemptsPerSource: { perDay: 123, perHour: 23 },
        mailRequestsPerAddress: { perDay: 124, perHour: 24 },
        mailRequestsPerSource: { perDay: 125, perHour: 25 },
        markAsRead: { perDay: 126, perMinute: 26 },
        passkey: { perDay: 127, perMinute: 27 },
        passwordVerification: { perDay: 128, perMinute: 28 },
        paymentWebhookPerClient: { perDay: 129, perMinute: 29 },
        profileUpdate: { perDay: 130, perMinute: 30 },
        promotionCodeAttempt: { perDay: 131, perMinute: 31 },
        purchaseCheckout: { perDay: 132, perMinute: 32 },
        pushDevice: { perDay: 133, perMinute: 33 },
        readingProgress: { perDay: 134, perMinute: 34 },
        seriesRemainderCheckout: { perDay: 135, perMinute: 35 },
        storePurchaseConfirmation: { perDay: 136, perMinute: 36 },
        subscriptionCheckout: { perDay: 137, perMinute: 37 },
        waitFreeTicketUse: { perDay: 138, perMinute: 38 },
      },
      3n,
      "en"
    );
  });

  // The page has no checkbox for them, so a value sent here would be an
  // unticked box: the switches would be saved off by a change to a limit.
  it("sends none of the Security page's settings, which the save keeps as stored", async () => {
    mockUpdatePlatformRateLimits.mockResolvedValueOnce({ ok: true });

    const { updatePlatformRateLimitsAction } = await import("./actions");
    await updatePlatformRateLimitsAction(null, rateLimitsForm());

    const [[limits]] = mockUpdatePlatformRateLimits.mock.calls;
    expect(limits).not.toHaveProperty("disposableEmailDomainsUrl");
    expect(limits).not.toHaveProperty("mfaRequiredForPlatformOperator");
    expect(limits).not.toHaveProperty("mfaRequiredForTenantAdmin");
    expect(limits).not.toHaveProperty("tenantCoinsAllowed");
  });

  it("clears the policy and the audit log, and leaves the MFA status alone", async () => {
    mockUpdatePlatformRateLimits.mockResolvedValueOnce({ ok: true });

    const { updatePlatformRateLimitsAction } = await import("./actions");
    await updatePlatformRateLimitsAction(null, rateLimitsForm());

    expect(mockUpdateTag).toHaveBeenCalledWith(platformPolicyCacheTag);
    expect(mockUpdateTag).toHaveBeenCalledWith(platformAuditLogsCacheTag);
    expect(mockUpdateTag).not.toHaveBeenCalledWith("platform-mfa-status");
  });

  it("refuses a daily limit below its hourly one beside the daily field, and saves nothing", async () => {
    const { updatePlatformRateLimitsAction } = await import("./actions");

    const refusal =
      "The daily limit for Mailed replies stored per contact message must be at least its per-hour limit.";

    await expect(
      updatePlatformRateLimitsAction(
        null,
        rateLimitsForm({
          inbound_email_replies_per_message_per_day: "9",
          inbound_email_replies_per_message_per_hour: "10",
        })
      )
    ).resolves.toEqual({
      fieldErrors: { inbound_email_replies_per_message_per_day: refusal },
      message: refusal,
      ok: false,
    });
    expect(mockUpdatePlatformRateLimits).not.toHaveBeenCalled();
  });

  it("clears nothing when the save is refused", async () => {
    mockUpdatePlatformRateLimits.mockResolvedValueOnce({
      message: "conflict",
      ok: false,
    });

    const { updatePlatformRateLimitsAction } = await import("./actions");
    await expect(
      updatePlatformRateLimitsAction(null, rateLimitsForm())
    ).resolves.toEqual({ message: "conflict", ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updatePlatformCommunityLimitsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("saves every limit under the name the policy reads it by", async () => {
    mockUpdatePlatformCommunityLimits.mockResolvedValueOnce({ ok: true });

    const { updatePlatformCommunityLimitsAction } = await import("./actions");
    await expect(
      updatePlatformCommunityLimitsAction(null, communityLimitsForm())
    ).resolves.toEqual({ message: "Community limits saved.", ok: true });

    expect(mockUpdatePlatformCommunityLimits).toHaveBeenCalledWith(
      {
        commentPost: { perDay: 111, perMinute: 11 },
        commentReport: { perDay: 112, perMinute: 12 },
        contactMessagePerAccount: { perDay: 113, perHour: 13 },
        contactMessagePerClient: { perDay: 114, perHour: 14 },
        duplicateCommentWindowMinutes: 15,
        episodeRating: { perDay: 116, perMinute: 16 },
        notificationSettings: { perDay: 117, perMinute: 17 },
        viewerPreferences: { perDay: 118, perMinute: 18 },
      },
      3n,
      "en"
    );
  });

  it("clears only the policy and the audit log", async () => {
    mockUpdatePlatformCommunityLimits.mockResolvedValueOnce({ ok: true });

    const { updatePlatformCommunityLimitsAction } = await import("./actions");
    await updatePlatformCommunityLimitsAction(null, communityLimitsForm());

    expect(mockUpdateTag).toHaveBeenCalledTimes(2);
    expect(mockUpdateTag).toHaveBeenCalledWith(platformPolicyCacheTag);
    expect(mockUpdateTag).toHaveBeenCalledWith(platformAuditLogsCacheTag);
  });

  it("refuses a daily limit below its hourly one beside the daily field, and saves nothing", async () => {
    const { updatePlatformCommunityLimitsAction } = await import("./actions");

    const refusal =
      "The daily limit for Contact messages per account must be at least its per-hour limit.";

    await expect(
      updatePlatformCommunityLimitsAction(
        null,
        communityLimitsForm({ contact_message_per_account_per_day: "12" })
      )
    ).resolves.toEqual({
      fieldErrors: { contact_message_per_account_per_day: refusal },
      message: refusal,
      ok: false,
    });
    expect(mockUpdatePlatformCommunityLimits).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("clears nothing when the save is refused", async () => {
    mockUpdatePlatformCommunityLimits.mockResolvedValueOnce({
      message: "conflict",
      ok: false,
    });

    const { updatePlatformCommunityLimitsAction } = await import("./actions");
    await expect(
      updatePlatformCommunityLimitsAction(null, communityLimitsForm())
    ).resolves.toEqual({ message: "conflict", ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updatePlatformRetentionDefaultsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("saves every period under the name the defaults read it by", async () => {
    mockUpdatePlatformRetentionDefaults.mockResolvedValueOnce({ ok: true });

    const { updatePlatformRetentionDefaultsAction } = await import("./actions");
    await expect(
      updatePlatformRetentionDefaultsAction(null, retentionDefaultsForm())
    ).resolves.toEqual({ message: "Retention defaults saved.", ok: true });

    expect(mockUpdatePlatformRetentionDefaults).toHaveBeenCalledWith(
      {
        contentEventDays: 90,
        dailyRankingSnapshotDays: 91,
        weeklyRankingSnapshotDays: 400,
        withdrawnCommentDays: 180,
      },
      3n,
      "en"
    );
  });

  it("clears only the retention defaults and the audit log", async () => {
    mockUpdatePlatformRetentionDefaults.mockResolvedValueOnce({ ok: true });

    const { updatePlatformRetentionDefaultsAction } = await import("./actions");
    await updatePlatformRetentionDefaultsAction(null, retentionDefaultsForm());

    expect(mockUpdateTag).toHaveBeenCalledTimes(2);
    expect(mockUpdateTag).toHaveBeenCalledWith(
      platformRetentionDefaultsCacheTag
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(platformAuditLogsCacheTag);
  });

  it("refuses a period below its lower bound beside its field, and saves nothing", async () => {
    const { updatePlatformRetentionDefaultsAction } = await import("./actions");

    const refusal =
      "Enter a whole number of days from 30 through 36500 for Content events (days). Recommendations and statistics are built from content events, so they are kept for at least 30 days.";

    await expect(
      updatePlatformRetentionDefaultsAction(
        null,
        retentionDefaultsForm({ content_event_days: "29" })
      )
    ).resolves.toEqual({
      fieldErrors: { content_event_days: refusal },
      message: refusal,
      ok: false,
    });
    expect(mockUpdatePlatformRetentionDefaults).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("clears nothing when the save is refused", async () => {
    mockUpdatePlatformRetentionDefaults.mockResolvedValueOnce({
      message: "conflict",
      ok: false,
    });

    const { updatePlatformRetentionDefaultsAction } = await import("./actions");
    await expect(
      updatePlatformRetentionDefaultsAction(null, retentionDefaultsForm())
    ).resolves.toEqual({ message: "conflict", ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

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
      action: "updatePlatformRateLimitsAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.updatePlatformRateLimitsAction(null, rateLimitsForm()),
    },
    {
      action: "updatePlatformCommunityLimitsAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.updatePlatformCommunityLimitsAction(
          null,
          communityLimitsForm()
        ),
    },
    {
      action: "updatePlatformRetentionDefaultsAction",
      run: async (actions: typeof import("./actions")) =>
        await actions.updatePlatformRetentionDefaultsAction(
          null,
          retentionDefaultsForm()
        ),
    },
  ])(
    "$action refuses a cross-origin submission before saving the policy",
    async ({ run }) => {
      mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

      await expect(run(await import("./actions"))).rejects.toThrow("forbidden");
      expect(mockUpdatePlatformSecuritySettings).not.toHaveBeenCalled();
      expect(mockUpdatePlatformRateLimits).not.toHaveBeenCalled();
      expect(mockUpdatePlatformCommunityLimits).not.toHaveBeenCalled();
      expect(mockUpdatePlatformRetentionDefaults).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});
