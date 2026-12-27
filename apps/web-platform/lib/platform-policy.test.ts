import {
  BadRequestSchema,
  Code,
  ConnectError,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMessagesFor } from "./messages";
import {
  getPlatformPolicy,
  getPlatformRetentionDefaults,
  platformPolicyCacheTag,
  platformRetentionDefaultsCacheTag,
  updatePlatformCommunityLimits,
  updatePlatformRateLimits,
  updatePlatformRetentionDefaults,
  updatePlatformSecuritySettings,
} from "./platform-policy";
import type {
  PlatformCommunityLimits,
  PlatformRateLimits,
  PlatformRetentionDefaults,
  PlatformSecuritySettings,
} from "./platform-policy";

// The RPCs that ask for a re-authentication carry the session alone here: the
// step-up token beside it is read from a cookie these tests do not set.
vi.mock("./step-up", () => ({
  stepUpCallOptions: (sessionId: string) =>
    Promise.resolve({ headers: { Authorization: `Bearer ${sessionId}` } }),
}));

const {
  mockCacheLife,
  mockCacheTag,
  mockGetLocale,
  mockGetPlatformPolicy,
  mockGetPlatformRetentionDefaults,
  mockResolveAccessToken,
  mockUpdatePlatformPolicy,
  mockUpdatePlatformRetentionDefaults,
  mockVerifyPlatformSession,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetLocale: vi.fn(),
  mockGetPlatformPolicy: vi.fn(),
  mockGetPlatformRetentionDefaults: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockUpdatePlatformPolicy: vi.fn(),
  mockUpdatePlatformRetentionDefaults: vi.fn(),
  mockVerifyPlatformSession: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./auth-session", () => ({
  verifyPlatformSession: mockVerifyPlatformSession,
}));

vi.mock("./locale", () => ({
  getLocale: mockGetLocale,
}));

