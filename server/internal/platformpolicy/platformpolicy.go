// Package platformpolicy resolves the platform's security and abuse-control
// policy from the platform_policy_config row, or Defaults when none is saved,
// and saves that row. The platform API's PlatformPolicyService and publiractl
// policy are adapters over its save.
//
// A refusal of what the caller asked for is a [*fielderr.Invalid] naming the
// field at fault or [ErrConflict]; any other error is the database's.
package platformpolicy

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"strings"
	"sync"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
)

// MinuteDay is a burst allowance per minute paired with a budget per day.
type MinuteDay struct {
	PerMinute int
	PerDay    int
}

// HourDay is an allowance per hour paired with a budget per day.
type HourDay struct {
	PerHour int
	PerDay  int
}

// ReadWindow is the one window the anonymous read limits count a client's
// reads in. One rule rather than a burst and a budget is one counter, and so
// one round trip to Redis, on every read the server answers: a limit that
// doubled the cost of each image would be paid by every reader to slow down a
// few.
const ReadWindow = 10 * time.Second

// ReadLimits are the anonymous reads one client may make of a storefront in a
// ReadWindow, each from a budget of its own.
type ReadLimits struct {
	// PublicAPI is every publira.v1 procedure but the catalog search.
	PublicAPI int
	// Search is the catalog search procedures, CatalogService's
	// SearchPublished…. Each runs the most expensive query a reader can ask
	// for, so it has a budget a client that has spent the public API's still
	// has, and the other way round.
	Search int
	// Images is the image routes of a tenant's site and image hosts, and
	// the same count again, kept apart, for those of its console host.
	Images int
}

// EdgeRate is a read allowance as the edge writes it: a burst a client may
// send at once, refilled at a rate per second.
type EdgeRate struct {
	Burst     int
	PerSecond int
}

// Admitted is the most the edge admits from one client in a ReadWindow.
func (r EdgeRate) Admitted() int {
	return r.Burst + r.PerSecond*int(ReadWindow/time.Second)
}

// EdgeReadRates are the allowances `infra/proxy/README.md` (Request rates)
// gives the edge.
var EdgeReadRates = struct {
	PublicAPI, Search, Images EdgeRate
}{
	PublicAPI: EdgeRate{Burst: 120, PerSecond: 20},
	Search:    EdgeRate{Burst: 20, PerSecond: 2},
	Images:    EdgeRate{Burst: 600, PerSecond: 60},
}

// EdgeReadLimits are the most the edge admits from one client in a
// ReadWindow, which is the least a read limit may be: a server tighter than
// the edge would refuse a reader the edge lets through, and the edge is where
// an operator raises an allowance for readers who share one address.
func EdgeReadLimits() ReadLimits {
	return ReadLimits{
		PublicAPI: EdgeReadRates.PublicAPI.Admitted(),
		Search:    EdgeReadRates.Search.Admitted(),
		Images:    EdgeReadRates.Images.Admitted(),
	}
}

// readHeadroom is how far past the edge the default read limits reach. The
// server counts more than the edge sees: the calls web-storefront makes for a
// signed-in reader, and the uncached ones it makes for a guest, carry the
// reader's address, and arrive on top of what the reader asked the edge for
// directly.
const readHeadroom = 2

// CommunityLimits are the reader-facing limits a tenant starts from. Each one
// is also the loosest value a tenant may set for itself.
type CommunityLimits struct {
	CommentPost   MinuteDay
	CommentReport MinuteDay
	// DuplicateCommentWindow is how long the same body by the same reader on
	// the same episode is refused. It is a whole number of minutes.
	DuplicateCommentWindow   time.Duration
	EpisodeRating            MinuteDay
	ContactMessagePerAccount HourDay
	ContactMessagePerClient  HourDay
	ViewerPreferencesUpdate  MinuteDay
	// NotificationSettingsUpdate bounds the times one reader may store their
	// notification settings. The app saves on every press of a switch, so a
	// press is as cheap as one of the viewer's.
	NotificationSettingsUpdate MinuteDay
}

