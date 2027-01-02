import { Code, ConnectError } from "@connectrpc/connect";

import {
  BadRequestSchema,
  ErrorInfoSchema,
} from "./gen/google/rpc/error_details_pb.js";

export { Code, ConnectError } from "@connectrpc/connect";

export {
  BadRequestSchema,
  ErrorInfoSchema,
} from "./gen/google/rpc/error_details_pb.js";

/** Stable reasons attached by Publira APIs through `google.rpc.ErrorInfo`. */
export const RPC_ERROR_REASON = {
  accountSuspended: "ACCOUNT_SUSPENDED",
  accountUnconfirmed: "ACCOUNT_UNCONFIRMED",
  ageRestricted: "AGE_RESTRICTED",
  appStoreSubscriptionsOutstanding: "APP_STORE_SUBSCRIPTIONS_OUTSTANDING",
  archiveInvalidEPUB: "ARCHIVE_INVALID_EPUB",
  archiveInvalidEPUBSpine: "ARCHIVE_INVALID_EPUB_SPINE",
  archiveInvalidPath: "ARCHIVE_INVALID_PATH",
  brandMarkTermsNotAccepted: "BRAND_MARK_TERMS_NOT_ACCEPTED",
  campaignBannerLimit: "CAMPAIGN_BANNER_LIMIT",
  coinBalanceInsufficient: "COIN_BALANCE_INSUFFICIENT",
  coinBalancesOutstanding: "COIN_BALANCES_OUTSTANDING",
  coinPackLimit: "COIN_PACK_LIMIT",
  coinPackSold: "COIN_PACK_SOLD",
  coinPriceChanged: "COIN_PRICE_CHANGED",
  coinUnitAmountFixed: "COIN_UNIT_AMOUNT_FIXED",
  coinsUnavailable: "COINS_UNAVAILABLE",
  creatorAccountLimit: "CREATOR_ACCOUNT_LIMIT",
  creatorCredited: "CREATOR_CREDITED",
  creatorHasLinkedAccount: "CREATOR_HAS_LINKED_ACCOUNT",
  creatorOnRoyaltyStatement: "CREATOR_ON_ROYALTY_STATEMENT",
  creatorPagesDisabled: "CREATOR_PAGES_DISABLED",
  creatorRoleInUse: "CREATOR_ROLE_IN_USE",
  creatorSalesHidden: "CREATOR_SALES_HIDDEN",
  creditLimit: "CREDIT_LIMIT",
  dataExportInProgress: "DATA_EXPORT_IN_PROGRESS",
  defaultCurrencyLocked: "DEFAULT_CURRENCY_LOCKED",
  episodeAccessTicketIssued: "EPISODE_ACCESS_TICKET_ISSUED",
  episodeHasPages: "EPISODE_HAS_PAGES",
  episodeHasText: "EPISODE_HAS_TEXT",
  episodeInPublishedVolume: "EPISODE_IN_PUBLISHED_VOLUME",
  episodeOnRoyaltyStatement: "EPISODE_ON_ROYALTY_STATEMENT",
  episodePageLimit: "EPISODE_PAGE_LIMIT",
  episodePaidWithCoins: "EPISODE_PAID_WITH_COINS",
  episodePaymentPending: "EPISODE_PAYMENT_PENDING",
  episodePromotionCodeRedeemed: "EPISODE_PROMOTION_CODE_REDEEMED",
  episodePurchased: "EPISODE_PURCHASED",
  episodeStorePurchased: "EPISODE_STORE_PURCHASED",
  exportTooLarge: "EXPORT_TOO_LARGE",
  googlePlaySubscriptionsOutstanding: "GOOGLE_PLAY_SUBSCRIPTIONS_OUTSTANDING",
  identityLinkedToAnotherAccount: "IDENTITY_LINKED_TO_ANOTHER_ACCOUNT",
  identityNotLinked: "IDENTITY_NOT_LINKED",
  imageAnimated: "IMAGE_ANIMATED",
  imageProcessorNotConfigured: "IMAGE_PROCESSOR_NOT_CONFIGURED",
  imageRefused: "IMAGE_REFUSED",
  invitationCanceled: "INVITATION_CANCELED",
  labelHasSeries: "LABEL_HAS_SERIES",
  labelInPromotionCode: "LABEL_IN_PROMOTION_CODE",
  labelInSubscriptionPlan: "LABEL_IN_SUBSCRIPTION_PLAN",
  lastTenantAdmin: "LAST_TENANT_ADMIN",
  legalPageAgreementRequired: "LEGAL_PAGE_AGREEMENT_REQUIRED",
  linkIdentityAfterSignIn: "LINK_IDENTITY_AFTER_SIGN_IN",
  mfaInvalidCode: "MFA_INVALID_CODE",
  mfaLastRequiredFactor: "MFA_LAST_REQUIRED_FACTOR",
  mfaLocked: "MFA_LOCKED",
  mfaPasskeyRefused: "MFA_PASSKEY_REFUSED",
  mfaSetUpInConsole: "MFA_SET_UP_IN_CONSOLE",
  ownAccount: "OWN_ACCOUNT",
  pageAgreedTo: "PAGE_AGREED_TO",
  pageIsLegalPage: "PAGE_IS_LEGAL_PAGE",
  pageLimit: "PAGE_LIMIT",
  pagePublished: "PAGE_PUBLISHED",
  passkeySignInNotEnabled: "PASSKEY_SIGN_IN_NOT_ENABLED",
  passkeysNotConfigured: "PASSKEYS_NOT_CONFIGURED",
  passwordSignInDisabled: "PASSWORD_SIGN_IN_DISABLED",
  paymentReconciliationLimit: "PAYMENT_RECONCILIATION_LIMIT",
  promotionCodeAlreadyRedeemed: "PROMOTION_CODE_ALREADY_REDEEMED",
  promotionCodeExhausted: "PROMOTION_CODE_EXHAUSTED",
  promotionCodeExpired: "PROMOTION_CODE_EXPIRED",
  promotionCodeInvalid: "PROMOTION_CODE_INVALID",
  promotionCodeNoStoreProduct: "PROMOTION_CODE_NO_STORE_PRODUCT",
  promotionCodeNotApplicable: "PROMOTION_CODE_NOT_APPLICABLE",
  providerAlreadyLinked: "PROVIDER_ALREADY_LINKED",
  providerMfaClientRequired: "PROVIDER_MFA_CLIENT_REQUIRED",
  readerCreditedOnEpisode: "READER_CREDITED_ON_EPISODE",
  readerIconNotAllowed: "READER_ICON_NOT_ALLOWED",
  readerIconPresetLimit: "READER_ICON_PRESET_LIMIT",
  readerIsTenantStaff: "READER_IS_TENANT_STAFF",
  reauthenticationRequired: "REAUTHENTICATION_REQUIRED",
  secretEncryptionUnavailable: "SECRET_ENCRYPTION_UNAVAILABLE",
  seriesChanged: "SERIES_CHANGED",
  seriesHasEpisodes: "SERIES_HAS_EPISODES",
  seriesHasVolumes: "SERIES_HAS_VOLUMES",
  seriesInPromotionCode: "SERIES_IN_PROMOTION_CODE",
  seriesInSubscriptionPlan: "SERIES_IN_SUBSCRIPTION_PLAN",
  signInClientRequired: "SIGN_IN_CLIENT_REQUIRED",
  signUpClosed: "SIGN_UP_CLOSED",
  smtpTestAuthentication: "SMTP_TEST_AUTHENTICATION",
  smtpTestConnection: "SMTP_TEST_CONNECTION",
  smtpTestRecipient: "SMTP_TEST_RECIPIENT",
  smtpTestRestrictedAddress: "SMTP_TEST_RESTRICTED_ADDRESS",
  smtpTestStartTLS: "SMTP_TEST_STARTTLS",
  smtpTestTLS: "SMTP_TEST_TLS",
  smtpTestTimeout: "SMTP_TEST_TIMEOUT",
  smtpTestUnknown: "SMTP_TEST_UNKNOWN",
  storageNotConfigured: "STORAGE_NOT_CONFIGURED",
  subscriptionPlanInUse: "SUBSCRIPTION_PLAN_IN_USE",
  subscriptionPlanLimit: "SUBSCRIPTION_PLAN_LIMIT",
  tenantCurrencyLocked: "TENANT_CURRENCY_LOCKED",
  tenantDeleting: "TENANT_DELETING",
  tenantSettingsChanged: "TENANT_SETTINGS_CHANGED",
  tenantNotSuspended: "TENANT_NOT_SUSPENDED",
  tenantSuspended: "TENANT_SUSPENDED",
  waitFreeEpisodeExcluded: "WAIT_FREE_EPISODE_EXCLUDED",
  waitFreeEpisodeFree: "WAIT_FREE_EPISODE_FREE",
  waitFreeNotOffered: "WAIT_FREE_NOT_OFFERED",
  waitFreeNotRecharged: "WAIT_FREE_NOT_RECHARGED",
  webhookEndpointLimit: "WEBHOOK_ENDPOINT_LIMIT",
} as const;

