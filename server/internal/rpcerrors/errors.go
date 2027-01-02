// Package rpcerrors attaches stable, typed details to Connect errors.
package rpcerrors

import (
	"context"
	"errors"
	"math"
	"strconv"
	"time"

	"connectrpc.com/connect/v2"
	"connectrpc.com/connect/v2/connectproto"
	"google.golang.org/genproto/googleapis/rpc/errdetails"
	"google.golang.org/protobuf/proto"

	"github.com/publira/publira/server/internal/auth"
	"github.com/publira/publira/server/internal/fielderr"
	"github.com/publira/publira/server/internal/imageproc"
	"github.com/publira/publira/server/internal/pagination"
)

const (
	// ErrorInfoDomain scopes ErrorInfo reasons emitted by Publira APIs.
	ErrorInfoDomain = "publira"

	// The refusals of an account an administrator suspended, and of one that
	// is not active yet or whose address or password its owner has not
	// proved: giving it a console role without an invitation, and signing in
	// to it on the site with a password or a passkey that verified. A
	// provider's ID token that verified confirms the address it vouches for,
	// so signing in with one is refused for a suspension alone.
	ReasonAccountSuspended   = "ACCOUNT_SUSPENDED"
	ReasonAccountUnconfirmed = "ACCOUNT_UNCONFIRMED"

	// ReasonAgeRestricted refuses what only a reader who may open an episode's
	// body may do — comment on it, rate it, spend a ticket on it — to one the
	// tenant's age rule stops. It is the refusal GetEpisodeDetail reports as
	// EPISODE_ACCESS_AGE_RESTRICTED, under the same name.
	ReasonAgeRestricted = "AGE_RESTRICTED"

	// ReasonDefaultCurrencyLocked refuses changing the platform default
	// currency after a tenant that sells in it has made a purchase.
	ReasonDefaultCurrencyLocked = "DEFAULT_CURRENCY_LOCKED"

	// ReasonTenantCurrencyLocked refuses changing a tenant's selling currency
	// after the tenant has made a purchase.
	ReasonTenantCurrencyLocked = "TENANT_CURRENCY_LOCKED"

	// ReasonSecretEncryptionUnavailable refuses a settings operation that
	// needs to encrypt or decrypt a saved secret while this server has no
	// configured encryption keys.
	ReasonSecretEncryptionUnavailable = "SECRET_ENCRYPTION_UNAVAILABLE"

	// The refusals of removing the key of the App Store or of Google Play, or
	// of clearing or replacing the app it sells in, while that store goes on
	// billing any of the tenant's subscriptions, which are followed through
	// its key and for that app.
	ReasonAppStoreSubscriptionsOutstanding   = "APP_STORE_SUBSCRIPTIONS_OUTSTANDING"
	ReasonGooglePlaySubscriptionsOutstanding = "GOOGLE_PLAY_SUBSCRIPTIONS_OUTSTANDING"

	ReasonArchiveInvalidEPUB      = "ARCHIVE_INVALID_EPUB"
	ReasonArchiveInvalidEPUBSpine = "ARCHIVE_INVALID_EPUB_SPINE"
	ReasonArchiveInvalidPath      = "ARCHIVE_INVALID_PATH"
	// ReasonBrandMarkTermsNotAccepted refuses uploading a brand mark the
	// administrator has not accepted the owner's terms for, and stores nothing.
	ReasonBrandMarkTermsNotAccepted = "BRAND_MARK_TERMS_NOT_ACCEPTED"
	// ReasonCampaignBannerLimit refuses creating a campaign banner for a
	// tenant that holds as many as it may.
	ReasonCampaignBannerLimit = "CAMPAIGN_BANNER_LIMIT"
	// ReasonCoinBalanceInsufficient refuses paying for an episode with more
	// coins than the reader holds, and spends nothing.
	ReasonCoinBalanceInsufficient = "COIN_BALANCE_INSUFFICIENT"
	// ReasonCoinBalancesOutstanding refuses turning a tenant's coins off while
	// any reader holds coins that have not expired.
	ReasonCoinBalancesOutstanding = "COIN_BALANCES_OUTSTANDING"
	// ReasonCoinPackLimit refuses creating a coin pack for a tenant that
	// holds as many as it may.
	ReasonCoinPackLimit = "COIN_PACK_LIMIT"
	// ReasonCoinPackSold refuses changing the price or the coins of a coin
	// pack that has been sold.
	ReasonCoinPackSold = "COIN_PACK_SOLD"
	// ReasonCoinPriceChanged refuses paying for an episode with coins when its
	// coin price is no longer the one the reader was shown.
	ReasonCoinPriceChanged = "COIN_PRICE_CHANGED"
	// ReasonCoinUnitAmountFixed refuses changing what one coin is worth once
	// the tenant has granted any coin, since every balance is counted in it.
	ReasonCoinUnitAmountFixed = "COIN_UNIT_AMOUNT_FIXED"
	// ReasonCoinsUnavailable refuses every coin RPC while the platform does
	// not allow tenant coins or the tenant has not turned its coins on.
	ReasonCoinsUnavailable = "COINS_UNAVAILABLE"
	// The refusals of deleting a creator something refers to, one per kind of
	// reference: a credit on a series or an episode, a line of a royalty
	// statement, and a reader account linked to them.
	ReasonCreatorCredited           = "CREATOR_CREDITED"
	ReasonCreatorOnRoyaltyStatement = "CREATOR_ON_ROYALTY_STATEMENT"
	ReasonCreatorHasLinkedAccount   = "CREATOR_HAS_LINKED_ACCOUNT"
	// ReasonCreatorPagesDisabled refuses every CreatorService RPC while the
	// tenant does not show its creators their pages.
	ReasonCreatorPagesDisabled = "CREATOR_PAGES_DISABLED"
	ReasonCreatorRoleInUse     = "CREATOR_ROLE_IN_USE"
	// ReasonCreatorSalesHidden refuses a creator's royalty statements while
	// the tenant does not show its creators their sales.
	ReasonCreatorSalesHidden = "CREATOR_SALES_HIDDEN"
	// ReasonDataExportInProgress refuses a reader's request for an archive of
	// their data while one they asked for is still being built.
	ReasonDataExportInProgress = "DATA_EXPORT_IN_PROGRESS"
	// The refusals of deleting an episode something that has to be kept
	// refers to, one per kind of reference: a purchase, a rental, or a tip,
	// or a volume or a bundle bought with it; a purchase through an app store;
	// a payment for it that can still be taken; an access ticket; a royalty
	// statement; a purchase paid with coins; a promotion code for it that
	// someone redeemed; and a volume that holds it and has been on sale.
	ReasonEpisodePurchased             = "EPISODE_PURCHASED"
	ReasonEpisodeStorePurchased        = "EPISODE_STORE_PURCHASED"
	ReasonEpisodePaymentPending        = "EPISODE_PAYMENT_PENDING"
	ReasonEpisodeAccessTicketIssued    = "EPISODE_ACCESS_TICKET_ISSUED"
	ReasonEpisodeOnRoyaltyStatement    = "EPISODE_ON_ROYALTY_STATEMENT"
	ReasonEpisodePaidWithCoins         = "EPISODE_PAID_WITH_COINS"
	ReasonEpisodePromotionCodeRedeemed = "EPISODE_PROMOTION_CODE_REDEEMED"
	ReasonEpisodeInPublishedVolume     = "EPISODE_IN_PUBLISHED_VOLUME"
	// ReasonCreatorAccountLimit refuses linking a reader account that is linked
	// to as many creators as it may be.
	ReasonCreatorAccountLimit = "CREATOR_ACCOUNT_LIMIT"
	// ReasonCreditLimit refuses a credit list past the most one series or one
	// episode carries.
	ReasonCreditLimit = "CREDIT_LIMIT"
	// ReasonEpisodePageLimit refuses an upload that would take an episode past
	// the most pages it may have.
	ReasonEpisodePageLimit = "EPISODE_PAGE_LIMIT"
	// ReasonEpisodeHasPages refuses a text body for an episode made of pages,
	// and ReasonEpisodeHasText pages for one whose body is text.
	ReasonEpisodeHasPages = "EPISODE_HAS_PAGES"
	ReasonEpisodeHasText  = "EPISODE_HAS_TEXT"
	// ReasonExportTooLarge refuses a CSV export that would hold more rows
	// than one file is read with, with the bound in its max_rows metadata.
	ReasonExportTooLarge = "EXPORT_TOO_LARGE"
	// ReasonImageAnimated refuses an upload of episode pages for one that is an
	// animation, with the name of its file in the filename metadata. An image
	// that has a field of its own carries FieldReasonImageAnimated instead.
	ReasonImageAnimated = "IMAGE_ANIMATED"
	// ReasonImageRefused refuses an upload of episode pages for one that no page
	// can be made of for any other reason — it is damaged, in a format that is
	// not taken, or past a limit — with the name of its file in the filename
	// metadata.
	ReasonImageRefused = "IMAGE_REFUSED"
	// ReasonIdentityLinkedToAnotherAccount refuses linking a provider account
	// that signs in to another account of the tenant, or another operator.
	ReasonIdentityLinkedToAnotherAccount = "IDENTITY_LINKED_TO_ANOTHER_ACCOUNT"
	// ReasonIdentityNotLinked refuses a console sign-in with a provider account
	// that no active operator with a role, or no active member of the tenant
	// with one, has linked to sign in to the console with. It does not tell the
	// cases apart.
	ReasonIdentityNotLinked  = "IDENTITY_NOT_LINKED"
	ReasonInvitationCanceled = "INVITATION_CANCELED"
	// ReasonLinkIdentityAfterSignIn refuses linking a provider account by an
	// invitation to an account that holds a second factor, which the invitation
	// does not ask for. The member accepts without one, and links it from the
	// console.
	ReasonLinkIdentityAfterSignIn = "LINK_IDENTITY_AFTER_SIGN_IN"
	// The refusals of deleting a label something refers to, one per kind of
	// reference: a series under it, a subscription plan whose scope names it,
	// and a promotion code for it that is live or that someone used.
	ReasonLabelHasSeries          = "LABEL_HAS_SERIES"
	ReasonLabelInSubscriptionPlan = "LABEL_IN_SUBSCRIPTION_PLAN"
	ReasonLabelInPromotionCode    = "LABEL_IN_PROMOTION_CODE"
	// ReasonLegalPageAgreementRequired refuses a signed-in reader who has not
	// agreed to a version of the tenant's terms of service or privacy policy
	// that the tenant has asked every reader to agree to.
	ReasonLegalPageAgreementRequired = "LEGAL_PAGE_AGREEMENT_REQUIRED"
	// ReasonLastTenantAdmin refuses removing, demoting, suspending, or deleting
	// the tenant's last active tenant_admin.
	ReasonLastTenantAdmin = "LAST_TENANT_ADMIN"
	ReasonMfaInvalidCode  = "MFA_INVALID_CODE"
	ReasonMfaLocked       = "MFA_LOCKED"
	// ReasonMfaLastRequiredFactor refuses taking away an account's last
	// second factor, its authenticator or a passkey, while the policy
	// requires the account to hold one.
	ReasonMfaLastRequiredFactor = "MFA_LAST_REQUIRED_FACTOR"
	// ReasonMfaSetUpInConsole refuses setting an authenticator up on the site
	// for an account whose second factor is a passkey in the tenant's console:
	// a site session proves the password alone, which is not enough to add a
	// factor beside one the console holds.
	ReasonMfaSetUpInConsole = "MFA_SET_UP_IN_CONSOLE"
	// ReasonMfaPasskeyRefused refuses a passkey response that did not verify:
	// a signature, an origin, or a challenge that was not the one expected.
	ReasonMfaPasskeyRefused = "MFA_PASSKEY_REFUSED"
	// ReasonOwnAccount refuses an administrator suspending or deleting the
	// account they are signed in with.
	ReasonOwnAccount = "OWN_ACCOUNT"
	// The refusals of deleting a page that has to be kept, one per reason: a
	// translation of it published, the tenant naming it as its terms of
	// service or its privacy policy, and a reader's agreement to one of its
	// versions.
	ReasonPagePublished   = "PAGE_PUBLISHED"
	ReasonPageIsLegalPage = "PAGE_IS_LEGAL_PAGE"
	ReasonPageAgreedTo    = "PAGE_AGREED_TO"
	// ReasonPageLimit refuses creating a page for a tenant that holds as many
	// as it may.
	ReasonPageLimit = "PAGE_LIMIT"
	// ReasonPasskeySignInNotEnabled refuses a sign-in to the Platform Console or
	// a tenant's console with a passkey alone for one that is a second factor
	// only: the account's current password has not been given beside it yet.
	ReasonPasskeySignInNotEnabled = "PASSKEY_SIGN_IN_NOT_ENABLED"
	// ReasonPasskeysNotConfigured refuses a passkey of the Platform Console on a
	// server that was not told the address the console is opened at, or was told
	// one no passkey can be bound to.
	ReasonPasskeysNotConfigured = "PASSKEYS_NOT_CONFIGURED"
	// ReasonPasswordSignInDisabled refuses a sign-in to the Platform Console or
	// a tenant's console with a password, or with a passkey alone, while a Super
	// admin or a Tenant admin has turned that way in off.
	ReasonPasswordSignInDisabled = "PASSWORD_SIGN_IN_DISABLED"
	// ReasonPaymentReconciliationLimit refuses starting a reconciliation of a
	// period while the tenant already has as many other periods waiting for
	// the worker as it may.
	ReasonPaymentReconciliationLimit = "PAYMENT_RECONCILIATION_LIMIT"
	// Reasons that distinguish payment webhook refusals at the check that
	// rejected the notification.
	ReasonPaymentWebhookInvalidPayload         = "PAYMENT_WEBHOOK_INVALID_PAYLOAD"
	ReasonPaymentWebhookInvalidSignature       = "PAYMENT_WEBHOOK_INVALID_SIGNATURE"
	ReasonPaymentWebhookMalformedNotification  = "PAYMENT_WEBHOOK_MALFORMED_NOTIFICATION"
	ReasonPaymentWebhookCheckoutTenantMismatch = "PAYMENT_WEBHOOK_CHECKOUT_TENANT_MISMATCH"
	// ReasonProviderAlreadyLinked refuses linking a provider account to a
	// reader, an invited member, or an operator who has an account of that
	// provider linked already.
	ReasonProviderAlreadyLinked = "PROVIDER_ALREADY_LINKED"
	// ReasonProviderMfaClientRequired refuses accepting a provider's own second
	// factor in place of the Platform Console's or a tenant's console's without
	// a client of the console's own, and removing the last one while it is
	// accepted.
	ReasonProviderMfaClientRequired = "PROVIDER_MFA_CLIENT_REQUIRED"
	// ReasonReaderIconNotAllowed refuses a reader's icon change the tenant's
	// reader icon policy does not allow: an upload under any policy but
	// upload, and a preset under any but preset.
	ReasonReaderIconNotAllowed = "READER_ICON_NOT_ALLOWED"
	// ReasonReauthenticationRequired refuses an operation that asks for a
	// recent re-authentication, sent without a step-up token that is valid
	// beside its session. Nothing has been changed.
	ReasonReauthenticationRequired = "REAUTHENTICATION_REQUIRED"
	// ReasonReaderIconPresetLimit refuses adding a preset to a tenant that
	// holds as many as it may.
	ReasonReaderIconPresetLimit = "READER_ICON_PRESET_LIMIT"
	// The refusals of one of a tenant's promotion codes, on a quote, a checkout,
	// or a store purchase: a code that does not exist, is deleted or paused,
	// or has not started; one whose window has closed; one redeemed as often
	// as it may be, in all or by the reader; one that does not apply to what
	// is being bought; and one whose discounted price the tenant's store sells
	// no product at.
	ReasonPromotionCodeInvalid         = "PROMOTION_CODE_INVALID"
	ReasonPromotionCodeExpired         = "PROMOTION_CODE_EXPIRED"
	ReasonPromotionCodeExhausted       = "PROMOTION_CODE_EXHAUSTED"
	ReasonPromotionCodeAlreadyRedeemed = "PROMOTION_CODE_ALREADY_REDEEMED"
	ReasonPromotionCodeNotApplicable   = "PROMOTION_CODE_NOT_APPLICABLE"
	ReasonPromotionCodeNoStoreProduct  = "PROMOTION_CODE_NO_STORE_PRODUCT"
	// ReasonReaderCreditedOnEpisode refuses buying or rating an episode that
	// credits a creator the reader's account is linked to.
	ReasonReaderCreditedOnEpisode = "READER_CREDITED_ON_EPISODE"
	// ReasonReaderIsTenantStaff refuses rating an episode to a reader whose
	// account holds a staff role in the tenant.
	ReasonReaderIsTenantStaff = "READER_IS_TENANT_STAFF"
	// ReasonSeriesChanged refuses an UpdateSeries made from a revision of the
	// series that another save has since moved on from.
	ReasonSeriesChanged = "SERIES_CHANGED"
	// The refusals of deleting a series something refers to, one per kind of
	// reference: an episode, a volume, a subscription plan whose scope names
	// it, and a promotion code for it that is live or that someone used.
	ReasonSeriesHasEpisodes        = "SERIES_HAS_EPISODES"
	ReasonSeriesHasVolumes         = "SERIES_HAS_VOLUMES"
	ReasonSeriesInSubscriptionPlan = "SERIES_IN_SUBSCRIPTION_PLAN"
	ReasonSeriesInPromotionCode    = "SERIES_IN_PROMOTION_CODE"
	// ReasonSignInClientRequired refuses turning the password sign-in to the
	// Platform Console or a tenant's console off without a Google or Microsoft
	// client, and removing the last client while it is off.
	ReasonSignInClientRequired = "SIGN_IN_CLIENT_REQUIRED"
	// ReasonSignUpClosed refuses a request that would create a reader account
	// while the tenant does not accept new readers.
	ReasonSignUpClosed              = "SIGN_UP_CLOSED"
	ReasonSMTPTestAuthentication    = "SMTP_TEST_AUTHENTICATION"
	ReasonSMTPTestConnection        = "SMTP_TEST_CONNECTION"
	ReasonSMTPTestRecipient         = "SMTP_TEST_RECIPIENT"
	ReasonSMTPTestRestrictedAddress = "SMTP_TEST_RESTRICTED_ADDRESS"
	ReasonSMTPTestStartTLS          = "SMTP_TEST_STARTTLS"
	ReasonSMTPTestTLS               = "SMTP_TEST_TLS"
	ReasonSMTPTestTimeout           = "SMTP_TEST_TIMEOUT"
	ReasonSMTPTestUnknown           = "SMTP_TEST_UNKNOWN"
	// ReasonImageProcessorNotConfigured refuses a setting that needs the image
	// processing service on an install that has none.
	ReasonImageProcessorNotConfigured = "IMAGE_PROCESSOR_NOT_CONFIGURED"
	// ReasonStorageNotConfigured refuses an upload on a platform whose
	// operator has saved no object store yet.
	ReasonStorageNotConfigured = "STORAGE_NOT_CONFIGURED"
	// The object store refused one of the operations a connection test
	// performs. Each names what refused it rather than which operation it was:
	// the check carries the operation beside the reason.
	ReasonStorageTestBucketNotFound = "STORAGE_TEST_BUCKET_NOT_FOUND"
	ReasonStorageTestConnection     = "STORAGE_TEST_CONNECTION"
	ReasonStorageTestCredentials    = "STORAGE_TEST_CREDENTIALS"
	ReasonStorageTestObjectAltered  = "STORAGE_TEST_OBJECT_ALTERED"
	ReasonStorageTestObjectMissing  = "STORAGE_TEST_OBJECT_MISSING"
	ReasonStorageTestPermission     = "STORAGE_TEST_PERMISSION"
	ReasonStorageTestTimeout        = "STORAGE_TEST_TIMEOUT"
	ReasonStorageTestUnknown        = "STORAGE_TEST_UNKNOWN"
	// ReasonStoreSubscriptionIntentConsumed refuses confirming a store
	// subscription whose account token names an intent another subscription
	// has already consumed. Sending it again is refused the same way, which a
	// store whose key is not ready, refused with the same code, is not.
	ReasonStoreSubscriptionIntentConsumed = "STORE_SUBSCRIPTION_INTENT_CONSUMED"
	// Reasons that distinguish store purchase and notification refusals at
	// the check that rejected the transaction or push.
	ReasonStorePurchaseIntentProductMismatch = "STORE_PURCHASE_INTENT_PRODUCT_MISMATCH"
	ReasonAppStoreTransactionOtherApp        = "APP_STORE_TRANSACTION_OTHER_APP"
	ReasonGooglePlayPurchaseNotFound         = "GOOGLE_PLAY_PURCHASE_NOT_FOUND"
	ReasonGooglePlayNotificationInvalidPush  = "GOOGLE_PLAY_NOTIFICATION_INVALID_PUSH"
	ReasonGooglePlayNotificationOtherApp     = "GOOGLE_PLAY_NOTIFICATION_OTHER_APP"
	// ReasonSubscriptionPlanInUse refuses deleting a subscription plan a
	// subscription names.
	ReasonSubscriptionPlanInUse = "SUBSCRIPTION_PLAN_IN_USE"
	// ReasonSubscriptionPlanLimit refuses creating a subscription plan for a
	// tenant that holds as many as it may.
	ReasonSubscriptionPlanLimit = "SUBSCRIPTION_PLAN_LIMIT"
	// ReasonWebhookEndpointLimit refuses a webhook endpoint past the most one
	// tenant keeps.
	ReasonWebhookEndpointLimit = "WEBHOOK_ENDPOINT_LIMIT"
	// ReasonTenantDeleting refuses resuming a tenant an operator asked to
	// delete: the worker is erasing it.
	ReasonTenantDeleting = "TENANT_DELETING"
	// ReasonTenantSettingsChanged refuses a tenant settings save based on an
	// older revision of the whole setting.
	ReasonTenantSettingsChanged = "TENANT_SETTINGS_CHANGED"
	// ReasonTenantNotSuspended refuses deleting a tenant that is not
	// suspended: only a tenant already refused everywhere may be deleted.
	ReasonTenantNotSuspended = "TENANT_NOT_SUSPENDED"
	// ReasonTenantSuspended refuses every request for a tenant the platform
	// operator has suspended.
	ReasonTenantSuspended = "TENANT_SUSPENDED"
	// A wait-for-free ticket refused without being spent: the series does not
	// offer the rule, the episode is free to everyone already, it is one of the
	// latest episodes the rule keeps a ticket off, or the reader's next ticket
	// is not ready yet.
	ReasonWaitFreeNotOffered      = "WAIT_FREE_NOT_OFFERED"
	ReasonWaitFreeEpisodeFree     = "WAIT_FREE_EPISODE_FREE"
	ReasonWaitFreeEpisodeExcluded = "WAIT_FREE_EPISODE_EXCLUDED"
	ReasonWaitFreeNotRecharged    = "WAIT_FREE_NOT_RECHARGED"

	// FieldReasonPageSlugReserved is a BadRequest field-violation reason, not
	// an ErrorInfo one: the page slug names a path the public site keeps for
	// its own screens.
	FieldReasonPageSlugReserved = "PAGE_SLUG_RESERVED"

	// FieldReasonPageSlugUnreachable is a BadRequest field-violation reason:
	// the public site answers the page slug's path before it looks at pages.
	FieldReasonPageSlugUnreachable = "PAGE_SLUG_UNREACHABLE"

	// FieldReasonEmailDisposableDomain is a BadRequest field-violation reason:
	// the address is on a domain the disposable-domain list names, and the
	// tenant has the list switched on.
	FieldReasonEmailDisposableDomain = "EMAIL_DISPOSABLE_DOMAIN"

	// FieldReasonEmailRefused is a BadRequest field-violation reason: the
	// address matches an address or a domain the tenant refuses.
	FieldReasonEmailRefused = "EMAIL_REFUSED"

	// FieldReasonPasswordTooShort is a BadRequest field-violation reason: the
	// new password has fewer characters than auth.MinPasswordLength.
	FieldReasonPasswordTooShort = "PASSWORD_TOO_SHORT"

	// FieldReasonPasswordTooLong is a BadRequest field-violation reason: the
	// new password has more bytes than auth.MaxPasswordBytes.
	FieldReasonPasswordTooLong = "PASSWORD_TOO_LONG"

	// FieldReasonPasswordTooCommon is a BadRequest field-violation reason: the
	// new password is one of the most common ones, or the account's own email
	// address.
	FieldReasonPasswordTooCommon = "PASSWORD_TOO_COMMON"

	// FieldReasonImageAnimated is a BadRequest field-violation reason: the
	// uploaded image holds more than one frame, whatever its frames show.
	FieldReasonImageAnimated = "IMAGE_ANIMATED"

	FieldReasonCredentialRequired            = "CREDENTIAL_REQUIRED"
	FieldReasonCredentialTooShort            = "CREDENTIAL_TOO_SHORT"
	FieldReasonSMTPPasswordServerChanged     = "SMTP_PASSWORD_SERVER_CHANGED"
	FieldReasonSMTPStoredPasswordUnavailable = "SMTP_STORED_PASSWORD_UNAVAILABLE"
	FieldReasonSMTPUsernameRequiresTLS       = "SMTP_USERNAME_REQUIRES_TLS"
	FieldReasonThemeColorContrast            = "THEME_COLOR_CONTRAST"
	FieldReasonThemeHexColorInvalid          = "THEME_HEX_COLOR_INVALID"

	// MetadataCreditCount is the ErrorInfo metadata key for how many credits
	// still name a creator role that cannot be deleted. The value is a decimal
	// integer in decimal digits, with no sign or thousands separator.
	MetadataCreditCount = "credit_count"

	// MetadataFilename is the ErrorInfo metadata key for the name of the file an
	// upload of several was refused for, or its path in the archive, on
	// ReasonImageAnimated and ReasonImageRefused.
	MetadataFilename = "filename"

	// MetadataNextAvailableAt is the ErrorInfo metadata key for the RFC3339
	// instant a reader's next wait-for-free ticket is ready, on
	// ReasonWaitFreeNotRecharged.
	MetadataNextAvailableAt = "next_available_at"

	// MetadataShortfall is the ErrorInfo metadata key for the coins a reader
	// is short of a payment by, on ReasonCoinBalanceInsufficient, and
	// MetadataCoinPrice the coin price in force, on ReasonCoinPriceChanged.
	// Both are decimal integers.
	MetadataShortfall = "shortfall"
	MetadataCoinPrice = "coin_price"

	// MetadataReaderCount is the ErrorInfo metadata key for how many readers
	// hold coins that have not expired, on ReasonCoinBalancesOutstanding. The
	// value is a decimal integer.
	MetadataReaderCount = "reader_count"

	// MetadataSubscriptionCount is the ErrorInfo metadata key for how many
	// subscriptions a store goes on billing, on
	// ReasonAppStoreSubscriptionsOutstanding and
	// ReasonGooglePlaySubscriptionsOutstanding. The value is a decimal integer.
	MetadataSubscriptionCount = "subscription_count"
)