// Policy is the platform's security and abuse-control policy.
type Policy struct {
	MFARequiredForTenantAdmin bool
	// MFARequiredForPlatformOperator holds every operator of the platform
	// console with no authenticator at enrollment before it gets a session.
	MFARequiredForPlatformOperator bool
	PasswordVerification           MinuteDay
	MailRequestsPerAddress         HourDay
	MailRequestsPerSource          HourDay
	Community                      CommunityLimits
	// StorePurchaseConfirmation bounds the store transactions one reader may
	// hand the server, each of which it verifies with the store.
	StorePurchaseConfirmation MinuteDay
	// WaitFreeTicketUse bounds the wait-for-free tickets one reader may ask to
	// spend. A spent one is bounded by the series' recharge interval already;
	// this is what bounds the refused ones.
	WaitFreeTicketUse MinuteDay
	// LegalPageAgreement bounds the agreements to the tenant's terms and
	// privacy policy one reader may send. Sending one twice writes nothing, so
	// what this bounds is the reads every request makes.
	LegalPageAgreement MinuteDay
	// IdentityLink bounds the provider accounts one reader may ask to link or
	// unlink. A reader keeps one per provider, so what this bounds is the
	// refused links, each of which verifies a token and reads the reader's
	// links, and how fast one account can unlink and link again.
	IdentityLink MinuteDay
	// IconChange bounds the icon uploads, preset picks, and removals one reader
	// may make.
	// Each upload leaves an object in the bucket until the orphan sweep runs,
	// so what this bounds is the objects one account can leave there.
	IconChange MinuteDay
	// Passkey bounds the passkey registrations and confirmations one reader
	// may begin, and the passkeys they may rename or remove. Each begin stores
	// a ceremony until it expires, so what this bounds is the rows one account
	// can make the storefront keep and the writes it can make it repeat.
	Passkey MinuteDay
	// SeriesRemainderCheckout bounds the checkouts of the rest of a series one
	// reader may start. Each start may write a series bundle and asks the
	// payment provider for a checkout, so what this bounds is the writes and
	// the provider requests one account can make the storefront repeat.
	SeriesRemainderCheckout MinuteDay
	// SubscriptionCheckout bounds the subscriptions one reader may start,
	// through a checkout on the site or through the app's store, counted
	// together. A checkout writes the reader's latest checkout, may expire the
	// one before it, and asks the payment provider for a checkout, and a store
	// start writes an intent, so what this bounds is the writes and the
	// provider requests one account can make the storefront repeat. Reading
	// the reader's subscription again from its provider or store once its
	// period has passed is such a request too, and counts with them, and so is
	// asking the provider for a billing portal.
	SubscriptionCheckout MinuteDay
	// CoinPayment bounds the episodes one reader may pay for with coins. Each
	// payment writes a purchase and the coins it spent, so what this bounds is
	// the writes one account can make the storefront repeat.
	CoinPayment MinuteDay
	// PurchaseCheckout bounds the purchases of an episode, a volume, or a coin
	// pack, and the tips, one reader may start, on the web and through the
	// app's store together. A checkout writes nothing, but each one asks the payment
	// provider for a checkout on the tenant's credentials, and a store
	// purchase writes its intent on every start, so what this bounds is the
	// provider requests and the writes one account can make the storefront
	// repeat. A reader buying a series one episode at a time starts a purchase
	// per episode, so its day is wider than the other checkouts'.
	PurchaseCheckout MinuteDay
	// PromotionCodeAttempt bounds how often one reader may have a promotion
	// code looked up: a quote of one, and every checkout or store purchase
	// started with one. A code is a secret the tenant handed out, so what this
	// bounds is how fast one account can guess at a tenant's codes, and it is
	// narrower than the checkouts it rides on.
	PromotionCodeAttempt MinuteDay
	// APIKeyRequest bounds how many requests one of a tenant's API keys may
	// make to the tenant console's API. A key is a system's, not a person's,
	// so the budget is sized for a sync job reading a catalog page by page,
	// and it bounds what one leaked key can cost the database.
	APIKeyRequest MinuteDay
	// ContentViewPerClient bounds the page views one client may have recorded,
	// signed in or not. A view needs no account and every one is a row in
	// content_events and a point in a tenant's rankings, so what this bounds
	// is how far one client can move those rankings and grow that table.
	ContentViewPerClient MinuteDay
	// PushDevice bounds the push devices one reader may register or remove.
	// Each registration is a destination the worker sends every notification
	// for that reader to, and one past the account's cap replaces the oldest,
	// so what this bounds is how fast one account can churn those rows.
	PushDevice MinuteDay
	// Follow bounds the follows and unfollows one reader may make, counted
	// together. Each one writes or deletes a row the follow updates are read
	// from, so what this bounds is how fast one account can churn them.
	Follow MinuteDay
	// ProfileUpdate bounds the times one reader may change their name or
	// birth date. Each one rewrites the account row.
	ProfileUpdate MinuteDay
	// MarkAsRead bounds the times one reader may mark an announcement or a
	// notification as read, one at a time or all at once, counted together.
	// A reader opening their notifications one after another marks each, so
	// it is as wide as a reader reading their inbox needs.
	MarkAsRead MinuteDay
	// ReadingProgress bounds the times one reader may record an episode as
	// finished or save the page they rest on, counted together. The storefront
	// saves a page once the reader has rested on it for a moment, and the app
	// sends what it recorded offline in one go once it is back online, so it
	// is the widest of the per-reader limits.
	ReadingProgress MinuteDay
	// CommentWithdrawal bounds the comments one reader may withdraw. Each
	// withdrawal rewrites the comment and may drop the episode's cached
	// comment list.
	CommentWithdrawal MinuteDay
	// PaymentWebhookPerClient bounds the notifications one client may hand
	// the webhook of one tenant through a payment provider that signs none.
	// The server reads each one back from the provider's API on the tenant's
	// credentials, so what this bounds is how much of the tenant's quota with
	// the provider one client can spend. It is counted per tenant as well as
	// per client, because the provider's own servers send every tenant's
	// notifications from the same few addresses.
	PaymentWebhookPerClient MinuteDay
	// InboundEmailRepliesPerMessage bounds the replies mailed back to one
	// contact message that the inbound email webhook stores under it. Anyone
	// who knows a message's reply address can mail it, and each stored reply
	// is an event for the tenant's webhook endpoints, so what this bounds is
	// how much one such sender can put in front of the tenant.
	InboundEmailRepliesPerMessage HourDay
	// InboundEmailRepliesPerTenant bounds the replies the inbound email
	// webhook stores under all of one tenant's contact messages together, so
	// that a sender holding the reply addresses of many messages is bounded
	// too.
	InboundEmailRepliesPerTenant HourDay
	// LoginAttemptsPerAccount bounds the passwords tried at sign-in for one
	// address within its tenant, or within the platform console, at one client
	// source or from one device the address signed in from before. The devices
	// it never signed in from share a multiple of it, which internal/loginguard
	// sets. A sign-in whose password is right clears the count of its source or
	// device.
	LoginAttemptsPerAccount MinuteDay
	// LoginAttemptsPerSource bounds the sign-ins one client source may fail,
	// across every address, tenant and console.
	LoginAttemptsPerSource HourDay
	// DataExport bounds the archives of what the install keeps about them one
	// reader may ask for. Each request has the worker read every table that
	// holds the reader's rows and store the result in the bucket, so what this
	// bounds is the load one account can put on the database and the objects
	// it can leave in the bucket.
	DataExport HourDay
	// AnonymousReads bounds the reads one client may make of a storefront,
	// behind the edge's own limits on the same reads.
	AnonymousReads ReadLimits
	// DisposableEmailDomainsURL is where the list of disposable email domains
	// is read from. Empty means there is no list: none ships with the server.
	DisposableEmailDomainsURL string
	// TenantCoinsAllowed lets a tenant issue coins. While it is false no
	// tenant's coins are sold or spent, whatever the tenant's own setting
	// says, and every balance is kept.
	TenantCoinsAllowed bool
}

