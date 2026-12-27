import { toFormDataInput } from "@publira/utils/form-data";
import { describe, expect, it } from "vitest";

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

const rateLimitValues = {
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
  login_attempts_per_source_per_hour: "30",
  mail_requests_per_address_per_day: "20",
  mail_requests_per_address_per_hour: "5",
  mail_requests_per_source_per_day: "150",
  mail_requests_per_source_per_hour: "30",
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
};

const parseRateLimits = async (fields: Record<string, string>) => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    ...rateLimitValues,
    ...fields,
  })) {
    data.set(name, value);
  }

  const schema = await rateLimitsFormSchema("en");

  return schema.safeParse(toFormDataInput(data, rateLimitsFormFields));
};

describe("rateLimitsFormSchema", () => {
  it("reads the in-app purchase confirmation limit", async () => {
    const result = await parseRateLimits({});

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      storePurchaseConfirmationPerDay: 100,
      storePurchaseConfirmationPerMinute: 10,
    });
  });

  it("refuses a daily confirmation limit below the per-minute one", async () => {
    const result = await parseRateLimits({
      store_purchase_confirmation_per_day: "9",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      "The daily limit for In-app purchase confirmations must be at least its per-minute limit."
    );
  });

  it("refuses a confirmation limit of zero", async () => {
    const result = await parseRateLimits({
      store_purchase_confirmation_per_minute: "0",
    });

    expect(result.success).toBe(false);
  });

  it("reads the wait-for-free ticket use limit", async () => {
    const result = await parseRateLimits({
      wait_free_ticket_use_per_day: "60",
      wait_free_ticket_use_per_minute: "6",
    });

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      waitFreeTicketUsePerDay: 60,
      waitFreeTicketUsePerMinute: 6,
    });
  });

  it("refuses a daily ticket use limit below the per-minute one", async () => {
    const result = await parseRateLimits({
      wait_free_ticket_use_per_day: "9",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      "The daily limit for Wait-for-free ticket uses must be at least its per-minute limit."
    );
  });

  it("refuses a ticket use limit of zero", async () => {
    const result = await parseRateLimits({
      wait_free_ticket_use_per_minute: "0",
    });

    expect(result.success).toBe(false);
  });

  describe.each([
    {
      field: "passwordVerification",
      name: "password_verification",
      setting: "Password verification",
      window: "Minute",
    },
    {
      field: "mailPerAddress",
      name: "mail_requests_per_address",
      setting: "Email requests per address",
      window: "Hour",
    },
    {
      field: "mailPerSource",
      name: "mail_requests_per_source",
      setting: "Email requests per source",
      window: "Hour",
    },
    {
      field: "legalPageAgreement",
      name: "legal_page_agreement",
      setting: "Terms agreements",
      window: "Minute",
    },
    {
      field: "identityLink",
      name: "identity_link",
      setting: "Account link requests",
      window: "Minute",
    },
    {
      field: "iconChange",
      name: "icon_change",
      setting: "Icon changes",
      window: "Minute",
    },
    {
      field: "passkey",
      name: "passkey",
      setting: "Passkey actions",
      window: "Minute",
    },
    {
      field: "pushDevice",
      name: "push_device",
      setting: "Push notification registrations and removals",
      window: "Minute",
    },
    {
      field: "follow",
      name: "follow",
      setting: "Follows and unfollows",
      window: "Minute",
    },
    {
      field: "profileUpdate",
      name: "profile_update",
      setting: "Profile changes",
      window: "Minute",
    },
    {
      field: "markAsRead",
      name: "mark_as_read",
      setting: "Marks as read",
      window: "Minute",
    },
    {
      field: "readingProgress",
      name: "reading_progress",
      setting: "Reading progress saves",
      window: "Minute",
    },
    {
      field: "commentWithdrawal",
      name: "comment_withdrawal",
      setting: "Comment withdrawals",
      window: "Minute",
    },
    {
      field: "seriesRemainderCheckout",
      name: "series_remainder_checkout",
      setting: "Checkouts of the rest of a series",
      window: "Minute",
    },
    {
      field: "subscriptionCheckout",
      name: "subscription_checkout",
      setting: "Subscriptions started",
      window: "Minute",
    },
    {
      field: "coinPayment",
      name: "coin_payment",
      setting: "Coin payments",
      window: "Minute",
    },
    {
      field: "purchaseCheckout",
      name: "purchase_checkout",
      setting: "Purchases started",
      window: "Minute",
    },
    {
      field: "promotionCodeAttempt",
      name: "promotion_code_attempt",
      setting: "Promotion code lookups",
      window: "Minute",
    },
    {
      field: "dataExport",
      name: "data_export",
      setting: "Data download requests",
      window: "Hour",
    },
    {
      field: "apiKeyRequest",
      name: "api_key_request",
      setting: "API key requests",
      window: "Minute",
    },
    {
      field: "contentViewPerClient",
      name: "content_view_per_client",
      setting: "Page views recorded",
      window: "Minute",
    },
    {
      field: "paymentWebhookPerClient",
      name: "payment_webhook_per_client",
      setting: "Unsigned payment notifications",
      window: "Minute",
    },
    {
      field: "inboundEmailRepliesPerMessage",
      name: "inbound_email_replies_per_message",
      setting: "Mailed replies stored per contact message",
      window: "Hour",
    },
    {
      field: "inboundEmailRepliesPerTenant",
      name: "inbound_email_replies_per_tenant",
      setting: "Mailed replies stored per tenant",
      window: "Hour",
    },
  ])("the $setting limit", ({ field, name, setting, window }) => {
    const shorter = `${name}_per_${window.toLowerCase()}`;

    it("reads both of its values", async () => {
      const result = await parseRateLimits({
        [`${name}_per_day`]: "70",
        [shorter]: "7",
      });

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({
        [`${field}PerDay`]: 70,
        [`${field}Per${window}`]: 7,
      });
    });

    it("refuses a daily value below the shorter window's and names the limit", async () => {
      const result = await parseRateLimits({
        [`${name}_per_day`]: "6",
        [shorter]: "7",
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.message)).toContain(
        `The daily limit for ${setting} must be at least its per-${window.toLowerCase()} limit.`
      );
    });

    it("refuses a value of zero", async () => {
      const result = await parseRateLimits({ [shorter]: "0" });

      expect(result.success).toBe(false);
    });
  });

  it("reads the sign-in attempt limits", async () => {
    const result = await parseRateLimits({
      login_attempts_per_account_per_day: "70",
      login_attempts_per_account_per_minute: "7",
      login_attempts_per_source_per_day: "400",
      login_attempts_per_source_per_hour: "40",
    });

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      loginAttemptsPerAccountPerDay: 70,
      loginAttemptsPerAccountPerMinute: 7,
      loginAttemptsPerSourcePerDay: 400,
      loginAttemptsPerSourcePerHour: 40,
    });
  });

  it("refuses a daily sign-in attempt limit per address below the per-minute one", async () => {
    const result = await parseRateLimits({
      login_attempts_per_account_per_day: "4",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      "The daily limit for Sign-in attempts per address must be at least its per-minute limit."
    );
  });

  it("refuses a daily failed sign-in limit per source below the hourly one", async () => {
    const result = await parseRateLimits({
      login_attempts_per_source_per_day: "29",
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      "The daily limit for Failed sign-ins per source must be at least its per-hour limit."
    );
  });

  it.each([
    "login_attempts_per_account_per_minute",
    "login_attempts_per_account_per_day",
    "login_attempts_per_source_per_hour",
    "login_attempts_per_source_per_day",
  ])("refuses zero as %s", async (name) => {
    const result = await parseRateLimits({ [name]: "0" });

    expect(result.success).toBe(false);
  });

  it("reads the anonymous read limits", async () => {
    const result = await parseRateLimits({
      anonymous_read_images_per_10_seconds: "1200",
      anonymous_read_public_api_per_10_seconds: "320",
      anonymous_read_search_per_10_seconds: "40",
    });

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      anonymousReadImages: 1200,
      anonymousReadPublicApi: 320,
      anonymousReadSearch: 40,
    });
  });

  // The server refuses a read limit below what the edge admits from one
  // client in 10 seconds, so the edge stays the first to refuse a reader.
  it.each([
    [
      "anonymous_read_public_api_per_10_seconds",
      "319",
      "Enter a whole number of at least 320 for Public API calls, which is what the edge admits from one client in 10 seconds.",
    ],
    [
      "anonymous_read_search_per_10_seconds",
      "39",
      "Enter a whole number of at least 40 for Catalog searches, which is what the edge admits from one client in 10 seconds.",
    ],
    [
      "anonymous_read_images_per_10_seconds",
      "1199",
      "Enter a whole number of at least 1,200 for Images, which is what the edge admits from one client in 10 seconds.",
    ],
  ])("refuses %s below what the edge admits", async (name, value, message) => {
    const result = await parseRateLimits({ [name]: value });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      message
    );
  });
});