/**
 * Stable reasons Publira APIs set on a `google.rpc.BadRequest` field violation,
 * for a field that can be refused for more than one cause.
 */
export const RPC_FIELD_VIOLATION_REASON = {
  credentialRequired: "CREDENTIAL_REQUIRED",
  credentialTooShort: "CREDENTIAL_TOO_SHORT",
  emailDisposableDomain: "EMAIL_DISPOSABLE_DOMAIN",
  emailRefused: "EMAIL_REFUSED",
  imageAnimated: "IMAGE_ANIMATED",
  pageSlugReserved: "PAGE_SLUG_RESERVED",
  pageSlugUnreachable: "PAGE_SLUG_UNREACHABLE",
  passwordTooCommon: "PASSWORD_TOO_COMMON",
  passwordTooLong: "PASSWORD_TOO_LONG",
  passwordTooShort: "PASSWORD_TOO_SHORT",
  smtpPasswordServerChanged: "SMTP_PASSWORD_SERVER_CHANGED",
  smtpStoredPasswordUnavailable: "SMTP_STORED_PASSWORD_UNAVAILABLE",
  smtpUsernameRequiresTLS: "SMTP_USERNAME_REQUIRES_TLS",
  themeColorContrast: "THEME_COLOR_CONTRAST",
  themeHexColorInvalid: "THEME_HEX_COLOR_INVALID",
} as const;