// FieldDuplicateCommentWindow is the one field of the PlatformPolicy message
// that is not half of a limit.
const FieldDuplicateCommentWindow = "community_limit_defaults.duplicate_comment_window_minutes"

// FieldDisposableEmailDomainsURL is the field of the PlatformPolicy message
// that names where the disposable email domain list is read from.
const FieldDisposableEmailDomainsURL = "disposable_email_domains_url"

// FieldMFARequiredForPlatformOperator is the field of the PlatformPolicy
// message that requires the second factor of every platform operator.
const FieldMFARequiredForPlatformOperator = "mfa_required_for_platform_operator"

// FieldAnonymousReadLimits is the field of the PlatformPolicy message that
// holds the anonymous read limits.
const FieldAnonymousReadLimits = "anonymous_read_limits"

// MaxDisposableEmailDomainsURLLength bounds the URL of the disposable email
// domain list, as the column's check constraint does.
const MaxDisposableEmailDomainsURLLength = 2048

// MaxDuplicateCommentWindow bounds the duplicate-comment window. Past a week
// the refusal stops reading as "you just said that".
const MaxDuplicateCommentWindow = 7 * 24 * time.Hour

// Defaults is the policy of a platform that has saved none: the values a
// deployment got from the environment before the policy became a setting.
func Defaults() Policy {
	edge := EdgeReadLimits()
	return Policy{
		MFARequiredForTenantAdmin:      false,
		MFARequiredForPlatformOperator: false,
		PasswordVerification:           MinuteDay{PerMinute: 5, PerDay: 50},
		MailRequestsPerAddress:         HourDay{PerHour: 5, PerDay: 20},
		MailRequestsPerSource:          HourDay{PerHour: 30, PerDay: 150},
		Community: CommunityLimits{
			CommentPost:                MinuteDay{PerMinute: 10, PerDay: 100},
			CommentReport:              MinuteDay{PerMinute: 10, PerDay: 50},
			DuplicateCommentWindow:     10 * time.Minute,
			EpisodeRating:              MinuteDay{PerMinute: 30, PerDay: 300},
			ContactMessagePerAccount:   HourDay{PerHour: 3, PerDay: 10},
			ContactMessagePerClient:    HourDay{PerHour: 10, PerDay: 30},
			ViewerPreferencesUpdate:    MinuteDay{PerMinute: 30, PerDay: 300},
			NotificationSettingsUpdate: MinuteDay{PerMinute: 30, PerDay: 300},
		},
		StorePurchaseConfirmation: MinuteDay{PerMinute: 10, PerDay: 100},
		WaitFreeTicketUse:         MinuteDay{PerMinute: 10, PerDay: 100},
		LegalPageAgreement:        MinuteDay{PerMinute: 10, PerDay: 50},
		IdentityLink:              MinuteDay{PerMinute: 5, PerDay: 20},
		IconChange:                MinuteDay{PerMinute: 5, PerDay: 20},
		Passkey:                   MinuteDay{PerMinute: 10, PerDay: 50},
		SeriesRemainderCheckout:   MinuteDay{PerMinute: 10, PerDay: 50},
		SubscriptionCheckout:      MinuteDay{PerMinute: 10, PerDay: 50},
		CoinPayment:               MinuteDay{PerMinute: 20, PerDay: 500},
		PurchaseCheckout:          MinuteDay{PerMinute: 10, PerDay: 100},
		PromotionCodeAttempt:      MinuteDay{PerMinute: 5, PerDay: 30},
		APIKeyRequest:             MinuteDay{PerMinute: 600, PerDay: 100000},
		ContentViewPerClient:      MinuteDay{PerMinute: 60, PerDay: 3000},
		PushDevice:                MinuteDay{PerMinute: 10, PerDay: 50},
		Follow:                    MinuteDay{PerMinute: 30, PerDay: 300},
		ProfileUpdate:             MinuteDay{PerMinute: 10, PerDay: 50},
		MarkAsRead:                MinuteDay{PerMinute: 60, PerDay: 1000},
		ReadingProgress:           MinuteDay{PerMinute: 60, PerDay: 3000},
		CommentWithdrawal:         MinuteDay{PerMinute: 10, PerDay: 100},
		PaymentWebhookPerClient:   MinuteDay{PerMinute: 120, PerDay: 10000},
		// A reader answering an answer writes a few replies an hour at most,
		// and a tenant's whole inbox rarely gets more than a few a minute.
		InboundEmailRepliesPerMessage: HourDay{PerHour: 10, PerDay: 30},
		InboundEmailRepliesPerTenant:  HourDay{PerHour: 300, PerDay: 3000},
		LoginAttemptsPerAccount:       MinuteDay{PerMinute: 5, PerDay: 50},
		LoginAttemptsPerSource:        HourDay{PerHour: 60, PerDay: 300},
		DataExport:                    HourDay{PerHour: 1, PerDay: 1},
		AnonymousReads: ReadLimits{
			PublicAPI: readHeadroom * edge.PublicAPI,
			Search:    readHeadroom * edge.Search,
			Images:    readHeadroom * edge.Images,
		},
		TenantCoinsAllowed: false,
	}
}