const parseSecuritySettings = async (fields: Record<string, string>) => {
  const data = new FormData();

  for (const [name, value] of Object.entries({ revision: "3", ...fields })) {
    data.set(name, value);
  }

  const schema = await securitySettingsFormSchema("en");

  return schema.safeParse(toFormDataInput(data, securitySettingsFormFields));
};

describe("securitySettingsFormSchema", () => {
  // A checkbox that is not ticked is left out of the form altogether.
  it("reads a ticked switch as on and one left out as off", async () => {
    const result = await parseSecuritySettings({
      mfa_required_for_tenant_admin: "on",
      tenant_coins_allowed: "on",
    });

    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      disposableEmailDomainsUrl: "",
      mfaRequiredForPlatformOperator: false,
      mfaRequiredForTenantAdmin: true,
      revision: 3n,
      tenantCoinsAllowed: true,
    });
  });

  it("reads an empty list URL as no list", async () => {
    const result = await parseSecuritySettings({
      disposable_email_domains_url: "  ",
    });

    expect(result.success).toBe(true);
    expect(result.data?.disposableEmailDomainsUrl).toBe("");
  });

  it("reads a list URL with the spaces around it dropped", async () => {
    const result = await parseSecuritySettings({
      disposable_email_domains_url:
        " https://lists.example.com/disposable.conf ",
    });

    expect(result.success).toBe(true);
    expect(result.data?.disposableEmailDomainsUrl).toBe(
      "https://lists.example.com/disposable.conf"
    );
  });

  it.each([
    ["a relative path", "lists/disposable.conf"],
    ["another scheme", "file:///etc/disposable.conf"],
    ["a URL past 2048 bytes", `https://lists.example.com/${"a".repeat(2048)}`],
    // 700 characters, but 2100 bytes in UTF-8, which is what the server counts.
    [
      "a URL past 2048 bytes in UTF-8",
      `https://lists.example.com/${"あ".repeat(700)}`,
    ],
    // The WHATWG parser finds a host in both; Go's net/url finds none.
    ["a URL with no slashes after the scheme", "https:lists.example.com/file"],
    ["a URL with three slashes", "https:///lists.example.com/file"],
    ["a URL with a broken escape", "https://lists.example.com/%zz.conf"],
  ])("refuses %s as the list URL", async (_name, value) => {
    const result = await parseSecuritySettings({
      disposable_email_domains_url: value,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      "Enter an http or https URL for the disposable email domain list, or leave it empty."
    );
  });
});

