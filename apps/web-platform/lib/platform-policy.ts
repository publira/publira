import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
} from "@publira/api-client/errors";
import type {
  AnonymousReadLimits,
  CommunityLimitDefaults,
  HourDayLimit,
  MinuteDayLimit,
  PlatformPolicy as RawPlatformPolicyMessage,
  RetentionPeriods,
} from "@publira/api-client/platform/types";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import {
  dropFailedCacheEntry,
  settleCachedRead,
} from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import {
  SHARED_READ_CACHE_LIFE,
  apiClient,
  buildSessionHeaders,
  withServiceHeaders,
} from "./api-client";
import { verifyPlatformSession } from "./auth-session";
import { getLocale } from "./locale";
import { getMessagesFor } from "./messages";
import { rethrowReauthenticationRequiredRpcError } from "./reauthentication";
import { resolveAccessToken } from "./session";
import { stepUpCallOptions } from "./step-up";

export interface MinuteDay {
  perDay: number;
  perMinute: number;
}

export interface HourDay {
  perDay: number;
  perHour: number;
}

/** Reads one client may make of a storefront in 10 seconds without signing in. */
export interface ReadLimits {
  images: number;
  publicApi: number;
  search: number;
}

export interface PlatformSecurityPolicy {
  anonymousReadLimits: ReadLimits;
  apiKeyRequest: MinuteDay;
  coinPayment: MinuteDay;
  /** Comments one reader may withdraw. */
  commentWithdrawal: MinuteDay;
  /** Page views one client may have recorded, signed in or not. */
  contentViewPerClient: MinuteDay;
  dataExport: HourDay;
  /** Where the disposable email domain list is read from; empty for none. */
  disposableEmailDomainsUrl: string;
  /** Follows and unfollows one reader may make, counted together. */
  follow: MinuteDay;
  iconChange: MinuteDay;
  identityLink: MinuteDay;
  /**
   * Replies mailed back to one contact message that the inbound email
   * webhook may store under it.
   */
  inboundEmailRepliesPerMessage: HourDay;
  /**
   * Mailed replies the inbound email webhook may store under all of one
   * tenant's contact messages together.
   */
  inboundEmailRepliesPerTenant: HourDay;
  legalPageAgreement: MinuteDay;
  loginAttemptsPerAccount: MinuteDay;
  loginAttemptsPerSource: HourDay;
  mailRequestsPerAddress: HourDay;
  mailRequestsPerSource: HourDay;
  /**
   * Announcements and notifications one reader may mark as read, one at a
   * time or all at once, counted together.
   */
  markAsRead: MinuteDay;
  mfaRequiredForPlatformOperator: boolean;
  mfaRequiredForTenantAdmin: boolean;
  passkey: MinuteDay;
  passwordVerification: MinuteDay;
  /**
   * Notifications one client may send one tenant's webhook for a payment
   * provider that signs none, each of which is read back from the provider.
   */
  paymentWebhookPerClient: MinuteDay;
  /** Changes one reader may make to their name or birth date. */
  profileUpdate: MinuteDay;
  promotionCodeAttempt: MinuteDay;
  purchaseCheckout: MinuteDay;
  /** Push devices one reader may register or remove, counted together. */
  pushDevice: MinuteDay;
  /**
   * Episodes one reader may record as read and pages they may save as where
   * they rest, counted together.
   */
  readingProgress: MinuteDay;
  seriesRemainderCheckout: MinuteDay;
  storePurchaseConfirmation: MinuteDay;
  subscriptionCheckout: MinuteDay;
  tenantCoinsAllowed: boolean;
  waitFreeTicketUse: MinuteDay;
}

/**
 * The part of the security policy the **Security** page edits: the switches
 * and the list, apart from the limits.
 */
export type PlatformSecuritySettings = Pick<
  PlatformSecurityPolicy,
  | "disposableEmailDomainsUrl"
  | "mfaRequiredForPlatformOperator"
  | "mfaRequiredForTenantAdmin"
  | "tenantCoinsAllowed"
>;

/** The part of the security policy the **Rate limits** page edits. */
export type PlatformRateLimits = Omit<
  PlatformSecurityPolicy,
  keyof PlatformSecuritySettings