// Validate reports the first value no reader or form could live within, as a
// [*fielderr.Invalid] naming its field in the PlatformPolicy message. A limit
// of zero refuses everyone, and a day allowing less than the shorter window
// inside it is a burst rule that can never bind.
func (p Policy) Validate() error {
	for _, limit := range []struct {
		name   string
		window string
		short  int
		day    int
	}{
		{"password_verification", "per_minute", p.PasswordVerification.PerMinute, p.PasswordVerification.PerDay},
		{"mail_requests_per_address", "per_hour", p.MailRequestsPerAddress.PerHour, p.MailRequestsPerAddress.PerDay},
		{"mail_requests_per_source", "per_hour", p.MailRequestsPerSource.PerHour, p.MailRequestsPerSource.PerDay},
		{"community_limit_defaults.comment_post", "per_minute", p.Community.CommentPost.PerMinute, p.Community.CommentPost.PerDay},
		{"community_limit_defaults.comment_report", "per_minute", p.Community.CommentReport.PerMinute, p.Community.CommentReport.PerDay},
		{"community_limit_defaults.episode_rating", "per_minute", p.Community.EpisodeRating.PerMinute, p.Community.EpisodeRating.PerDay},
		{"community_limit_defaults.contact_message_per_account", "per_hour", p.Community.ContactMessagePerAccount.PerHour, p.Community.ContactMessagePerAccount.PerDay},
		{"community_limit_defaults.contact_message_per_client", "per_hour", p.Community.ContactMessagePerClient.PerHour, p.Community.ContactMessagePerClient.PerDay},
		{"community_limit_defaults.viewer_preferences", "per_minute", p.Community.ViewerPreferencesUpdate.PerMinute, p.Community.ViewerPreferencesUpdate.PerDay},
		{"community_limit_defaults.notification_settings", "per_minute", p.Community.NotificationSettingsUpdate.PerMinute, p.Community.NotificationSettingsUpdate.PerDay},
		{"store_purchase_confirmation", "per_minute", p.StorePurchaseConfirmation.PerMinute, p.StorePurchaseConfirmation.PerDay},
		{"wait_free_ticket_use", "per_minute", p.WaitFreeTicketUse.PerMinute, p.WaitFreeTicketUse.PerDay},
		{"legal_page_agreement", "per_minute", p.LegalPageAgreement.PerMinute, p.LegalPageAgreement.PerDay},
		{"identity_link", "per_minute", p.IdentityLink.PerMinute, p.IdentityLink.PerDay},
		{"icon_change", "per_minute", p.IconChange.PerMinute, p.IconChange.PerDay},
		{"passkey", "per_minute", p.Passkey.PerMinute, p.Passkey.PerDay},
		{"series_remainder_checkout", "per_minute", p.SeriesRemainderCheckout.PerMinute, p.SeriesRemainderCheckout.PerDay},
		{"subscription_checkout", "per_minute", p.SubscriptionCheckout.PerMinute, p.SubscriptionCheckout.PerDay},
		{"coin_payment", "per_minute", p.CoinPayment.PerMinute, p.CoinPayment.PerDay},
		{"purchase_checkout", "per_minute", p.PurchaseCheckout.PerMinute, p.PurchaseCheckout.PerDay},
		{"promotion_code_attempt", "per_minute", p.PromotionCodeAttempt.PerMinute, p.PromotionCodeAttempt.PerDay},
		{"api_key_request", "per_minute", p.APIKeyRequest.PerMinute, p.APIKeyRequest.PerDay},
		{"content_view_per_client", "per_minute", p.ContentViewPerClient.PerMinute, p.ContentViewPerClient.PerDay},
		{"push_device", "per_minute", p.PushDevice.PerMinute, p.PushDevice.PerDay},
		{"follow", "per_minute", p.Follow.PerMinute, p.Follow.PerDay},
		{"profile_update", "per_minute", p.ProfileUpdate.PerMinute, p.ProfileUpdate.PerDay},
		{"mark_as_read", "per_minute", p.MarkAsRead.PerMinute, p.MarkAsRead.PerDay},
		{"reading_progress", "per_minute", p.ReadingProgress.PerMinute, p.ReadingProgress.PerDay},
		{"comment_withdrawal", "per_minute", p.CommentWithdrawal.PerMinute, p.CommentWithdrawal.PerDay},
		{"payment_webhook_per_client", "per_minute", p.PaymentWebhookPerClient.PerMinute, p.PaymentWebhookPerClient.PerDay},
		{"inbound_email_replies_per_message", "per_hour", p.InboundEmailRepliesPerMessage.PerHour, p.InboundEmailRepliesPerMessage.PerDay},
		{"inbound_email_replies_per_tenant", "per_hour", p.InboundEmailRepliesPerTenant.PerHour, p.InboundEmailRepliesPerTenant.PerDay},
		{"login_attempts_per_account", "per_minute", p.LoginAttemptsPerAccount.PerMinute, p.LoginAttemptsPerAccount.PerDay},
		{"login_attempts_per_source", "per_hour", p.LoginAttemptsPerSource.PerHour, p.LoginAttemptsPerSource.PerDay},
		{"data_export", "per_hour", p.DataExport.PerHour, p.DataExport.PerDay},
	} {
		short, day := limit.name+"."+limit.window, limit.name+".per_day"
		if limit.short < 1 {
			return &fielderr.Invalid{Field: short, Err: fmt.Errorf("%s must be at least 1, got %d", short, limit.short)}
		}
		if limit.day < limit.short {
			return &fielderr.Invalid{Field: day, Err: fmt.Errorf("%s must be at least %s (%d), got %d", day, short, limit.short, limit.day)}
		}
	}
	if err := p.AnonymousReads.validate(); err != nil {
		return err
	}
	window := p.Community.DuplicateCommentWindow
	if window < time.Minute || window > MaxDuplicateCommentWindow || window%time.Minute != 0 {
		return &fielderr.Invalid{
			Field: FieldDuplicateCommentWindow,
			Err:   fmt.Errorf("%s must be a whole number of minutes from 1 to %d, got %s", FieldDuplicateCommentWindow, int(MaxDuplicateCommentWindow/time.Minute), window),
		}
	}
	if err := validateListURL(p.DisposableEmailDomainsURL); err != nil {
		return &fielderr.Invalid{Field: FieldDisposableEmailDomainsURL, Err: err}
	}
	return nil
}