const retentionValues = {
  content_event_days: "90",
  daily_ranking_snapshot_days: "90",
  revision: "3",
  weekly_ranking_snapshot_days: "400",
  withdrawn_comment_days: "180",
};

const parseRetention = async (fields: Record<string, string>) => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    ...retentionValues,
    ...fields,
  })) {
    data.set(name, value);
  }

  const schema = await retentionDefaultsFormSchema("en");

  return schema.safeParse(toFormDataInput(data, retentionDefaultsFormFields));
};

describe("retentionDefaultsFormSchema", () => {
  it("accepts a content-event period at the lower bound", async () => {
    const result = await parseRetention({ content_event_days: "30" });

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ contentEventDays: 30 });
  });

  it("refuses a content-event period below the lower bound and names it", async () => {
    const result = await parseRetention({ content_event_days: "29" });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "Enter a whole number of days from 30 through 36500 for Content events (days). Recommendations and statistics are built from content events, so they are kept for at least 30 days.",
    ]);
  });

  it("keeps a lower bound of one day for the other periods", async () => {
    const result = await parseRetention({ withdrawn_comment_days: "1" });

    expect(result.success).toBe(true);
  });
});

const communityValues = {
  comment_post_per_day: "100",
  comment_post_per_minute: "10",
  comment_report_per_day: "50",
  comment_report_per_minute: "10",
  contact_message_per_account_per_day: "10",
  contact_message_per_account_per_hour: "3",
  contact_message_per_client_per_day: "30",
  contact_message_per_client_per_hour: "10",
  duplicate_comment_window_minutes: "10",
  episode_rating_per_day: "300",
  episode_rating_per_minute: "30",
  notification_settings_per_day: "300",
  notification_settings_per_minute: "30",
  revision: "3",
  viewer_preferences_per_day: "300",
  viewer_preferences_per_minute: "30",
};