>;

export interface PlatformCommunityLimits {
  commentPost: MinuteDay;
  commentReport: MinuteDay;
  contactMessagePerAccount: HourDay;
  contactMessagePerClient: HourDay;
  duplicateCommentWindowMinutes: number;
  episodeRating: MinuteDay;
  notificationSettings: MinuteDay;
  viewerPreferences: MinuteDay;
}

export interface PlatformPolicy {
  community: PlatformCommunityLimits;
  security: PlatformSecurityPolicy;
}

export interface PlatformRetentionDefaults {
  contentEventDays: number;
  dailyRankingSnapshotDays: number;
  weeklyRankingSnapshotDays: number;
  withdrawnCommentDays: number;
}

/**
 * A read of a settings row. `revision` is what the screen sends back with
 * its save; `0n` means nothing has been saved and the values are the
 * built-in defaults.
 */
export type GetPlatformSettingsRowResult<T> =
  | { ok: true; revision: bigint; values: T }
  | { message: string; ok: false };

export type SavePlatformSettingsRowResult =
  | { ok: true }
  | { message: string; ok: false };

/**
 * Tag the cached policy read carries. The security, rate limit, and community
 * screens read the same row, so one save clears all three.
 */
export const platformPolicyCacheTag = "platform:policy";

export const platformRetentionDefaultsCacheTag = "platform:retention-defaults";

type RawMinuteDay = Pick<MinuteDayLimit, "perDay" | "perMinute">;

type RawHourDay = Pick<HourDayLimit, "perDay" | "perHour">;

type RawReadLimits = Pick<
  AnonymousReadLimits,
  "images" | "publicApi" | "search"
>;

type RawCommunityLimitDefaults = Pick<
  CommunityLimitDefaults,
  | "commentPost"
  | "commentReport"
  | "contactMessagePerAccount"
  | "contactMessagePerClient"
  | "duplicateCommentWindowMinutes"
  | "episodeRating"
  | "notificationSettings"
  | "viewerPreferences"
>;

type RawPlatformPolicy = Pick<
  RawPlatformPolicyMessage,
  | "anonymousReadLimits"
  | "apiKeyRequest"
  | "coinPayment"
  | "commentWithdrawal"
  | "communityLimitDefaults"
  | "contentViewPerClient"
  | "dataExport"
  | "disposableEmailDomainsUrl"
  | "follow"
  | "iconChange"
  | "identityLink"
  | "inboundEmailRepliesPerMessage"
  | "inboundEmailRepliesPerTenant"
  | "legalPageAgreement"
  | "loginAttemptsPerAccount"
  | "loginAttemptsPerSource"
  | "mailRequestsPerAddress"
  | "mailRequestsPerSource"
  | "markAsRead"
  | "mfaRequiredForPlatformOperator"
  | "mfaRequiredForTenantAdmin"
  | "passkey"
  | "passwordVerification"
  | "paymentWebhookPerClient"
  | "profileUpdate"
  | "promotionCodeAttempt"
  | "purchaseCheckout"
  | "pushDevice"
  | "readingProgress"
  | "seriesRemainderCheckout"
  | "storePurchaseConfirmation"
  | "subscriptionCheckout"
  | "tenantCoinsAllowed"
  | "waitFreeTicketUse"
>;

type RawRetentionPeriods = Pick<
  RetentionPeriods,
  | "contentEventDays"
  | "dailyRankingSnapshotDays"
  | "weeklyRankingSnapshotDays"
  | "withdrawnCommentDays"
>;

const toMinuteDay = (limit: RawMinuteDay | undefined): MinuteDay => ({
  perDay: limit?.perDay ?? 0,
  perMinute: limit?.perMinute ?? 0,
});

const toHourDay = (limit: RawHourDay | undefined): HourDay => ({
  perDay: limit?.perDay ?? 0,
  perHour: limit?.perHour ?? 0,
});

const toReadLimits = (limits: RawReadLimits | undefined): ReadLimits => ({
  images: limits?.images ?? 0,
  publicApi: limits?.publicApi ?? 0,
  search: limits?.search ?? 0,
});