// validate refuses a read limit below what the edge admits in a ReadWindow.
func (l ReadLimits) validate() error {
	edge := EdgeReadLimits()
	for _, limit := range []struct {
		name       string
		value, min int
	}{
		{"public_api", l.PublicAPI, edge.PublicAPI},
		{"search", l.Search, edge.Search},
		{"images", l.Images, edge.Images},
	} {
		if limit.value < limit.min {
			field := FieldAnonymousReadLimits + "." + limit.name
			return &fielderr.Invalid{
				Field: field,
				Err:   fmt.Errorf("%s must be at least %d, what the edge admits in %s, got %d", field, limit.min, ReadWindow, limit.value),
			}
		}
	}
	return nil
}

// validateListURL accepts no URL, or an absolute http or https one. Where its
// host resolves is checked when the list is read, since it can change after
// the URL is saved: see the disposabledomains package.
func validateListURL(raw string) error {
	if raw == "" {
		return nil
	}
	if len(raw) > MaxDisposableEmailDomainsURLLength {
		return fmt.Errorf("%s must be at most %d bytes", FieldDisposableEmailDomainsURL, MaxDisposableEmailDomainsURLLength)
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" || strings.TrimSpace(raw) != raw {
		return fmt.Errorf("%s must be an absolute http or https URL", FieldDisposableEmailDomainsURL)
	}
	return nil
}