const parseCommunity = async (fields: Record<string, string>) => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    ...communityValues,
    ...fields,
  })) {
    data.set(name, value);
  }

  const schema = await communityLimitsFormSchema("en");

  return schema.safeParse(toFormDataInput(data, communityLimitsFormFields));
};

describe("communityLimitsFormSchema", () => {
  describe.each([
    {
      field: "commentPost",
      name: "comment_post",
      setting: "Comment posting",
      window: "Minute",
    },
    {
      field: "commentReport",
      name: "comment_report",
      setting: "Comment reporting",
      window: "Minute",
    },
    {
      field: "contactPerAccount",
      name: "contact_message_per_account",
      setting: "Contact messages per account",
      window: "Hour",
    },
    {
      field: "contactPerClient",
      name: "contact_message_per_client",
      setting: "Contact messages per client",
      window: "Hour",
    },
    {
      field: "episodeRating",
      name: "episode_rating",
      setting: "Episode ratings",
      window: "Minute",
    },
    {
      field: "notificationSettings",
      name: "notification_settings",
      setting: "Notification settings updates",
      window: "Minute",
    },
    {
      field: "viewerPreferences",
      name: "viewer_preferences",
      setting: "Viewer preference updates",
      window: "Minute",
    },
  ])("the $setting limit", ({ field, name, setting, window }) => {
    const shorter = `${name}_per_${window.toLowerCase()}`;

    it("reads both of its values", async () => {
      const result = await parseCommunity({
        [`${name}_per_day`]: "70",
        [shorter]: "7",
      });

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({
        [`${field}PerDay`]: 70,
        [`${field}Per${window}`]: 7,
      });
    });

    it("refuses a daily value below the shorter window's and names the limit", async () => {
      const result = await parseCommunity({
        [`${name}_per_day`]: "6",
        [shorter]: "7",
      });

      expect(result.success).toBe(false);
      expect(result.error?.issues.map((issue) => issue.message)).toContain(
        `The daily limit for ${setting} must be at least its per-${window.toLowerCase()} limit.`
      );
    });

    it("refuses a value of zero", async () => {
      const result = await parseCommunity({ [shorter]: "0" });

      expect(result.success).toBe(false);
    });
  });

  it.each([
    ["one minute", "1", 1],
    ["one week", "10080", 10_080],
  ])(
    "reads a duplicate comment window of %s",
    async (_name, value, minutes) => {
      const result = await parseCommunity({
        duplicate_comment_window_minutes: value,
      });

      expect(result.success).toBe(true);
      expect(result.data?.duplicateCommentWindowMinutes).toBe(minutes);
    }
  );

  it.each([
    ["zero", "0"],
    ["more than a week", "10081"],
    ["nothing", ""],
  ])("refuses a duplicate comment window of %s", async (_name, value) => {
    const result = await parseCommunity({
      duplicate_comment_window_minutes: value,
    });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      "Enter a whole number from 1 through 10080 for the duplicate comment window.",
    ]);
  });
});

describe("the revision a form was rendered at", () => {
  it.each([
    {
      form: "security",
      parse: async () => {
        const schema = await securitySettingsFormSchema("en");

        return schema.safeParse(
          toFormDataInput(new FormData(), securitySettingsFormFields)
        );
      },
    },
    {
      form: "rate limits",
      parse: async () => {
        const schema = await rateLimitsFormSchema("en");

        return schema.safeParse(
          toFormDataInput(new FormData(), rateLimitsFormFields)
        );
      },
    },
    {
      form: "community limits",
      parse: async () => {
        const schema = await communityLimitsFormSchema("en");

        return schema.safeParse(
          toFormDataInput(new FormData(), communityLimitsFormFields)
        );
      },
    },
    {
      form: "retention defaults",
      parse: async () => {
        const schema = await retentionDefaultsFormSchema("en");

        return schema.safeParse(
          toFormDataInput(new FormData(), retentionDefaultsFormFields)
        );
      },
    },
  ])("is asked for when the $form form leaves it out", async ({ parse }) => {
    const result = await parse();

    expect(result.error?.issues).toContainEqual(
      expect.objectContaining({
        message: "Reload the screen before saving.",
        path: ["revision"],
      })
    );
  });
});