vi.mock("./api-client", () => ({
  SHARED_READ_CACHE_LIFE: "minutes",
  apiClient: {
    policy: {
      getPlatformPolicy: mockGetPlatformPolicy,
      getPlatformRetentionDefaults: mockGetPlatformRetentionDefaults,
      updatePlatformPolicy: mockUpdatePlatformPolicy,
      updatePlatformRetentionDefaults: mockUpdatePlatformRetentionDefaults,
    },
  },
  buildSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

const serviceHeaders = { headers: { Authorization: "Bearer service-token" } };

/** What `dropFailedCacheEntry` sets: the entry is never stored. */
const droppedEntry = { expire: 0, revalidate: 0, stale: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  mockGetLocale.mockResolvedValue("en");
  mockVerifyPlatformSession.mockResolvedValue({
    name: "Admin",
    publicId: "usr_1",
    role: "platform_super_admin",
  });
});

describe("getPlatformPolicy", () => {
  it("reads the policy with the service credential under the policy tag", async () => {
    mockGetPlatformPolicy.mockResolvedValueOnce({
      policy: { mfaRequiredForTenantAdmin: true },
      revision: 7n,
    });

    await expect(getPlatformPolicy()).resolves.toMatchObject({
      ok: true,
      revision: 7n,
      values: { security: { mfaRequiredForTenantAdmin: true } },
    });
    expect(mockGetPlatformPolicy).toHaveBeenCalledWith({}, serviceHeaders);
    expect(platformPolicyCacheTag).toBe("platform:policy");
    expect(mockCacheTag).toHaveBeenCalledWith(platformPolicyCacheTag);
    // Refreshed after a minute: `publiractl policy` writes the row straight
    // to Postgres, which clears no tag here.
    expect(mockCacheLife).toHaveBeenCalledWith("minutes");
  });

  it("leaves the API uncalled when the session is rejected", async () => {
    mockVerifyPlatformSession.mockRejectedValueOnce(
      new Error("NEXT_REDIRECT:/login")
    );

    await expect(getPlatformPolicy()).rejects.toThrow(/NEXT_REDIRECT/u);
    expect(mockGetPlatformPolicy).not.toHaveBeenCalled();
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetPlatformPolicy.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(getPlatformPolicy()).rejects.toThrow(
      "Could not load policy settings. Reload and try again."
    );
    expect(mockCacheLife).toHaveBeenCalledWith(droppedEntry);
  });

  it("words a failure in the operator's locale", async () => {
    mockGetPlatformPolicy.mockRejectedValueOnce(
      new ConnectError("upstream down", Code.Unavailable)
    );

    await expect(getPlatformPolicy()).resolves.toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
    });
  });

  it("reads the disposable email domain list URL as part of the security policy", async () => {
    mockGetPlatformPolicy.mockResolvedValueOnce({
      policy: { disposableEmailDomainsUrl: "https://lists.example.com/d.conf" },
      revision: 2n,
    });

    await expect(getPlatformPolicy()).resolves.toMatchObject({
      values: {
        security: {
          disposableEmailDomainsUrl: "https://lists.example.com/d.conf",
        },
      },
    });
  });

  it("reads the anonymous read limits as part of the security policy", async () => {
    mockGetPlatformPolicy.mockResolvedValueOnce({
      policy: {
        anonymousReadLimits: { images: 2400, publicApi: 640, search: 80 },
      },
      revision: 5n,
    });

    await expect(getPlatformPolicy()).resolves.toMatchObject({
      values: {
        security: {
          anonymousReadLimits: { images: 2400, publicApi: 640, search: 80 },
        },
      },
    });
  });

  // A server older than the allowance answers without the field, and a fresh
  // install has never saved it: both read as off.
  it("reads the reader limits as part of the security policy", async () => {
    mockGetPlatformPolicy.mockResolvedValueOnce({
      policy: {
        apiKeyRequest: { perDay: 90_000, perMinute: 500 },
        contentViewPerClient: { perDay: 2000, perMinute: 40 },
        dataExport: { perDay: 3, perHour: 2 },
        inboundEmailRepliesPerMessage: { perDay: 25, perHour: 5 },
        inboundEmailRepliesPerTenant: { perDay: 2500, perHour: 250 },
        promotionCodeAttempt: { perDay: 31, perMinute: 8 },
      },
      revision: 2n,
    });

    await expect(getPlatformPolicy()).resolves.toMatchObject({
      values: {
        security: {
          apiKeyRequest: { perDay: 90_000, perMinute: 500 },
          contentViewPerClient: { perDay: 2000, perMinute: 40 },
          dataExport: { perDay: 3, perHour: 2 },
          inboundEmailRepliesPerMessage: { perDay: 25, perHour: 5 },
          inboundEmailRepliesPerTenant: { perDay: 2500, perHour: 250 },
          promotionCodeAttempt: { perDay: 31, perMinute: 8 },
        },
      },
    });
  });

  it("reads the tenant coin allowance, off when the answer leaves it out", async () => {
    mockGetPlatformPolicy.mockResolvedValueOnce({
      policy: { tenantCoinsAllowed: true },
      revision: 3n,
    });
    await expect(getPlatformPolicy()).resolves.toMatchObject({
      values: { security: { tenantCoinsAllowed: true } },
    });

    mockGetPlatformPolicy.mockResolvedValueOnce({ policy: {}, revision: 0n });
    await expect(getPlatformPolicy()).resolves.toMatchObject({
      values: { security: { tenantCoinsAllowed: false } },
    });
  });
});

const listUrl = "https://lists.example.com/disposable.conf";

/** What the security screen submits, requiring two-step verification of operators. */
const securitySettings: PlatformSecuritySettings = {
  disposableEmailDomainsUrl: "",
  mfaRequiredForPlatformOperator: true,
  mfaRequiredForTenantAdmin: false,
  tenantCoinsAllowed: false,
};