const toCommunityLimits = (
  community: RawCommunityLimitDefaults | undefined
): PlatformCommunityLimits => ({
  commentPost: toMinuteDay(community?.commentPost),
  commentReport: toMinuteDay(community?.commentReport),
  contactMessagePerAccount: toHourDay(community?.contactMessagePerAccount),
  contactMessagePerClient: toHourDay(community?.contactMessagePerClient),
  duplicateCommentWindowMinutes: community?.duplicateCommentWindowMinutes ?? 0,
  episodeRating: toMinuteDay(community?.episodeRating),
  notificationSettings: toMinuteDay(community?.notificationSettings),
  viewerPreferences: toMinuteDay(community?.viewerPreferences),
});

const toReaderLimits = (policy: RawPlatformPolicy | undefined) => ({
  coinPayment: toMinuteDay(policy?.coinPayment),
  commentWithdrawal: toMinuteDay(policy?.commentWithdrawal),
  dataExport: toHourDay(policy?.dataExport),
  follow: toMinuteDay(policy?.follow),
  iconChange: toMinuteDay(policy?.iconChange),
  identityLink: toMinuteDay(policy?.identityLink),
  legalPageAgreement: toMinuteDay(policy?.legalPageAgreement),
  markAsRead: toMinuteDay(policy?.markAsRead),
  passkey: toMinuteDay(policy?.passkey),
  profileUpdate: toMinuteDay(policy?.profileUpdate),
  promotionCodeAttempt: toMinuteDay(policy?.promotionCodeAttempt),
  purchaseCheckout: toMinuteDay(policy?.purchaseCheckout),
  pushDevice: toMinuteDay(policy?.pushDevice),
  readingProgress: toMinuteDay(policy?.readingProgress),
  seriesRemainderCheckout: toMinuteDay(policy?.seriesRemainderCheckout),
  subscriptionCheckout: toMinuteDay(policy?.subscriptionCheckout),
});

/** The limits held by a client address rather than by an account. */
const toClientLimits = (policy: RawPlatformPolicy | undefined) => ({
  contentViewPerClient: toMinuteDay(policy?.contentViewPerClient),
  paymentWebhookPerClient: toMinuteDay(policy?.paymentWebhookPerClient),
});

/** The limits on the replies the inbound email webhook stores. */
const toInboundEmailLimits = (policy: RawPlatformPolicy | undefined) => ({
  inboundEmailRepliesPerMessage: toHourDay(
    policy?.inboundEmailRepliesPerMessage
  ),
  inboundEmailRepliesPerTenant: toHourDay(policy?.inboundEmailRepliesPerTenant),
});

export const toPlatformPolicy = (
  policy: RawPlatformPolicy | undefined
): PlatformPolicy => ({
  community: toCommunityLimits(policy?.communityLimitDefaults),
  security: {
    ...toReaderLimits(policy),
    ...toClientLimits(policy),
    ...toInboundEmailLimits(policy),
    anonymousReadLimits: toReadLimits(policy?.anonymousReadLimits),
    apiKeyRequest: toMinuteDay(policy?.apiKeyRequest),
    disposableEmailDomainsUrl: policy?.disposableEmailDomainsUrl ?? "",
    loginAttemptsPerAccount: toMinuteDay(policy?.loginAttemptsPerAccount),
    loginAttemptsPerSource: toHourDay(policy?.loginAttemptsPerSource),
    mailRequestsPerAddress: toHourDay(policy?.mailRequestsPerAddress),
    mailRequestsPerSource: toHourDay(policy?.mailRequestsPerSource),
    mfaRequiredForPlatformOperator:
      policy?.mfaRequiredForPlatformOperator ?? false,
    mfaRequiredForTenantAdmin: policy?.mfaRequiredForTenantAdmin ?? false,
    passwordVerification: toMinuteDay(policy?.passwordVerification),
    storePurchaseConfirmation: toMinuteDay(policy?.storePurchaseConfirmation),
    tenantCoinsAllowed: policy?.tenantCoinsAllowed ?? false,
    waitFreeTicketUse: toMinuteDay(policy?.waitFreeTicketUse),
  },
});