// NewFieldViolationError reports that one request field caused a rejected RPC.
// Field uses the protobuf request field name, rather than a localized label.
func NewFieldViolationError(code connect.Code, err error, field string) *connect.Error {
	return withDetail(code, err, &errdetails.BadRequest{
		FieldViolations: []*errdetails.BadRequest_FieldViolation{{Field: field}},
	})
}

// FromFieldError reports a [fielderr.Invalid] as invalid_argument and a
// [fielderr.Conflict] as already_exists, each naming its field. A refusal a
// client words apart from the field's other refusals, such as a password too
// short, carries its reason as well. It answers nil for any other error.
func FromFieldError(err error) *connect.Error {
	var invalid *fielderr.Invalid
	if errors.As(err, &invalid) {
		if reason := fieldReason(invalid.Err); reason != "" {
			return NewFieldViolationErrorWithReason(connect.CodeInvalidArgument, invalid, invalid.Field, reason)
		}
		return NewFieldViolationError(connect.CodeInvalidArgument, invalid, invalid.Field)
	}
	var conflict *fielderr.Conflict
	if errors.As(err, &conflict) {
		return NewFieldViolationError(connect.CodeAlreadyExists, conflict, conflict.Field)
	}
	return nil
}

// fieldReason is the field-violation reason err is reported with, or "" for a
// refusal that has none.
func fieldReason(err error) string {
	switch {
	case errors.Is(err, auth.ErrPasswordTooShort):
		return FieldReasonPasswordTooShort
	case errors.Is(err, auth.ErrPasswordTooLong):
		return FieldReasonPasswordTooLong
	case errors.Is(err, auth.ErrPasswordTooCommon):
		return FieldReasonPasswordTooCommon
	}
	return ""
}