/** What the rate limit screen submits. */
const rateLimits: PlatformRateLimits = {
  anonymousReadLimits: { images: 2400, publicApi: 640, search: 80 },
  apiKeyRequest: { perDay: 100_000, perMinute: 600 },
  coinPayment: { perDay: 500, perMinute: 20 },
  contentViewPerClient: { perDay: 3000, perMinute: 60 },
  dataExport: { perDay: 1, perHour: 1 },
  iconChange: { perDay: 20, perMinute: 5 },
  identityLink: { perDay: 20, perMinute: 5 },
  inboundEmailRepliesPerMessage: { perDay: 30, perHour: 10 },
  inboundEmailRepliesPerTenant: { perDay: 3000, perHour: 300 },
  legalPageAgreement: { perDay: 50, perMinute: 10 },
  loginAttemptsPerAccount: { perDay: 50, perMinute: 5 },
  loginAttemptsPerSource: { perDay: 300, perHour: 30 },
  mailRequestsPerAddress: { perDay: 20, perHour: 5 },
  mailRequestsPerSource: { perDay: 150, perHour: 30 },
  passkey: { perDay: 50, perMinute: 10 },
  passwordVerification: { perDay: 50, perMinute: 5 },
  paymentWebhookPerClient: { perDay: 10_000, perMinute: 120 },
  promotionCodeAttempt: { perDay: 30, perMinute: 5 },
  purchaseCheckout: { perDay: 100, perMinute: 10 },
  pushDevice: { perDay: 50, perMinute: 10 },
  follow: { perDay: 300, perMinute: 30 },
  profileUpdate: { perDay: 50, perMinute: 10 },
  markAsRead: { perDay: 1000, perMinute: 60 },
  readingProgress: { perDay: 3000, perMinute: 60 },
  commentWithdrawal: { perDay: 100, perMinute: 10 },
  seriesRemainderCheckout: { perDay: 50, perMinute: 10 },
  storePurchaseConfirmation: { perDay: 100, perMinute: 10 },
  subscriptionCheckout: { perDay: 50, perMinute: 10 },
  waitFreeTicketUse: { perDay: 100, perMinute: 10 },
};

/** A stored policy that names a list, as `GetPlatformPolicy` answers it. */
const storedPolicy = {
  anonymousReadLimits: { images: 3000, publicApi: 700, search: 90 },
  apiKeyRequest: { perDay: 90_000, perMinute: 500 },
  coinPayment: { perDay: 600, perMinute: 30 },
  communityLimitDefaults: {
    commentPost: { perDay: 100, perMinute: 10 },
    duplicateCommentWindowMinutes: 10,
  },
  contentViewPerClient: { perDay: 2000, perMinute: 40 },
  dataExport: { perDay: 3, perHour: 2 },
  disposableEmailDomainsUrl: listUrl,
  iconChange: { perDay: 25, perMinute: 6 },
  identityLink: { perDay: 26, perMinute: 7 },
  inboundEmailRepliesPerMessage: { perDay: 25, perHour: 5 },
  inboundEmailRepliesPerTenant: { perDay: 2500, perHour: 250 },
  legalPageAgreement: { perDay: 60, perMinute: 11 },
  loginAttemptsPerAccount: { perDay: 60, perMinute: 6 },
  loginAttemptsPerSource: { perDay: 400, perHour: 40 },
  mfaRequiredForPlatformOperator: true,
  mfaRequiredForTenantAdmin: true,
  passkey: { perDay: 61, perMinute: 12 },
  passwordVerification: { perDay: 50, perMinute: 5 },
  paymentWebhookPerClient: { perDay: 9000, perMinute: 90 },
  promotionCodeAttempt: { perDay: 31, perMinute: 8 },
  purchaseCheckout: { perDay: 101, perMinute: 13 },
  pushDevice: { perDay: 64, perMinute: 16 },
  follow: { perDay: 310, perMinute: 31 },
  profileUpdate: { perDay: 51, perMinute: 11 },
  markAsRead: { perDay: 1001, perMinute: 61 },
  readingProgress: { perDay: 3001, perMinute: 62 },
  commentWithdrawal: { perDay: 101, perMinute: 12 },
  seriesRemainderCheckout: { perDay: 62, perMinute: 14 },
  subscriptionCheckout: { perDay: 63, perMinute: 15 },
  tenantCoinsAllowed: true,
};