export type RpcFieldViolationReason =
  (typeof RPC_FIELD_VIOLATION_REASON)[keyof typeof RPC_FIELD_VIOLATION_REASON];

/** ErrorInfo metadata keys Publira APIs attach. Values are always strings. */
export const RPC_ERROR_METADATA = {
  coinPrice: "coin_price",
  creditCount: "credit_count",
  filename: "filename",
  maxRows: "max_rows",
  nextAvailableAt: "next_available_at",
  readerCount: "reader_count",
  shortfall: "shortfall",
  subscriptionCount: "subscription_count",
} as const;

export type RpcErrorReason =
  (typeof RPC_ERROR_REASON)[keyof typeof RPC_ERROR_REASON];

const RPC_ERROR_INFO_DOMAIN = "publira";

/**
 * How a caught RPC failure should be handled.
 *
 * One entry per group of `Code`s that the UI treats identically, so a call site
 * never has to know the whole `Code` enum. Every code maps to exactly one
 * disposition, and anything that is not an RPC error maps to `"unexpected"` —
 * which always means "this is a real failure, let it reach the error boundary".
 */
export type RpcErrorDisposition =
  | "conflict"
  | "forbidden"
  | "invalid-argument"
  | "not-found"
  | "precondition"
  | "rate-limited"
  | "unauthenticated"
  | "unavailable"
  | "unexpected";

const DISPOSITION_BY_CODE: Readonly<Record<Code, RpcErrorDisposition>> = {
  [Code.Aborted]: "conflict",
  [Code.AlreadyExists]: "conflict",
  [Code.Canceled]: "unavailable",
  [Code.DataLoss]: "unexpected",
  [Code.DeadlineExceeded]: "unavailable",
  [Code.FailedPrecondition]: "precondition",
  [Code.Internal]: "unexpected",
  [Code.InvalidArgument]: "invalid-argument",
  [Code.NotFound]: "not-found",
  [Code.OutOfRange]: "invalid-argument",
  [Code.PermissionDenied]: "forbidden",
  // Its own category rather than `unavailable`: the caller reached the server
  // and the server answered them. Telling someone who wrote too fast that we
  // could not connect sends them to check their network over something only
  // waiting fixes.
  [Code.ResourceExhausted]: "rate-limited",
  [Code.Unauthenticated]: "unauthenticated",
  [Code.Unavailable]: "unavailable",
  [Code.Unimplemented]: "unexpected",
  [Code.Unknown]: "unexpected",
};

/**
 * The Connect `Code` behind a caught value, or `null` when it is not an RPC
 * error at all.
 *
 * `ConnectError` implements `Symbol.hasInstance`, so `instanceof` already works
 * across realms and duplicated module instances. An error that crossed a
 * `"use cache"` boundary is not one: React Flight re-creates it as a plain
 * `Error`, and this answers `null` for it in development as in production, so
 * a `catch` outside the cache scope that classifies fails in `next dev` too
 * rather than only in production. Callers classify inside the cache scope,
 * where the `ConnectError` is intact, and never by message text.
 */
export const rpcErrorCode = (cause: unknown): Code | null => {
  if (cause instanceof ConnectError) {
    return cause.code;
  }

  return null;
};

