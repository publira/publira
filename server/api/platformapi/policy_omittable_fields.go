package platformapi

import (
	"github.com/publira/publira/server/internal/platformpolicy"
	publirasplatformv1 "github.com/publira/publira/server/internal/proto/gen/publira/platform/v1"
)

// omittablePolicyField is a field of PlatformPolicy that UpdatePlatformPolicy
// keeps the stored value of when a request leaves it out.
type omittablePolicyField struct {
	// path names the field from PlatformPolicy, as a field violation does.
	path string
	// since is the first release whose Platform Console sends the field, which
	// can be later than the one whose API accepts it. The console of the
	// release before it leaves the field out, so the entry has to outlive
	// since by a release. It is empty until a release sends the field.
	since string
	// omitted reports whether a request leaves the field out.
	omitted func(requested *publirasplatformv1.PlatformPolicy) bool
	// keep copies the field from the stored policy.
	keep func(policy *platformpolicy.Policy, stored platformpolicy.Policy)
}

// omittablePolicyFields are the fields that reached the policy after the
// console screens that save it. Those screens are deployed apart from this
// server and may predate a field, so a save from one keeps what is stored
// rather than being refused or switching a requirement off.
var omittablePolicyFields = []omittablePolicyField{
	{
		path:  "wait_free_ticket_use",
		since: "v0.1.0",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetWaitFreeTicketUse() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.WaitFreeTicketUse = stored.WaitFreeTicketUse
		},
	},
	{
		path:  "login_attempts_per_account",
		since: "v0.1.0",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetLoginAttemptsPerAccount() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.LoginAttemptsPerAccount = stored.LoginAttemptsPerAccount
		},
	},
	{
		path:  "login_attempts_per_source",
		since: "v0.1.0",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetLoginAttemptsPerSource() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.LoginAttemptsPerSource = stored.LoginAttemptsPerSource
		},
	},
	{
		path:  platformpolicy.FieldMFARequiredForPlatformOperator,
		since: "v0.1.0",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.MfaRequiredForPlatformOperator == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.MFARequiredForPlatformOperator = stored.MFARequiredForPlatformOperator
		},
	},
	{
		path:  "community_limit_defaults.notification_settings",
		since: "v0.3.1",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetCommunityLimitDefaults().GetNotificationSettings() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.Community.NotificationSettingsUpdate = stored.Community.NotificationSettingsUpdate
		},
	},
	{
		path:    "tenant_coins_allowed",
		since:   "v0.5.0",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.TenantCoinsAllowed == nil },
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.TenantCoinsAllowed = stored.TenantCoinsAllowed
		},
	},
	{
		path:  platformpolicy.FieldAnonymousReadLimits,
		since: "v0.6.0",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetAnonymousReadLimits() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.AnonymousReads = stored.AnonymousReads
		},
	},
	{
		path:  "legal_page_agreement",
		since: "v0.6.3",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetLegalPageAgreement() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.LegalPageAgreement = stored.LegalPageAgreement
		},
	},
	{
		path:    "identity_link",
		since:   "v0.6.3",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.GetIdentityLink() == nil },
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.IdentityLink = stored.IdentityLink
		},
	},
	{
		path:    "icon_change",
		since:   "v0.6.3",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.GetIconChange() == nil },
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.IconChange = stored.IconChange
		},
	},
	{
		path:    "passkey",
		since:   "v0.6.3",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.GetPasskey() == nil },
		keep:    func(policy *platformpolicy.Policy, stored platformpolicy.Policy) { policy.Passkey = stored.Passkey },
	},
	{
		path:  "series_remainder_checkout",
		since: "v0.6.3",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetSeriesRemainderCheckout() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.SeriesRemainderCheckout = stored.SeriesRemainderCheckout
		},
	},
	{
		path:  "subscription_checkout",
		since: "v0.6.3",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetSubscriptionCheckout() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.SubscriptionCheckout = stored.SubscriptionCheckout
		},
	},
	{
		path:    "coin_payment",
		since:   "v0.6.3",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.GetCoinPayment() == nil },
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.CoinPayment = stored.CoinPayment
		},
	},
	{
		path:    "purchase_checkout",
		since:   "v0.6.3",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.GetPurchaseCheckout() == nil },
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.PurchaseCheckout = stored.PurchaseCheckout
		},
	},
	{
		path:    "data_export",
		since:   "v0.6.3",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.GetDataExport() == nil },
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.DataExport = stored.DataExport
		},
	},
	{
		path:  "promotion_code_attempt",
		since: "v0.6.3",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetPromotionCodeAttempt() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.PromotionCodeAttempt = stored.PromotionCodeAttempt
		},
	},
	{
		path:    "api_key_request",
		since:   "v0.6.3",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.GetApiKeyRequest() == nil },
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.APIKeyRequest = stored.APIKeyRequest
		},
	},
	{
		path:  "content_view_per_client",
		since: "v0.7.3",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetContentViewPerClient() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.ContentViewPerClient = stored.ContentViewPerClient
		},
	},
	{
		path:    "push_device",
		since:   "v0.7.4",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.GetPushDevice() == nil },
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.PushDevice = stored.PushDevice
		},
	},
	{
		path:  "payment_webhook_per_client",
		since: "v0.7.5",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetPaymentWebhookPerClient() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.PaymentWebhookPerClient = stored.PaymentWebhookPerClient
		},
	},
	{
		path:  "inbound_email_replies_per_message",
		since: "v0.9.0",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetInboundEmailRepliesPerMessage() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.InboundEmailRepliesPerMessage = stored.InboundEmailRepliesPerMessage
		},
	},
	{
		path:  "inbound_email_replies_per_tenant",
		since: "v0.9.0",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetInboundEmailRepliesPerTenant() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.InboundEmailRepliesPerTenant = stored.InboundEmailRepliesPerTenant
		},
	},
	{
		path:    "follow",
		since:   "v0.9.1",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.GetFollow() == nil },
		keep:    func(policy *platformpolicy.Policy, stored platformpolicy.Policy) { policy.Follow = stored.Follow },
	},
	{
		path:    "profile_update",
		since:   "v0.9.1",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.GetProfileUpdate() == nil },
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.ProfileUpdate = stored.ProfileUpdate
		},
	},
	{
		path:    "mark_as_read",
		since:   "v0.9.1",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.GetMarkAsRead() == nil },
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.MarkAsRead = stored.MarkAsRead
		},
	},
	{
		path:    "reading_progress",
		since:   "v0.9.1",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool { return requested.GetReadingProgress() == nil },
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.ReadingProgress = stored.ReadingProgress
		},
	},
	{
		path:  "comment_withdrawal",
		since: "v0.9.1",
		omitted: func(requested *publirasplatformv1.PlatformPolicy) bool {
			return requested.GetCommentWithdrawal() == nil
		},
		keep: func(policy *platformpolicy.Policy, stored platformpolicy.Policy) {
			policy.CommentWithdrawal = stored.CommentWithdrawal
		},
	},
}

// omittedPolicyFields returns the omittablePolicyFields requested leaves out.
func omittedPolicyFields(requested *publirasplatformv1.PlatformPolicy) []omittablePolicyField {
	var omitted []omittablePolicyField
	for _, field := range omittablePolicyFields {
		if field.omitted(requested) {
			omitted = append(omitted, field)
		}
	}
	return omitted
}