const community: PlatformCommunityLimits = {
  commentPost: { perDay: 40, perMinute: 4 },
  commentReport: { perDay: 50, perMinute: 10 },
  contactMessagePerAccount: { perDay: 10, perHour: 3 },
  contactMessagePerClient: { perDay: 30, perHour: 10 },
  duplicateCommentWindowMinutes: 10,
  episodeRating: { perDay: 300, perMinute: 30 },
  notificationSettings: { perDay: 300, perMinute: 30 },
  viewerPreferences: { perDay: 300, perMinute: 30 },
};

describe("savePlatformPolicy", () => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue("session-1");
    mockGetPlatformPolicy.mockResolvedValue({
      policy: storedPolicy,
      revision: 4n,
    });
    mockUpdatePlatformPolicy.mockResolvedValue({});
  });

  // `UpdatePlatformPolicy` writes the whole row, so a value this screen does
  // not edit has to be sent back as read, or the save would clear it.
  it("keeps the stored list URL, sign-in attempt limits, read limits, MFA requirements, and coin allowance when the community limits are saved", async () => {
    await expect(
      updatePlatformCommunityLimits(community, 4n, "en")
    ).resolves.toEqual({ ok: true });

    expect(mockUpdatePlatformPolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedRevision: 4n,
        policy: expect.objectContaining({
          anonymousReadLimits: { images: 3000, publicApi: 700, search: 90 },
          disposableEmailDomainsUrl: listUrl,
          loginAttemptsPerAccount: { perDay: 60, perMinute: 6 },
          loginAttemptsPerSource: { perDay: 400, perHour: 40 },
          mfaRequiredForPlatformOperator: true,
          mfaRequiredForTenantAdmin: true,
          tenantCoinsAllowed: true,
        }),
      }),
      { headers: { Authorization: "Bearer session-1" } }
    );
  });

  // A stale revision and an install that cannot seal an authenticator share
  // failed_precondition; only the field names which one it was.
  it("keeps the stored reader limits when the community limits are saved", async () => {
    await updatePlatformCommunityLimits(community, 4n, "en");

    expect(mockUpdatePlatformPolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        policy: expect.objectContaining({
          apiKeyRequest: storedPolicy.apiKeyRequest,
          coinPayment: storedPolicy.coinPayment,
          contentViewPerClient: storedPolicy.contentViewPerClient,
          dataExport: storedPolicy.dataExport,
          iconChange: storedPolicy.iconChange,
          identityLink: storedPolicy.identityLink,
          inboundEmailRepliesPerMessage:
            storedPolicy.inboundEmailRepliesPerMessage,
          inboundEmailRepliesPerTenant:
            storedPolicy.inboundEmailRepliesPerTenant,
          legalPageAgreement: storedPolicy.legalPageAgreement,
          passkey: storedPolicy.passkey,
          paymentWebhookPerClient: storedPolicy.paymentWebhookPerClient,
          promotionCodeAttempt: storedPolicy.promotionCodeAttempt,
          purchaseCheckout: storedPolicy.purchaseCheckout,
          pushDevice: storedPolicy.pushDevice,
          follow: storedPolicy.follow,
          profileUpdate: storedPolicy.profileUpdate,
          markAsRead: storedPolicy.markAsRead,
          readingProgress: storedPolicy.readingProgress,
          commentWithdrawal: storedPolicy.commentWithdrawal,
          seriesRemainderCheckout: storedPolicy.seriesRemainderCheckout,
          subscriptionCheckout: storedPolicy.subscriptionCheckout,
        }),
      }),
      expect.anything()
    );
  });

  it("says why the operator requirement cannot be switched on rather than reporting a conflict", async () => {
    mockUpdatePlatformPolicy.mockRejectedValueOnce(
      new ConnectError(
        "secret manager is not configured",
        Code.FailedPrecondition,
        undefined,
        [
          {
            desc: BadRequestSchema,
            value: {
              fieldViolations: [
                { field: "policy.mfa_required_for_platform_operator" },
              ],
            },
          },
        ]
      )
    );
    const t = await getMessagesFor("en");

    await expect(
      updatePlatformSecuritySettings(securitySettings, 4n, "en")
    ).resolves.toEqual({
      message: t(
        "platform.policy.security.errors.mfa_required_for_platform_operator_unavailable"
      ),
      ok: false,
    });

    mockUpdatePlatformPolicy.mockRejectedValueOnce(
      new ConnectError("revision moved", Code.FailedPrecondition)
    );
    await expect(
      updatePlatformSecuritySettings(securitySettings, 4n, "en")
    ).resolves.toEqual({
      message: t("platform.policy.errors.save_conflict"),
      ok: false,
    });
  });

  // The screen mirrors the least each limit may be, but a server whose edge
  // allowances have since grown refuses by the field, and the setting is named.
  it("names the read limit the server refused below what the edge admits", async () => {
    mockUpdatePlatformPolicy.mockRejectedValueOnce(
      new ConnectError(
        "policy.anonymous_read_limits.search must be at least 40",
        Code.InvalidArgument,
        undefined,
        [
          {
            desc: BadRequestSchema,
            value: {
              fieldViolations: [
                { field: "policy.anonymous_read_limits.search" },
              ],
            },
          },
        ]
      )
    );

    await expect(
      updatePlatformRateLimits(rateLimits, 4n, "en")
    ).resolves.toEqual({
      message:
        "The limit for Catalog searches is below what the edge admits from one client in 10 seconds, so nothing was saved. Enter a larger value.",
      ok: false,
    });
  });

  // The server keeps the stored allowance only when the field is left out, so
  // the screen sends `false` rather than omitting it, or it could never turn
  // the allowance off.
  it("sends the coin allowance the security screen saves, off as well as on", async () => {
    await updatePlatformSecuritySettings(securitySettings, 4n, "en");
    expect(mockUpdatePlatformPolicy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        policy: expect.objectContaining({ tenantCoinsAllowed: false }),
      }),
      expect.anything()
    );

    await updatePlatformSecuritySettings(
      { ...securitySettings, tenantCoinsAllowed: true },
      4n,
      "en"
    );
    expect(mockUpdatePlatformPolicy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        policy: expect.objectContaining({ tenantCoinsAllowed: true }),
      }),
      expect.anything()
    );
  });

  it("sends the list URL and the operator MFA requirement the security screen saves", async () => {
    await updatePlatformSecuritySettings(securitySettings, 4n, "en");

    expect(mockUpdatePlatformPolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        policy: expect.objectContaining({
          disposableEmailDomainsUrl: "",
          mfaRequiredForPlatformOperator: true,
        }),
      }),
      expect.anything()
    );
  });

  // Each page saves only what it shows, so the other's values go back as read.
  it("keeps the stored limits and community limits when the security screen saves", async () => {
    await updatePlatformSecuritySettings(securitySettings, 4n, "en");

    expect(mockUpdatePlatformPolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        policy: expect.objectContaining({
          anonymousReadLimits: storedPolicy.anonymousReadLimits,
          apiKeyRequest: storedPolicy.apiKeyRequest,
          communityLimitDefaults: expect.objectContaining({
            commentPost: storedPolicy.communityLimitDefaults.commentPost,
          }),
          follow: storedPolicy.follow,
          loginAttemptsPerSource: storedPolicy.loginAttemptsPerSource,
        }),
      }),
      expect.anything()
    );
  });

  it("keeps the stored list URL, MFA requirements, and coin allowance when the rate limits are saved", async () => {
    await expect(
      updatePlatformRateLimits(rateLimits, 4n, "en")
    ).resolves.toEqual({ ok: true });

    expect(mockUpdatePlatformPolicy).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedRevision: 4n,
        policy: expect.objectContaining({
          anonymousReadLimits: rateLimits.anonymousReadLimits,
          communityLimitDefaults: expect.objectContaining({
            commentPost: storedPolicy.communityLimitDefaults.commentPost,
          }),
          disposableEmailDomainsUrl: listUrl,
          follow: rateLimits.follow,
          mfaRequiredForPlatformOperator: true,
          mfaRequiredForTenantAdmin: true,
          tenantCoinsAllowed: true,
        }),
      }),
      expect.anything()
    );
  });
});