/** Whether `cause` is an RPC error carrying one of `codes`. */
export const isRpcError = (
  cause: unknown,
  ...codes: readonly [Code, ...Code[]]
): boolean => {
  const code = rpcErrorCode(cause);

  return code !== null && codes.includes(code);
};

/** The handling category for a caught value. Non-RPC errors are `"unexpected"`. */
export const rpcErrorDisposition = (cause: unknown): RpcErrorDisposition => {
  const code = rpcErrorCode(cause);

  return code === null ? "unexpected" : DISPOSITION_BY_CODE[code];
};

/**
 * "There is nothing to show here": the record does not exist, or the caller may
 * not see it.
 *
 * The two are deliberately not distinguished. A public surface that rendered
 * `permission_denied` differently from `not_found` would leak whether the
 * record exists, and the server already returns `permission_denied` for another
 * tenant's rows and for unpublished content.
 *
 * Callers turn this into `notFound()`, or into `null` when they run inside a
 * `"use cache"` scope where a throw is not observable by the caller.
 */
export const isMissingResourceRpcError = (cause: unknown): boolean =>
  isRpcError(cause, Code.NotFound, Code.PermissionDenied);

/** The session is absent, expired, or rejected — the caller must re-authenticate. */
export const isUnauthenticatedRpcError = (cause: unknown): boolean =>
  isRpcError(cause, Code.Unauthenticated);

/**
 * The set a session-scoped read may resolve to `null` / empty: no record, no
 * permission, or no valid session. Every other code is a real failure and has
 * to propagate to an error boundary.
 */
export const isExpectedNullableRpcError = (cause: unknown): boolean =>
  isRpcError(cause, Code.NotFound, Code.PermissionDenied, Code.Unauthenticated);

const REJECTED_REQUEST_DISPOSITIONS: ReadonlySet<RpcErrorDisposition> = new Set(
  [
    "conflict",
    "forbidden",
    "invalid-argument",
    "not-found",
    "precondition",
    "rate-limited",
    "unauthenticated",
  ]
);

/**
 * The server rejected this request — bad input, a conflict, a missing record,
 * an unusable session, an allowance the caller has spent. A form may render
 * these as a message the user can act on.
 *
 * Excludes `unavailable` (transport / overload) and `unexpected` (the server
 * broke, or the throw was not an RPC error at all): those say nothing the user
 * can fix and must reach an error boundary instead of becoming "The submitted
 * values are invalid.".
 */
export const isRejectedRequestRpcError = (cause: unknown): boolean =>
  REJECTED_REQUEST_DISPOSITIONS.has(rpcErrorDisposition(cause));

/**
 * Let a failure the UI cannot explain reach the error boundary.
 *
 * Call it first in a `catch` that turns errors into a message: everything with
 * a disposition stays as a message the user can act on, and everything else —
 * `internal`, `unimplemented`, a bug in our own mapping code — is rethrown
 * instead of being flattened into "Please try again later." and lost.
 */
export const rethrowUnclassifiedRpcError = (cause: unknown): void => {
  if (rpcErrorDisposition(cause) === "unexpected") {
    throw cause;
  }
};

/**
 * Let a rejected session leave a `lib/` mutation as a throw.
 *
 * Call it first in a `catch` that turns errors into an Action state message:
 * "Your session is no longer valid. Please sign in again." next to a form
 * control is a dead end, because the visitor has no way to act on it from
 * there. The Server Action's re-authentication wrapper turns the throw into the
 * login redirect instead. Every other code stays a message — a wrong password
 * or a rejected field must never sign anyone out.
 */
export const rethrowUnauthenticatedRpcError = (cause: unknown): void => {
  if (isUnauthenticatedRpcError(cause)) {
    throw cause;
  }
};

/**
 * The server's own message, without Connect's `[code]` prefix, or `null` when
 * the value is not an RPC error.
 *
 * Use `rpcErrorMessage()` for primary UI copy. Only use the raw message as
 * a diagnostic detail when the endpoint explicitly prepares it for display.
 */
export const rpcErrorRawMessage = (cause: unknown): string | null => {
  if (cause instanceof ConnectError) {
    return cause.rawMessage;
  }

  return null;
};

/**
 * Whether a Connect error has a `google.rpc.BadRequest` violation for `field`,
 * and, when `reason` is given, one that carries that reason.
 */
export const rpcErrorHasFieldViolation = (
  cause: unknown,
  field: string,
  reason?: RpcFieldViolationReason
): boolean =>
  cause instanceof ConnectError &&
  cause
    .findDetails(BadRequestSchema)
    .some((detail) =>
      detail.fieldViolations.some(
        (violation) =>
          violation.field === field &&
          (reason === undefined || violation.reason === reason)
      )
    );