// NewPasswordError refuses a new password [auth.CheckNewPassword] did not
// accept, as invalid_argument on the request field that carried it.
func NewPasswordError(err error, field string) *connect.Error {
	return FromFieldError(&fielderr.Invalid{Field: field, Err: err})
}

// NewFieldViolationErrorWithReason is NewFieldViolationError with the
// violation's reason set, for a field that can be refused for more than one cause.
func NewFieldViolationErrorWithReason(code connect.Code, err error, field, reason string) *connect.Error {
	return withDetail(code, err, &errdetails.BadRequest{
		FieldViolations: []*errdetails.BadRequest_FieldViolation{{Field: field, Reason: reason}},
	})
}

// NewUploadedImageError lays the refusal of an uploaded image on field, with a
// reason where a client words it apart from the image's other refusals.
func NewUploadedImageError(err error, field string) *connect.Error {
	if errors.Is(err, imageproc.ErrAnimated) {
		return NewFieldViolationErrorWithReason(connect.CodeInvalidArgument, err, field, FieldReasonImageAnimated)
	}
	return NewFieldViolationError(connect.CodeInvalidArgument, err, field)
}

// NewErrorInfoError reports a stable reason for a failure that is not tied to a
// single invalid request field.
func NewErrorInfoError(code connect.Code, err error, reason string) *connect.Error {
	return NewErrorInfoErrorWithMetadata(code, err, reason, nil)
}