export const toPlatformRetentionDefaults = (
  periods: RawRetentionPeriods | undefined
): PlatformRetentionDefaults => ({
  contentEventDays: periods?.contentEventDays ?? 0,
  dailyRankingSnapshotDays: periods?.dailyRankingSnapshotDays ?? 0,
  weeklyRankingSnapshotDays: periods?.weeklyRankingSnapshotDays ?? 0,
  withdrawnCommentDays: periods?.withdrawnCommentDays ?? 0,
});

/**
 * A failed read, as a value: a `"use cache"` scope cannot rethrow, because the
 * fill would fail the whole request. The entry is dropped instead, so the
 * screen comes back as soon as the API does, and an unexpected failure is
 * thrown by the caller.
 */
const readFailure = async (
  cause: unknown,
  locale: Locale
): Promise<CachedRead<{ message: string; ok: false }>> => {
  dropFailedCacheEntry();
  const t = await getMessagesFor(locale);

  return {
    message: rpcErrorMessage(cause, t("platform.policy.load_failed"), {
      locale,
    }),
    ok: false,
    unexpected: rpcErrorDisposition(cause) === "unexpected",
  };
};

const getPlatformPolicyForLocale = async (
  locale: Locale
): Promise<CachedRead<GetPlatformSettingsRowResult<PlatformPolicy>>> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformPolicyCacheTag);

  try {
    const response = await apiClient.policy.getPlatformPolicy(
      {},
      withServiceHeaders()
    );

    return {
      ok: true,
      revision: response.revision,
      values: toPlatformPolicy(response.policy),
    };
  } catch (error) {
    return readFailure(error, locale);
  }
};

/**
 * The platform policy, for the security, rate limit, and community screens.
 *
 * Read with the service credential: the policy is the same for every
 * operator, so one entry serves all of them.
 */
export const getPlatformPolicy = async (): Promise<
  GetPlatformSettingsRowResult<PlatformPolicy>
> => {
  await verifyPlatformSession();

  return settleCachedRead(await getPlatformPolicyForLocale(await getLocale()));
};

const getPlatformRetentionDefaultsForLocale = async (
  locale: Locale
): Promise<
  CachedRead<GetPlatformSettingsRowResult<PlatformRetentionDefaults>>
> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformRetentionDefaultsCacheTag);

  try {
    const response = await apiClient.policy.getPlatformRetentionDefaults(
      {},
      withServiceHeaders()
    );

    return {
      ok: true,
      revision: response.revision,
      values: toPlatformRetentionDefaults(response.defaults),
    };
  } catch (error) {
    return readFailure(error, locale);
  }
};

/**
 * The platform's retention defaults, read with the service credential like
 * {@link getPlatformPolicy}.
 */
export const getPlatformRetentionDefaults = async (): Promise<
  GetPlatformSettingsRowResult<PlatformRetentionDefaults>
> => {
  await verifyPlatformSession();

  return settleCachedRead(
    await getPlatformRetentionDefaultsForLocale(await getLocale())
  );
};

/** The request field `UpdatePlatformPolicy` names when it refuses the requirement. */
const OPERATOR_MFA_REQUIREMENT_FIELD =
  "policy.mfa_required_for_platform_operator";

/**
 * The screens mirror every rule the server enforces, so an `invalid-argument`
 * is a forged or outdated form; its message names proto fields rather than
 * anything on screen, so the screen's own wording replaces it.
 */