// FromConfig reads a saved row.
func FromConfig(config dbmodels.PlatformPolicyConfig) Policy {
	return Policy{
		MFARequiredForTenantAdmin:      config.MfaRequiredForTenantAdmin,
		MFARequiredForPlatformOperator: config.MfaRequiredForPlatformOperator,
		PasswordVerification:           MinuteDay{PerMinute: int(config.PasswordVerifyLimitPerMinute), PerDay: int(config.PasswordVerifyLimitPerDay)},
		MailRequestsPerAddress:         HourDay{PerHour: int(config.MailRequestLimitPerAddressPerHour), PerDay: int(config.MailRequestLimitPerAddressPerDay)},
		MailRequestsPerSource:          HourDay{PerHour: int(config.MailRequestLimitPerSourcePerHour), PerDay: int(config.MailRequestLimitPerSourcePerDay)},
		Community: CommunityLimits{
			CommentPost:                MinuteDay{PerMinute: int(config.CommentPostLimitPerMinute), PerDay: int(config.CommentPostLimitPerDay)},
			CommentReport:              MinuteDay{PerMinute: int(config.CommentReportLimitPerMinute), PerDay: int(config.CommentReportLimitPerDay)},
			DuplicateCommentWindow:     time.Duration(config.CommentDuplicateWindowMinutes) * time.Minute,
			EpisodeRating:              MinuteDay{PerMinute: int(config.EpisodeRatingLimitPerMinute), PerDay: int(config.EpisodeRatingLimitPerDay)},
			ContactMessagePerAccount:   HourDay{PerHour: int(config.ContactMessageLimitPerAccountPerHour), PerDay: int(config.ContactMessageLimitPerAccountPerDay)},
			ContactMessagePerClient:    HourDay{PerHour: int(config.ContactMessageLimitPerClientPerHour), PerDay: int(config.ContactMessageLimitPerClientPerDay)},
			ViewerPreferencesUpdate:    MinuteDay{PerMinute: int(config.ViewerPreferencesLimitPerMinute), PerDay: int(config.ViewerPreferencesLimitPerDay)},
			NotificationSettingsUpdate: MinuteDay{PerMinute: int(config.NotificationSettingsLimitPerMinute), PerDay: int(config.NotificationSettingsLimitPerDay)},
		},
		StorePurchaseConfirmation:     MinuteDay{PerMinute: int(config.StorePurchaseConfirmLimitPerMinute), PerDay: int(config.StorePurchaseConfirmLimitPerDay)},
		WaitFreeTicketUse:             MinuteDay{PerMinute: int(config.WaitFreeTicketUseLimitPerMinute), PerDay: int(config.WaitFreeTicketUseLimitPerDay)},
		LegalPageAgreement:            MinuteDay{PerMinute: int(config.LegalPageAgreementLimitPerMinute), PerDay: int(config.LegalPageAgreementLimitPerDay)},
		IdentityLink:                  MinuteDay{PerMinute: int(config.IdentityLinkLimitPerMinute), PerDay: int(config.IdentityLinkLimitPerDay)},
		IconChange:                    MinuteDay{PerMinute: int(config.IconChangeLimitPerMinute), PerDay: int(config.IconChangeLimitPerDay)},
		Passkey:                       MinuteDay{PerMinute: int(config.PasskeyLimitPerMinute), PerDay: int(config.PasskeyLimitPerDay)},
		SeriesRemainderCheckout:       MinuteDay{PerMinute: int(config.SeriesRemainderCheckoutLimitPerMinute), PerDay: int(config.SeriesRemainderCheckoutLimitPerDay)},
		SubscriptionCheckout:          MinuteDay{PerMinute: int(config.SubscriptionCheckoutLimitPerMinute), PerDay: int(config.SubscriptionCheckoutLimitPerDay)},
		CoinPayment:                   MinuteDay{PerMinute: int(config.CoinPaymentLimitPerMinute), PerDay: int(config.CoinPaymentLimitPerDay)},
		PurchaseCheckout:              MinuteDay{PerMinute: int(config.PurchaseCheckoutLimitPerMinute), PerDay: int(config.PurchaseCheckoutLimitPerDay)},
		PromotionCodeAttempt:          MinuteDay{PerMinute: int(config.PromotionCodeAttemptLimitPerMinute), PerDay: int(config.PromotionCodeAttemptLimitPerDay)},
		APIKeyRequest:                 MinuteDay{PerMinute: int(config.ApiKeyRequestLimitPerMinute), PerDay: int(config.ApiKeyRequestLimitPerDay)},
		ContentViewPerClient:          MinuteDay{PerMinute: int(config.ContentViewLimitPerClientPerMinute), PerDay: int(config.ContentViewLimitPerClientPerDay)},
		PushDevice:                    MinuteDay{PerMinute: int(config.PushDeviceLimitPerMinute), PerDay: int(config.PushDeviceLimitPerDay)},
		Follow:                        MinuteDay{PerMinute: int(config.FollowLimitPerMinute), PerDay: int(config.FollowLimitPerDay)},
		ProfileUpdate:                 MinuteDay{PerMinute: int(config.ProfileUpdateLimitPerMinute), PerDay: int(config.ProfileUpdateLimitPerDay)},
		MarkAsRead:                    MinuteDay{PerMinute: int(config.MarkAsReadLimitPerMinute), PerDay: int(config.MarkAsReadLimitPerDay)},
		ReadingProgress:               MinuteDay{PerMinute: int(config.ReadingProgressLimitPerMinute), PerDay: int(config.ReadingProgressLimitPerDay)},
		CommentWithdrawal:             MinuteDay{PerMinute: int(config.CommentWithdrawalLimitPerMinute), PerDay: int(config.CommentWithdrawalLimitPerDay)},
		PaymentWebhookPerClient:       MinuteDay{PerMinute: int(config.PaymentWebhookLimitPerClientPerMinute), PerDay: int(config.PaymentWebhookLimitPerClientPerDay)},
		InboundEmailRepliesPerMessage: HourDay{PerHour: int(config.InboundEmailReplyLimitPerMessagePerHour), PerDay: int(config.InboundEmailReplyLimitPerMessagePerDay)},
		InboundEmailRepliesPerTenant:  HourDay{PerHour: int(config.InboundEmailReplyLimitPerTenantPerHour), PerDay: int(config.InboundEmailReplyLimitPerTenantPerDay)},
		LoginAttemptsPerAccount:       MinuteDay{PerMinute: int(config.LoginAccountLimitPerMinute), PerDay: int(config.LoginAccountLimitPerDay)},
		LoginAttemptsPerSource:        HourDay{PerHour: int(config.LoginSourceLimitPerHour), PerDay: int(config.LoginSourceLimitPerDay)},
		DataExport:                    HourDay{PerHour: int(config.DataExportLimitPerHour), PerDay: int(config.DataExportLimitPerDay)},
		AnonymousReads: ReadLimits{
			PublicAPI: int(config.AnonymousReadPublicApiLimitPer10Seconds),
			Search:    int(config.AnonymousReadSearchLimitPer10Seconds),
			Images:    int(config.AnonymousReadImagesLimitPer10Seconds),
		},
		DisposableEmailDomainsURL: config.DisposableEmailDomainsUrl,
		TenantCoinsAllowed:        config.TenantCoinsAllowed,
	}
}