describe("getPlatformRetentionDefaults", () => {
  it("reads the defaults with the service credential under their own tag", async () => {
    mockGetPlatformRetentionDefaults.mockResolvedValueOnce({
      defaults: { contentEventDays: 90 },
      revision: 2n,
    });

    await expect(getPlatformRetentionDefaults()).resolves.toMatchObject({
      ok: true,
      revision: 2n,
      values: { contentEventDays: 90 },
    });
    expect(mockGetPlatformRetentionDefaults).toHaveBeenCalledWith(
      {},
      serviceHeaders
    );
    expect(platformRetentionDefaultsCacheTag).toBe(
      "platform:retention-defaults"
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      platformRetentionDefaultsCacheTag
    );
    expect(mockCacheLife).toHaveBeenCalledWith("minutes");
  });

  it("leaves the API uncalled when the session is rejected", async () => {
    mockVerifyPlatformSession.mockRejectedValueOnce(
      new Error("NEXT_REDIRECT:/login")
    );

    await expect(getPlatformRetentionDefaults()).rejects.toThrow(
      /NEXT_REDIRECT/u
    );
    expect(mockGetPlatformRetentionDefaults).not.toHaveBeenCalled();
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetPlatformRetentionDefaults.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(getPlatformRetentionDefaults()).rejects.toThrow(
      "Could not load policy settings. Reload and try again."
    );
    expect(mockCacheLife).toHaveBeenCalledWith(droppedEntry);
  });
});