// NewErrorInfoErrorWithMetadata is NewErrorInfoError with stringly-typed
// metadata the caller can read without parsing the English message.
func NewErrorInfoErrorWithMetadata(code connect.Code, err error, reason string, metadata map[string]string) *connect.Error {
	return withDetail(code, err, &errdetails.ErrorInfo{
		Domain:   ErrorInfoDomain,
		Reason:   reason,
		Metadata: metadata,
	})
}

// NewPageTokenError answers a page token that is refused, whatever the reason:
// it is malformed, or was issued for another order, filter, query, or surface.
// Naming the reason would tell the caller what a token carries.
func NewPageTokenError() *connect.Error {
	return connect.NewError(connect.CodeInvalidArgument, "token is invalid")
}

// DecodePageToken decodes the token of a list request and, unless it is empty,
// the boundary keys decode reads from it: a decoder of the pagination package, or
// a list's own when it sorts by other columns. Any error is NewPageTokenError's.
func DecodePageToken[K any](token string, decode func(pagination.Cursor) (K, error)) (pagination.Cursor, K, error) {
	var none K
	cursor, err := pagination.Decode(token)
	if err != nil {
		return pagination.Cursor{}, none, NewPageTokenError()
	}
	if cursor.IsZero() {
		return cursor, none, nil
	}
	keys, err := decode(cursor)
	if err != nil {
		return pagination.Cursor{}, none, NewPageTokenError()
	}
	return cursor, keys, nil
}

// NewRateLimitedError is the one answer every exhausted allowance gives. It
// says how long the wait is and nothing about which rule ran out or what the
// caller asked for, so a caller cannot map the limits themselves from it, and
// two requests refused for different reasons are indistinguishable.
//
// The wait goes out as the Retry-After response header of the call ctx is
// serving, which is where a connect-go v2 error's headers live.
func NewRateLimitedError(ctx context.Context, retryAfter time.Duration) *connect.Error {
	if seconds := int(math.Ceil(retryAfter.Seconds())); seconds > 0 {
		if info, ok := connect.CallInfoForServerContext(ctx); ok {
			info.ResponseHeader().Set("Retry-After", strconv.Itoa(seconds))
		}
	}
	return connect.NewError(connect.CodeResourceExhausted, "too many requests, try again later")
}

func withDetail(code connect.Code, err error, message proto.Message) *connect.Error {
	rpcError := connect.NewError(code, err.Error()).WithCause(err)
	detail, detailErr := connectproto.NewErrorDetail(message)
	if detailErr == nil {
		rpcError = rpcError.WithDetail(detail)
	}
	return rpcError
}