// ConfigParams is the row that stores p. The insert takes the same fields, so
// its params convert from these.
func (p Policy) ConfigParams() dbmodels.UpdatePlatformPolicyConfigParams {
	policy := p
	community := policy.Community
	return dbmodels.UpdatePlatformPolicyConfigParams{
		MfaRequiredForTenantAdmin:               policy.MFARequiredForTenantAdmin,
		MfaRequiredForPlatformOperator:          policy.MFARequiredForPlatformOperator,
		PasswordVerifyLimitPerMinute:            int32(policy.PasswordVerification.PerMinute),
		PasswordVerifyLimitPerDay:               int32(policy.PasswordVerification.PerDay),
		MailRequestLimitPerAddressPerHour:       int32(policy.MailRequestsPerAddress.PerHour),
		MailRequestLimitPerAddressPerDay:        int32(policy.MailRequestsPerAddress.PerDay),
		MailRequestLimitPerSourcePerHour:        int32(policy.MailRequestsPerSource.PerHour),
		MailRequestLimitPerSourcePerDay:         int32(policy.MailRequestsPerSource.PerDay),
		CommentPostLimitPerMinute:               int32(community.CommentPost.PerMinute),
		CommentPostLimitPerDay:                  int32(community.CommentPost.PerDay),
		CommentReportLimitPerMinute:             int32(community.CommentReport.PerMinute),
		CommentReportLimitPerDay:                int32(community.CommentReport.PerDay),
		CommentDuplicateWindowMinutes:           int32(community.DuplicateCommentWindow / time.Minute),
		EpisodeRatingLimitPerMinute:             int32(community.EpisodeRating.PerMinute),
		EpisodeRatingLimitPerDay:                int32(community.EpisodeRating.PerDay),
		ContactMessageLimitPerAccountPerHour:    int32(community.ContactMessagePerAccount.PerHour),
		ContactMessageLimitPerAccountPerDay:     int32(community.ContactMessagePerAccount.PerDay),
		ContactMessageLimitPerClientPerHour:     int32(community.ContactMessagePerClient.PerHour),
		ContactMessageLimitPerClientPerDay:      int32(community.ContactMessagePerClient.PerDay),
		ViewerPreferencesLimitPerMinute:         int32(community.ViewerPreferencesUpdate.PerMinute),
		ViewerPreferencesLimitPerDay:            int32(community.ViewerPreferencesUpdate.PerDay),
		NotificationSettingsLimitPerMinute:      int32(community.NotificationSettingsUpdate.PerMinute),
		NotificationSettingsLimitPerDay:         int32(community.NotificationSettingsUpdate.PerDay),
		StorePurchaseConfirmLimitPerMinute:      int32(policy.StorePurchaseConfirmation.PerMinute),
		StorePurchaseConfirmLimitPerDay:         int32(policy.StorePurchaseConfirmation.PerDay),
		WaitFreeTicketUseLimitPerMinute:         int32(policy.WaitFreeTicketUse.PerMinute),
		WaitFreeTicketUseLimitPerDay:            int32(policy.WaitFreeTicketUse.PerDay),
		LegalPageAgreementLimitPerMinute:        int32(policy.LegalPageAgreement.PerMinute),
		LegalPageAgreementLimitPerDay:           int32(policy.LegalPageAgreement.PerDay),
		IdentityLinkLimitPerMinute:              int32(policy.IdentityLink.PerMinute),
		IdentityLinkLimitPerDay:                 int32(policy.IdentityLink.PerDay),
		IconChangeLimitPerMinute:                int32(policy.IconChange.PerMinute),
		IconChangeLimitPerDay:                   int32(policy.IconChange.PerDay),
		PasskeyLimitPerMinute:                   int32(policy.Passkey.PerMinute),
		PasskeyLimitPerDay:                      int32(policy.Passkey.PerDay),
		SeriesRemainderCheckoutLimitPerMinute:   int32(policy.SeriesRemainderCheckout.PerMinute),
		SeriesRemainderCheckoutLimitPerDay:      int32(policy.SeriesRemainderCheckout.PerDay),
		SubscriptionCheckoutLimitPerMinute:      int32(policy.SubscriptionCheckout.PerMinute),
		SubscriptionCheckoutLimitPerDay:         int32(policy.SubscriptionCheckout.PerDay),
		CoinPaymentLimitPerMinute:               int32(policy.CoinPayment.PerMinute),
		CoinPaymentLimitPerDay:                  int32(policy.CoinPayment.PerDay),
		PurchaseCheckoutLimitPerMinute:          int32(policy.PurchaseCheckout.PerMinute),
		PurchaseCheckoutLimitPerDay:             int32(policy.PurchaseCheckout.PerDay),
		PromotionCodeAttemptLimitPerMinute:      int32(policy.PromotionCodeAttempt.PerMinute),
		PromotionCodeAttemptLimitPerDay:         int32(policy.PromotionCodeAttempt.PerDay),
		ApiKeyRequestLimitPerMinute:             int32(policy.APIKeyRequest.PerMinute),
		ApiKeyRequestLimitPerDay:                int32(policy.APIKeyRequest.PerDay),
		ContentViewLimitPerClientPerMinute:      int32(policy.ContentViewPerClient.PerMinute),
		ContentViewLimitPerClientPerDay:         int32(policy.ContentViewPerClient.PerDay),
		PushDeviceLimitPerMinute:                int32(policy.PushDevice.PerMinute),
		PushDeviceLimitPerDay:                   int32(policy.PushDevice.PerDay),
		FollowLimitPerMinute:                    int32(policy.Follow.PerMinute),
		FollowLimitPerDay:                       int32(policy.Follow.PerDay),
		ProfileUpdateLimitPerMinute:             int32(policy.ProfileUpdate.PerMinute),
		ProfileUpdateLimitPerDay:                int32(policy.ProfileUpdate.PerDay),
		MarkAsReadLimitPerMinute:                int32(policy.MarkAsRead.PerMinute),
		MarkAsReadLimitPerDay:                   int32(policy.MarkAsRead.PerDay),
		ReadingProgressLimitPerMinute:           int32(policy.ReadingProgress.PerMinute),
		ReadingProgressLimitPerDay:              int32(policy.ReadingProgress.PerDay),
		CommentWithdrawalLimitPerMinute:         int32(policy.CommentWithdrawal.PerMinute),
		CommentWithdrawalLimitPerDay:            int32(policy.CommentWithdrawal.PerDay),
		PaymentWebhookLimitPerClientPerMinute:   int32(policy.PaymentWebhookPerClient.PerMinute),
		PaymentWebhookLimitPerClientPerDay:      int32(policy.PaymentWebhookPerClient.PerDay),
		InboundEmailReplyLimitPerMessagePerHour: int32(policy.InboundEmailRepliesPerMessage.PerHour),
		InboundEmailReplyLimitPerMessagePerDay:  int32(policy.InboundEmailRepliesPerMessage.PerDay),
		InboundEmailReplyLimitPerTenantPerHour:  int32(policy.InboundEmailRepliesPerTenant.PerHour),
		InboundEmailReplyLimitPerTenantPerDay:   int32(policy.InboundEmailRepliesPerTenant.PerDay),
		AnonymousReadPublicApiLimitPer10Seconds: int32(policy.AnonymousReads.PublicAPI),
		AnonymousReadSearchLimitPer10Seconds:    int32(policy.AnonymousReads.Search),
		AnonymousReadImagesLimitPer10Seconds:    int32(policy.AnonymousReads.Images),
		LoginAccountLimitPerMinute:              int32(policy.LoginAttemptsPerAccount.PerMinute),
		LoginAccountLimitPerDay:                 int32(policy.LoginAttemptsPerAccount.PerDay),
		LoginSourceLimitPerHour:                 int32(policy.LoginAttemptsPerSource.PerHour),
		LoginSourceLimitPerDay:                  int32(policy.LoginAttemptsPerSource.PerDay),
		DataExportLimitPerHour:                  int32(policy.DataExport.PerHour),
		DataExportLimitPerDay:                   int32(policy.DataExport.PerDay),
		DisposableEmailDomainsUrl:               policy.DisposableEmailDomainsURL,
		TenantCoinsAllowed:                      policy.TenantCoinsAllowed,
	}
}