describe("updatePlatformRetentionDefaults", () => {
  const defaults: PlatformRetentionDefaults = {
    contentEventDays: 90,
    dailyRankingSnapshotDays: 91,
    weeklyRankingSnapshotDays: 400,
    withdrawnCommentDays: 180,
  };

  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue("session-1");
  });

  it("sends every period with the revision the screen was rendered at", async () => {
    mockUpdatePlatformRetentionDefaults.mockResolvedValueOnce({});

    await expect(
      updatePlatformRetentionDefaults(defaults, 4n, "en")
    ).resolves.toEqual({ ok: true });

    expect(mockUpdatePlatformRetentionDefaults).toHaveBeenCalledWith(
      {
        defaults: {
          contentEventDays: 90,
          dailyRankingSnapshotDays: 91,
          weeklyRankingSnapshotDays: 400,
          withdrawnCommentDays: 180,
        },
        expectedRevision: 4n,
      },
      { headers: { Authorization: "Bearer session-1" } }
    );
  });

  it("leaves the API uncalled without a session", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");

    await expect(
      updatePlatformRetentionDefaults(defaults, 4n, "en")
    ).resolves.toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
    expect(mockUpdatePlatformRetentionDefaults).not.toHaveBeenCalled();
  });

  it("reports a stale revision as another operator's save", async () => {
    mockUpdatePlatformRetentionDefaults.mockRejectedValueOnce(
      new ConnectError("revision moved", Code.FailedPrecondition)
    );

    await expect(
      updatePlatformRetentionDefaults(defaults, 4n, "en")
    ).resolves.toEqual({
      message:
        "Another operator changed these settings, so nothing was saved. Reload and try again.",
      ok: false,
    });
  });
});