/**
 * Whether a Connect error has a Publira-owned `google.rpc.ErrorInfo` reason.
 *
 * Details exist only while the original Connect error is available. A cached
 * function must therefore classify an error before it crosses a `"use cache"`
 * boundary, which keeps no more than its name and message in development and
 * only a digest in production.
 */
export const rpcErrorHasReason = (
  cause: unknown,
  reason: RpcErrorReason
): boolean =>
  cause instanceof ConnectError &&
  cause
    .findDetails(ErrorInfoSchema)
    .some(
      (detail) =>
        detail.domain === RPC_ERROR_INFO_DOMAIN && detail.reason === reason
    );

/**
 * The tenant the request named is suspended: the public and admin APIs refuse
 * every request for it, its domain lookup included, until it is resumed.
 *
 * Unlike {@link isMissingResourceRpcError} this is not "there is nothing
 * here", so a caller must not remember it the way it remembers an unknown
 * host: resuming the tenant serves it again at once.
 */
export const isTenantSuspendedRpcError = (cause: unknown): boolean =>
  isRpcError(cause, Code.FailedPrecondition) &&
  rpcErrorHasReason(cause, RPC_ERROR_REASON.tenantSuspended);

/**
 * The account a sign-in proved is suspended. The public API says so only after
 * the password, passkey, or provider token has verified, so a caller tells the
 * reader their account is suspended rather than that the sign-in was wrong.
 */
export const isAccountSuspendedRpcError = (cause: unknown): boolean =>
  isRpcError(cause, Code.FailedPrecondition) &&
  rpcErrorHasReason(cause, RPC_ERROR_REASON.accountSuspended);

/**
 * The tenant has closed reader sign-up, so the public API refuses to open a new
 * reader account: a password sign-up, and a provider sign-in that matches
 * no account yet. A reader who already has an account is unaffected, so a
 * caller shows the tenant's notice rather than reporting a failure.
 */
export const isSignUpClosedRpcError = (cause: unknown): boolean =>
  isRpcError(cause, Code.FailedPrecondition) &&
  rpcErrorHasReason(cause, RPC_ERROR_REASON.signUpClosed);

/**
 * The signed-in reader has not agreed to the version of the tenant's terms of
 * service or privacy policy in force, and the public API refuses what they
 * asked until they do (`AuthService.GetMyLegalPageAgreements` names the pages).
 * It refuses the reader rather than the request, so a caller sends them to
 * agree instead of reporting a failure.
 */
export const isLegalPageAgreementRequiredRpcError = (cause: unknown): boolean =>
  isRpcError(cause, Code.FailedPrecondition) &&
  rpcErrorHasReason(cause, RPC_ERROR_REASON.legalPageAgreementRequired);

/**
 * The value stored under `key` on a Publira-owned ErrorInfo whose reason
 * matches, or `null` when the detail is absent or the key is missing.
 */
export const rpcErrorReasonMetadata = (
  cause: unknown,
  reason: RpcErrorReason,
  key: string
): string | null =>
  cause instanceof ConnectError
    ? (cause
        .findDetails(ErrorInfoSchema)
        .find(
          (detail) =>
            detail.domain === RPC_ERROR_INFO_DOMAIN && detail.reason === reason
        )?.metadata[key] ?? null)
    : null;

/**
 * The numeric value stored under `key` on a Publira-owned ErrorInfo whose
 * reason matches, or `null` when the detail is absent, the key is missing, or
 * the value is not a decimal integer.
 *
 * ErrorInfo metadata is stringly typed. This accepts only a whole decimal so a
 * caller never treats `"3 credits"` or `"1e2"` as a count.
 */
export const rpcErrorReasonMetadataNumber = (
  cause: unknown,
  reason: RpcErrorReason,
  key: string
): number | null => {
  const raw = rpcErrorReasonMetadata(cause, reason, key);

  if (raw === null || !/^\d+$/u.test(raw)) {
    return null;
  }

  const value = Number(raw);

  return Number.isSafeInteger(value) ? value : null;
};

/**
 * The most rows one CSV file holds, when `cause` is the API's refusal of an
 * export that would hold more (`EXPORT_TOO_LARGE`), or `null` for any other
 * error. A refusal without the bound is not told apart either: the copy that
 * answers it names the bound.
 */
export const exportTooLargeMaxRows = (cause: unknown): number | null =>
  isRpcError(cause, Code.FailedPrecondition)
    ? rpcErrorReasonMetadataNumber(
        cause,
        RPC_ERROR_REASON.exportTooLarge,
        RPC_ERROR_METADATA.maxRows
      )
    : null;