// Querier is the minimal DB interface required to read the policy row.
type Querier interface {
	GetPlatformPolicyConfig(ctx context.Context) (dbmodels.PlatformPolicyConfig, error)
}

// Get reads the saved row, reporting false when nothing is saved.
func Get(ctx context.Context, q Querier) (dbmodels.PlatformPolicyConfig, bool, error) {
	config, err := q.GetPlatformPolicyConfig(ctx)
	if errors.Is(err, sql.ErrNoRows) {
		return dbmodels.PlatformPolicyConfig{}, false, nil
	}
	if err != nil {
		return dbmodels.PlatformPolicyConfig{}, false, fmt.Errorf("read platform policy: %w", err)
	}
	return config, true, nil
}

// Read returns the effective policy and the revision of the row it came from.
// A platform that has saved nothing gets Defaults at revision zero.
func Read(ctx context.Context, q Querier) (Policy, int64, error) {
	config, found, err := Get(ctx, q)
	if err != nil {
		return Policy{}, 0, err
	}
	if !found {
		return Defaults(), 0, nil
	}
	return FromConfig(config), config.Revision, nil
}

// Source answers the effective policy for a request.
type Source interface {
	Policy(ctx context.Context) (Policy, error)
}

// Fixed is a Source that always answers the same policy. It is what a caller
// that reads no settings row gets, and what tests state their policy with.
type Fixed Policy

// Policy implements Source.
func (f Fixed) Policy(context.Context) (Policy, error) {
	return Policy(f), nil
}

// CacheTTL is how long a Resolver serves a read before reading the row again,
// and so how long a saved change takes to reach every instance.
const CacheTTL = 10 * time.Second

// Resolver reads the policy row and keeps what it read for a TTL, so the RPCs
// that charge a limit on every call do not each cost a query.
type Resolver struct {
	queries Querier
	ttl     time.Duration
	now     func() time.Time
	logger  *slog.Logger

	mu        sync.Mutex
	cached    Policy
	hasCached bool
	// nextReadAt is when the row is read again. A failed reread pushes it a
	// TTL out too, so an outage costs one query per TTL rather than one per
	// request.
	nextReadAt time.Time
}

// NewResolver returns a Resolver over queries that rereads the row once ttl has
// passed. A ttl of zero reads it on every call.
func NewResolver(queries Querier, ttl time.Duration, logger *slog.Logger) *Resolver {
	if logger == nil {
		logger = slog.Default()
	}
	return &Resolver{queries: queries, ttl: ttl, now: time.Now, logger: logger}
}

// Policy implements Source. A failed reread answers the last policy read,
// because falling back to Defaults would loosen what the operator tightened.
func (r *Resolver) Policy(ctx context.Context) (Policy, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	now := r.now()
	if r.hasCached && now.Before(r.nextReadAt) {
		return r.cached, nil
	}
	policy, _, err := Read(ctx, r.queries)
	if err != nil {
		if r.hasCached {
			r.nextReadAt = now.Add(r.ttl)
			r.logger.WarnContext(ctx, "serving the last platform policy read", "error", err)
			return r.cached, nil
		}
		return Policy{}, err
	}
	r.cached, r.hasCached, r.nextReadAt = policy, true, now.Add(r.ttl)
	return policy, nil
}