const saveFailure = async (
  cause: unknown,
  locale: Locale
): Promise<{ message: string; ok: false }> => {
  rethrowReauthenticationRequiredRpcError(cause);
  rethrowUnauthenticatedRpcError(cause);
  rethrowUnclassifiedRpcError(cause);
  const t = await getMessagesFor(locale);

  // The same failed precondition as a stale revision, but about the install:
  // a server that cannot seal an authenticator secret refuses to require one
  // of every operator, since nobody could then finish signing in.
  if (rpcErrorHasFieldViolation(cause, OPERATOR_MFA_REQUIREMENT_FIELD)) {
    return {
      message: t(
        "platform.policy.security.errors.mfa_required_for_platform_operator_unavailable"
      ),
      ok: false,
    };
  }

  // The screen mirrors the least each read limit may be, but the server is
  // what knows the edge's allowances, and it names the field it refused.
  const anonymousReadLimits = [
    [
      "policy.anonymous_read_limits.public_api",
      t("platform.policy.rate_limits.limit.anonymous_read_public_api"),
    ],
    [
      "policy.anonymous_read_limits.search",
      t("platform.policy.rate_limits.limit.anonymous_read_search"),
    ],
    [
      "policy.anonymous_read_limits.images",
      t("platform.policy.rate_limits.limit.anonymous_read_images"),
    ],
  ] as const;

  for (const [field, setting] of anonymousReadLimits) {
    if (rpcErrorHasFieldViolation(cause, field)) {
      return {
        message: t(
          "platform.policy.rate_limits.errors.anonymous_read_below_edge",
          {
            setting,
          }
        ),
        ok: false,
      };
    }
  }

  return {
    message: rpcErrorMessage(cause, t("platform.policy.save_failed"), {
      locale,
      overrides: {
        "invalid-argument": t("platform.policy.errors.save_invalid"),
        precondition: t("platform.policy.errors.save_conflict"),
      },
    }),
    ok: false,
  };
};

/**
 * Write one screen's part of the policy row.
 *
 * `UpdatePlatformPolicy` writes the whole row, so the parts this screen does
 * not edit are taken from a fresh read. `expectedRevision` is the revision the
 * screen was rendered at, not the one this read returns: if another operator
 * saved in between, the server refuses the write instead of letting any part
 * of this screen's stale copy replace theirs.
 */
const savePlatformPolicy = async (
  edit: (stored: PlatformPolicy) => PlatformPolicy,
  expectedRevision: bigint,
  locale: Locale
): Promise<SavePlatformSettingsRowResult> => {
  const sessionId = await resolveAccessToken();

  if (!sessionId) {
    const t = await getMessagesFor(locale);

    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const current = await apiClient.policy.getPlatformPolicy(
      {},
      buildSessionHeaders(sessionId)
    );

    const { community, security } = edit(toPlatformPolicy(current.policy));

    await apiClient.policy.updatePlatformPolicy(
      {
        expectedRevision,
        policy: {
          communityLimitDefaults: community,
          ...security,
        },
      },
      await stepUpCallOptions(sessionId)
    );

    return { ok: true };
  } catch (error) {
    return saveFailure(error, locale);
  }
};

export const updatePlatformSecuritySettings = (
  settings: PlatformSecuritySettings,
  expectedRevision: bigint,
  locale: Locale
): Promise<SavePlatformSettingsRowResult> =>
  savePlatformPolicy(
    (stored) => ({
      community: stored.community,
      security: { ...stored.security, ...settings },
    }),
    expectedRevision,
    locale
  );

export const updatePlatformRateLimits = (
  limits: PlatformRateLimits,
  expectedRevision: bigint,
  locale: Locale
): Promise<SavePlatformSettingsRowResult> =>
  savePlatformPolicy(
    (stored) => ({
      community: stored.community,
      security: { ...stored.security, ...limits },
    }),
    expectedRevision,
    locale
  );

export const updatePlatformCommunityLimits = (
  community: PlatformCommunityLimits,
  expectedRevision: bigint,
  locale: Locale
): Promise<SavePlatformSettingsRowResult> =>
  savePlatformPolicy(
    (stored) => ({ community, security: stored.security }),
    expectedRevision,
    locale
  );

export const updatePlatformRetentionDefaults = async (
  defaults: PlatformRetentionDefaults,
  expectedRevision: bigint,
  locale: Locale
): Promise<SavePlatformSettingsRowResult> => {
  const sessionId = await resolveAccessToken();

  if (!sessionId) {
    const t = await getMessagesFor(locale);

    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    await apiClient.policy.updatePlatformRetentionDefaults(
      {
        defaults: {
          contentEventDays: defaults.contentEventDays,
          dailyRankingSnapshotDays: defaults.dailyRankingSnapshotDays,
          weeklyRankingSnapshotDays: defaults.weeklyRankingSnapshotDays,
          withdrawnCommentDays: defaults.withdrawnCommentDays,
        },
        expectedRevision,
      },
      await stepUpCallOptions(sessionId)
    );

    return { ok: true };
  } catch (error) {
    return saveFailure(error, locale);
  }
};
