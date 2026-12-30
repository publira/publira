package platformpolicy

import (
	"bufio"
	"context"
	"database/sql"
	"errors"
	"os"
	"strconv"
	"strings"
	"testing"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/fielderr"
)

func TestDefaultsAreAValidPolicy(t *testing.T) {
	if err := Defaults().Validate(); err != nil {
		t.Fatalf("Defaults().Validate() = %v, want nil", err)
	}
}

// The built-in defaults are what a deployment got from the environment before
// the policy moved into the database, so an installation that has saved
// nothing keeps behaving as it did. The store confirmation limit came later,
// and its default is the value the migration that added it saved.
func TestDefaultsKeepThePreviousDeploymentDefaults(t *testing.T) {
	want := Policy{
		MFARequiredForTenantAdmin: false,
		PasswordVerification:      MinuteDay{PerMinute: 5, PerDay: 50},
		MailRequestsPerAddress:    HourDay{PerHour: 5, PerDay: 20},
		MailRequestsPerSource:     HourDay{PerHour: 30, PerDay: 150},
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
		StorePurchaseConfirmation:     MinuteDay{PerMinute: 10, PerDay: 100},
		WaitFreeTicketUse:             MinuteDay{PerMinute: 10, PerDay: 100},
		LegalPageAgreement:            MinuteDay{PerMinute: 10, PerDay: 50},
		IdentityLink:                  MinuteDay{PerMinute: 5, PerDay: 20},
		IconChange:                    MinuteDay{PerMinute: 5, PerDay: 20},
		Passkey:                       MinuteDay{PerMinute: 10, PerDay: 50},
		SeriesRemainderCheckout:       MinuteDay{PerMinute: 10, PerDay: 50},
		SubscriptionCheckout:          MinuteDay{PerMinute: 10, PerDay: 50},
		CoinPayment:                   MinuteDay{PerMinute: 20, PerDay: 500},
		PurchaseCheckout:              MinuteDay{PerMinute: 10, PerDay: 100},
		PromotionCodeAttempt:          MinuteDay{PerMinute: 5, PerDay: 30},
		APIKeyRequest:                 MinuteDay{PerMinute: 600, PerDay: 100000},
		ContentViewPerClient:          MinuteDay{PerMinute: 60, PerDay: 3000},
		PushDevice:                    MinuteDay{PerMinute: 10, PerDay: 50},
		Follow:                        MinuteDay{PerMinute: 30, PerDay: 300},
		ProfileUpdate:                 MinuteDay{PerMinute: 10, PerDay: 50},
		MarkAsRead:                    MinuteDay{PerMinute: 60, PerDay: 1000},
		ReadingProgress:               MinuteDay{PerMinute: 60, PerDay: 3000},
		CommentWithdrawal:             MinuteDay{PerMinute: 10, PerDay: 100},
		PaymentWebhookPerClient:       MinuteDay{PerMinute: 120, PerDay: 10000},
		InboundEmailRepliesPerMessage: HourDay{PerHour: 10, PerDay: 30},
		InboundEmailRepliesPerTenant:  HourDay{PerHour: 300, PerDay: 3000},
		LoginAttemptsPerAccount:       MinuteDay{PerMinute: 5, PerDay: 50},
		LoginAttemptsPerSource:        HourDay{PerHour: 60, PerDay: 300},
		DataExport:                    HourDay{PerHour: 1, PerDay: 1},
		// What publira server allowed before the read limits became a setting.
		AnonymousReads: ReadLimits{PublicAPI: 640, Search: 80, Images: 2400},
	}
	if got := Defaults(); got != want {
		t.Fatalf("Defaults() = %+v, want %+v", got, want)
	}
}

func TestValidateRefusesALimitNobodyCanLiveWithin(t *testing.T) {
	for name, tc := range map[string]struct {
		field  string
		adjust func(*Policy)
	}{
		"zero per minute": {
			field:  "community_limit_defaults.comment_post.per_minute",
			adjust: func(p *Policy) { p.Community.CommentPost.PerMinute = 0 },
		},
		"negative per hour": {
			field:  "mail_requests_per_address.per_hour",
			adjust: func(p *Policy) { p.MailRequestsPerAddress.PerHour = -1 },
		},
		"day below minute": {
			field:  "password_verification.per_day",
			adjust: func(p *Policy) { p.PasswordVerification = MinuteDay{PerMinute: 10, PerDay: 9} },
		},
		"day below hour": {
			field:  "community_limit_defaults.contact_message_per_client.per_day",
			adjust: func(p *Policy) { p.Community.ContactMessagePerClient = HourDay{PerHour: 5, PerDay: 4} },
		},
		"mail requests per source day below hour": {
			field:  "mail_requests_per_source.per_day",
			adjust: func(p *Policy) { p.MailRequestsPerSource = HourDay{PerHour: 5, PerDay: 4} },
		},
		"zero comment reports": {
			field:  "community_limit_defaults.comment_report.per_minute",
			adjust: func(p *Policy) { p.Community.CommentReport.PerMinute = 0 },
		},
		"episode ratings day below minute": {
			field:  "community_limit_defaults.episode_rating.per_day",
			adjust: func(p *Policy) { p.Community.EpisodeRating = MinuteDay{PerMinute: 5, PerDay: 4} },
		},
		"zero contact messages per account": {
			field:  "community_limit_defaults.contact_message_per_account.per_hour",
			adjust: func(p *Policy) { p.Community.ContactMessagePerAccount.PerHour = 0 },
		},
		"zero viewer preferences day": {
			field:  "community_limit_defaults.viewer_preferences.per_day",
			adjust: func(p *Policy) { p.Community.ViewerPreferencesUpdate.PerDay = 0 },
		},
		"notification settings day below minute": {
			field:  "community_limit_defaults.notification_settings.per_day",
			adjust: func(p *Policy) { p.Community.NotificationSettingsUpdate = MinuteDay{PerMinute: 5, PerDay: 4} },
		},
		"zero store confirmations": {
			field:  "store_purchase_confirmation.per_minute",
			adjust: func(p *Policy) { p.StorePurchaseConfirmation.PerMinute = 0 },
		},
		"wait-free day below minute": {
			field:  "wait_free_ticket_use.per_day",
			adjust: func(p *Policy) { p.WaitFreeTicketUse = MinuteDay{PerMinute: 5, PerDay: 4} },
		},
		"zero legal page agreements": {
			field:  "legal_page_agreement.per_minute",
			adjust: func(p *Policy) { p.LegalPageAgreement.PerMinute = 0 },
		},
		"identity links day < minute": {
			field:  "identity_link.per_day",
			adjust: func(p *Policy) { p.IdentityLink = MinuteDay{PerMinute: 5, PerDay: 4} },
		},
		"zero icon changes": {
			field:  "icon_change.per_minute",
			adjust: func(p *Policy) { p.IconChange.PerMinute = 0 },
		},
		"passkeys day below minute": {
			field:  "passkey.per_day",
			adjust: func(p *Policy) { p.Passkey = MinuteDay{PerMinute: 5, PerDay: 4} },
		},
		"remainder checkouts at zero": {
			field:  "series_remainder_checkout.per_minute",
			adjust: func(p *Policy) { p.SeriesRemainderCheckout = MinuteDay{PerMinute: 0, PerDay: 10} },
		},
		"subscription checkouts day below minute": {
			field:  "subscription_checkout.per_day",
			adjust: func(p *Policy) { p.SubscriptionCheckout = MinuteDay{PerMinute: 5, PerDay: 4} },
		},
		"zero coin payments": {
			field:  "coin_payment.per_minute",
			adjust: func(p *Policy) { p.CoinPayment.PerMinute = 0 },
		},
		"purchase checkouts day below minute": {
			field:  "purchase_checkout.per_day",
			adjust: func(p *Policy) { p.PurchaseCheckout = MinuteDay{PerMinute: 5, PerDay: 4} },
		},
		"zero promotion code attempts": {
			field:  "promotion_code_attempt.per_minute",
			adjust: func(p *Policy) { p.PromotionCodeAttempt.PerMinute = 0 },
		},
		"zero API key requests": {
			field:  "api_key_request.per_minute",
			adjust: func(p *Policy) { p.APIKeyRequest.PerMinute = 0 },
		},
		"content views day below minute": {
			field:  "content_view_per_client.per_day",
			adjust: func(p *Policy) { p.ContentViewPerClient = MinuteDay{PerMinute: 5, PerDay: 4} },
		},
		"zero push device minute": {
			field:  "push_device.per_minute",
			adjust: func(p *Policy) { p.PushDevice.PerMinute = 0 },
		},
		"zero follow minute": {
			field:  "follow.per_minute",
			adjust: func(p *Policy) { p.Follow.PerMinute = 0 },
		},
		"profile updates day below minute": {
			field:  "profile_update.per_day",
			adjust: func(p *Policy) { p.ProfileUpdate = MinuteDay{PerMinute: 5, PerDay: 4} },
		},
		"zero mark as read minute": {
			field:  "mark_as_read.per_minute",
			adjust: func(p *Policy) { p.MarkAsRead.PerMinute = 0 },
		},
		"reading progress day below minute": {
			field:  "reading_progress.per_day",
			adjust: func(p *Policy) { p.ReadingProgress = MinuteDay{PerMinute: 5, PerDay: 4} },
		},
		"zero comment withdrawal minute": {
			field:  "comment_withdrawal.per_minute",
			adjust: func(p *Policy) { p.CommentWithdrawal.PerMinute = 0 },
		},
		"payment webhooks day below minute": {
			field:  "payment_webhook_per_client.per_day",
			adjust: func(p *Policy) { p.PaymentWebhookPerClient = MinuteDay{PerMinute: 5, PerDay: 4} },
		},
		"zero inbound replies per message": {
			field:  "inbound_email_replies_per_message.per_hour",
			adjust: func(p *Policy) { p.InboundEmailRepliesPerMessage.PerHour = 0 },
		},
		"inbound replies per tenant day below hour": {
			field:  "inbound_email_replies_per_tenant.per_day",
			adjust: func(p *Policy) { p.InboundEmailRepliesPerTenant = HourDay{PerHour: 5, PerDay: 4} },
		},
		"zero login account minute": {
			field:  "login_attempts_per_account.per_minute",
			adjust: func(p *Policy) { p.LoginAttemptsPerAccount.PerMinute = 0 },
		},
		"login source day below hour": {
			field:  "login_attempts_per_source.per_day",
			adjust: func(p *Policy) { p.LoginAttemptsPerSource = HourDay{PerHour: 5, PerDay: 4} },
		},
		"data export hour below one": {
			field:  "data_export.per_hour",
			adjust: func(p *Policy) { p.DataExport = HourDay{PerHour: 0, PerDay: 1} },
		},
		"data export day below hour": {
			field:  "data_export.per_day",
			adjust: func(p *Policy) { p.DataExport = HourDay{PerHour: 2, PerDay: 1} },
		},
		"public API reads below the edge": {
			field:  "anonymous_read_limits.public_api",
			adjust: func(p *Policy) { p.AnonymousReads.PublicAPI = EdgeReadLimits().PublicAPI - 1 },
		},
		"search reads below the edge": {
			field:  "anonymous_read_limits.search",
			adjust: func(p *Policy) { p.AnonymousReads.Search = EdgeReadLimits().Search - 1 },
		},
		"image reads below the edge": {
			field:  "anonymous_read_limits.images",
			adjust: func(p *Policy) { p.AnonymousReads.Images = EdgeReadLimits().Images - 1 },
		},
		"no duplicate window": {
			field:  FieldDuplicateCommentWindow,
			adjust: func(p *Policy) { p.Community.DuplicateCommentWindow = 0 },
		},
		"duplicate window over a week": {
			field:  FieldDuplicateCommentWindow,
			adjust: func(p *Policy) { p.Community.DuplicateCommentWindow = MaxDuplicateCommentWindow + time.Minute },
		},
		"duplicate window off the minute": {
			field:  FieldDuplicateCommentWindow,
			adjust: func(p *Policy) { p.Community.DuplicateCommentWindow = 90 * time.Second },
		},
		"list URL with no scheme": {
			field:  FieldDisposableEmailDomainsURL,
			adjust: func(p *Policy) { p.DisposableEmailDomainsURL = "lists.example.com/disposable.conf" },
		},
		"list URL on another scheme": {
			field:  FieldDisposableEmailDomainsURL,
			adjust: func(p *Policy) { p.DisposableEmailDomainsURL = "ftp://lists.example.com/disposable.conf" },
		},
		"list URL with no host": {
			field:  FieldDisposableEmailDomainsURL,
			adjust: func(p *Policy) { p.DisposableEmailDomainsURL = "https:///disposable.conf" },
		},
		"list URL padded in front": {
			field:  FieldDisposableEmailDomainsURL,
			adjust: func(p *Policy) { p.DisposableEmailDomainsURL = " https://lists.example.com/disposable.conf" },
		},
		"list URL padded at the end": {
			field:  FieldDisposableEmailDomainsURL,
			adjust: func(p *Policy) { p.DisposableEmailDomainsURL = "https://lists.example.com/disposable.conf " },
		},
		"list URL past the length": {
			field: FieldDisposableEmailDomainsURL,
			adjust: func(p *Policy) {
				p.DisposableEmailDomainsURL = "https://lists.example.com/" + strings.Repeat("a", MaxDisposableEmailDomainsURLLength)
			},
		},
	} {
		t.Run(name, func(t *testing.T) {
			policy := Defaults()
			tc.adjust(&policy)
			err := policy.Validate()
			if got := fielderr.Field(err); got != tc.field {
				t.Fatalf("Validate() = %v naming %q, want an error naming %q", err, got, tc.field)
			}
		})
	}
}

// TestEdgeReadRatesAreTheRoutingContracts reads the allowances the routing
// contract gives the edge, and fails when they and EdgeReadRates part: the
// floor a read limit is held to is what the edge admits.
func TestEdgeReadRatesAreTheRoutingContracts(t *testing.T) {
	file, err := os.Open("../../../infra/proxy/README.md")
	if err != nil {
		t.Fatalf("open the routing contract: %v", err)
	}
	defer file.Close() //nolint:errcheck

	rows := map[string]string{
		"`/rpc/publira.v1.…`, except the search below":      "public API",
		"`/rpc/publira.v1.CatalogService/SearchPublished…`": "search",
		"`/images…`": "images",
	}
	found := map[string]EdgeRate{}
	scanner := bufio.NewScanner(file)
	for scanner.Scan() {
		cells := strings.Split(strings.Trim(scanner.Text(), "| "), " | ")
		if len(cells) != 4 {
			continue
		}
		name, ok := rows[cells[0]]
		if !ok {
			continue
		}
		burst, burstErr := strconv.Atoi(cells[2])
		perSecond, rateErr := strconv.Atoi(cells[3])
		if burstErr != nil || rateErr != nil {
			t.Fatalf("row %q does not name a burst and a rate", scanner.Text())
		}
		found[name] = EdgeRate{Burst: burst, PerSecond: perSecond}
	}
	if err := scanner.Err(); err != nil {
		t.Fatalf("read the routing contract: %v", err)
	}

	for name, want := range map[string]EdgeRate{
		"public API": EdgeReadRates.PublicAPI,
		"search":     EdgeReadRates.Search,
		"images":     EdgeReadRates.Images,
	} {
		got, ok := found[name]
		if !ok {
			t.Errorf("the routing contract has no row for the %s", name)
			continue
		}
		if got != want {
			t.Errorf("the routing contract gives the %s %+v, EdgeReadRates %+v", name, got, want)
		}
	}
}

func TestValidateAcceptsTheBounds(t *testing.T) {
	policy := Defaults()
	policy.PasswordVerification = MinuteDay{PerMinute: 1, PerDay: 1}
	policy.Community.DuplicateCommentWindow = MaxDuplicateCommentWindow
	policy.AnonymousReads = EdgeReadLimits()
	if err := policy.Validate(); err != nil {
		t.Fatalf("Validate() = %v, want nil", err)
	}
}

func TestValidateAcceptsAListURL(t *testing.T) {
	for _, url := range []string{
		"",
		"http://lists.internal:8080/disposable.conf",
		"https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf",
	} {
		policy := Defaults()
		policy.DisposableEmailDomainsURL = url
		if err := policy.Validate(); err != nil {
			t.Errorf("Validate() with %q = %v, want nil", url, err)
		}
	}
}

func TestConfigParamsRoundTripThroughTheRow(t *testing.T) {
	policy := Defaults()
	policy.MFARequiredForTenantAdmin = true
	policy.MFARequiredForPlatformOperator = true
	policy.Community.DuplicateCommentWindow = 45 * time.Minute
	policy.Community.ContactMessagePerClient = HourDay{PerHour: 7, PerDay: 70}
	policy.DisposableEmailDomainsURL = "https://lists.example.com/disposable.conf"
	policy.AnonymousReads = ReadLimits{PublicAPI: 1000, Search: 90, Images: 5000}

	row := rowFromParams(policy.ConfigParams())
	if got := FromConfig(row); got != policy {
		t.Fatalf("FromConfig(ConfigParams()) = %+v, want %+v", got, policy)
	}
}

// fakeQuerier answers the policy row from its fields and counts the reads.
type fakeQuerier struct {
	config dbmodels.PlatformPolicyConfig
	err    error
	reads  int
}

func (q *fakeQuerier) GetPlatformPolicyConfig(context.Context) (dbmodels.PlatformPolicyConfig, error) {
	q.reads++
	return q.config, q.err
}

// rowFromParams is the row an insert with params stores.
func rowFromParams(params dbmodels.UpdatePlatformPolicyConfigParams) dbmodels.PlatformPolicyConfig {
	return dbmodels.PlatformPolicyConfig{
		MfaRequiredForTenantAdmin:               params.MfaRequiredForTenantAdmin,
		MfaRequiredForPlatformOperator:          params.MfaRequiredForPlatformOperator,
		PasswordVerifyLimitPerMinute:            params.PasswordVerifyLimitPerMinute,
		PasswordVerifyLimitPerDay:               params.PasswordVerifyLimitPerDay,
		MailRequestLimitPerAddressPerHour:       params.MailRequestLimitPerAddressPerHour,
		MailRequestLimitPerAddressPerDay:        params.MailRequestLimitPerAddressPerDay,
		MailRequestLimitPerSourcePerHour:        params.MailRequestLimitPerSourcePerHour,
		MailRequestLimitPerSourcePerDay:         params.MailRequestLimitPerSourcePerDay,
		CommentPostLimitPerMinute:               params.CommentPostLimitPerMinute,
		CommentPostLimitPerDay:                  params.CommentPostLimitPerDay,
		CommentReportLimitPerMinute:             params.CommentReportLimitPerMinute,
		CommentReportLimitPerDay:                params.CommentReportLimitPerDay,
		CommentDuplicateWindowMinutes:           params.CommentDuplicateWindowMinutes,
		EpisodeRatingLimitPerMinute:             params.EpisodeRatingLimitPerMinute,
		EpisodeRatingLimitPerDay:                params.EpisodeRatingLimitPerDay,
		ContactMessageLimitPerAccountPerHour:    params.ContactMessageLimitPerAccountPerHour,
		ContactMessageLimitPerAccountPerDay:     params.ContactMessageLimitPerAccountPerDay,
		ContactMessageLimitPerClientPerHour:     params.ContactMessageLimitPerClientPerHour,
		ContactMessageLimitPerClientPerDay:      params.ContactMessageLimitPerClientPerDay,
		ViewerPreferencesLimitPerMinute:         params.ViewerPreferencesLimitPerMinute,
		ViewerPreferencesLimitPerDay:            params.ViewerPreferencesLimitPerDay,
		NotificationSettingsLimitPerMinute:      params.NotificationSettingsLimitPerMinute,
		NotificationSettingsLimitPerDay:         params.NotificationSettingsLimitPerDay,
		StorePurchaseConfirmLimitPerMinute:      params.StorePurchaseConfirmLimitPerMinute,
		StorePurchaseConfirmLimitPerDay:         params.StorePurchaseConfirmLimitPerDay,
		WaitFreeTicketUseLimitPerMinute:         params.WaitFreeTicketUseLimitPerMinute,
		WaitFreeTicketUseLimitPerDay:            params.WaitFreeTicketUseLimitPerDay,
		LegalPageAgreementLimitPerMinute:        params.LegalPageAgreementLimitPerMinute,
		LegalPageAgreementLimitPerDay:           params.LegalPageAgreementLimitPerDay,
		IdentityLinkLimitPerMinute:              params.IdentityLinkLimitPerMinute,
		IdentityLinkLimitPerDay:                 params.IdentityLinkLimitPerDay,
		IconChangeLimitPerMinute:                params.IconChangeLimitPerMinute,
		IconChangeLimitPerDay:                   params.IconChangeLimitPerDay,
		PasskeyLimitPerMinute:                   params.PasskeyLimitPerMinute,
		PasskeyLimitPerDay:                      params.PasskeyLimitPerDay,
		SeriesRemainderCheckoutLimitPerMinute:   params.SeriesRemainderCheckoutLimitPerMinute,
		SeriesRemainderCheckoutLimitPerDay:      params.SeriesRemainderCheckoutLimitPerDay,
		SubscriptionCheckoutLimitPerMinute:      params.SubscriptionCheckoutLimitPerMinute,
		SubscriptionCheckoutLimitPerDay:         params.SubscriptionCheckoutLimitPerDay,
		CoinPaymentLimitPerMinute:               params.CoinPaymentLimitPerMinute,
		CoinPaymentLimitPerDay:                  params.CoinPaymentLimitPerDay,
		PurchaseCheckoutLimitPerMinute:          params.PurchaseCheckoutLimitPerMinute,
		PurchaseCheckoutLimitPerDay:             params.PurchaseCheckoutLimitPerDay,
		PromotionCodeAttemptLimitPerMinute:      params.PromotionCodeAttemptLimitPerMinute,
		PromotionCodeAttemptLimitPerDay:         params.PromotionCodeAttemptLimitPerDay,
		ApiKeyRequestLimitPerMinute:             params.ApiKeyRequestLimitPerMinute,
		ApiKeyRequestLimitPerDay:                params.ApiKeyRequestLimitPerDay,
		ContentViewLimitPerClientPerMinute:      params.ContentViewLimitPerClientPerMinute,
		ContentViewLimitPerClientPerDay:         params.ContentViewLimitPerClientPerDay,
		PushDeviceLimitPerMinute:                params.PushDeviceLimitPerMinute,
		PushDeviceLimitPerDay:                   params.PushDeviceLimitPerDay,
		FollowLimitPerMinute:                    params.FollowLimitPerMinute,
		FollowLimitPerDay:                       params.FollowLimitPerDay,
		ProfileUpdateLimitPerMinute:             params.ProfileUpdateLimitPerMinute,
		ProfileUpdateLimitPerDay:                params.ProfileUpdateLimitPerDay,
		MarkAsReadLimitPerMinute:                params.MarkAsReadLimitPerMinute,
		MarkAsReadLimitPerDay:                   params.MarkAsReadLimitPerDay,
		ReadingProgressLimitPerMinute:           params.ReadingProgressLimitPerMinute,
		ReadingProgressLimitPerDay:              params.ReadingProgressLimitPerDay,
		CommentWithdrawalLimitPerMinute:         params.CommentWithdrawalLimitPerMinute,
		CommentWithdrawalLimitPerDay:            params.CommentWithdrawalLimitPerDay,
		PaymentWebhookLimitPerClientPerMinute:   params.PaymentWebhookLimitPerClientPerMinute,
		PaymentWebhookLimitPerClientPerDay:      params.PaymentWebhookLimitPerClientPerDay,
		InboundEmailReplyLimitPerMessagePerHour: params.InboundEmailReplyLimitPerMessagePerHour,
		InboundEmailReplyLimitPerMessagePerDay:  params.InboundEmailReplyLimitPerMessagePerDay,
		InboundEmailReplyLimitPerTenantPerHour:  params.InboundEmailReplyLimitPerTenantPerHour,
		InboundEmailReplyLimitPerTenantPerDay:   params.InboundEmailReplyLimitPerTenantPerDay,
		AnonymousReadPublicApiLimitPer10Seconds: params.AnonymousReadPublicApiLimitPer10Seconds,
		AnonymousReadSearchLimitPer10Seconds:    params.AnonymousReadSearchLimitPer10Seconds,
		AnonymousReadImagesLimitPer10Seconds:    params.AnonymousReadImagesLimitPer10Seconds,
		LoginAccountLimitPerMinute:              params.LoginAccountLimitPerMinute,
		LoginAccountLimitPerDay:                 params.LoginAccountLimitPerDay,
		LoginSourceLimitPerHour:                 params.LoginSourceLimitPerHour,
		LoginSourceLimitPerDay:                  params.LoginSourceLimitPerDay,
		DataExportLimitPerHour:                  params.DataExportLimitPerHour,
		DataExportLimitPerDay:                   params.DataExportLimitPerDay,
		DisposableEmailDomainsUrl:               params.DisposableEmailDomainsUrl,
		TenantCoinsAllowed:                      params.TenantCoinsAllowed,
	}
}

func savedRow(policy Policy, revision int64) dbmodels.PlatformPolicyConfig {
	config := rowFromParams(policy.ConfigParams())
	config.Revision = revision
	return config
}

func TestReadAnswersTheDefaultsWhenNothingIsSaved(t *testing.T) {
	policy, revision, err := Read(t.Context(), &fakeQuerier{err: sql.ErrNoRows})
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if policy != Defaults() || revision != 0 {
		t.Fatalf("Read = %+v at revision %d, want the defaults at revision 0", policy, revision)
	}
}

func TestReadAnswersTheSavedPolicy(t *testing.T) {
	saved := Defaults()
	saved.MFARequiredForTenantAdmin = true
	saved.Community.CommentPost = MinuteDay{PerMinute: 2, PerDay: 20}

	policy, revision, err := Read(t.Context(), &fakeQuerier{config: savedRow(saved, 4)})
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if policy != saved || revision != 4 {
		t.Fatalf("Read = %+v at revision %d, want the saved policy at revision 4", policy, revision)
	}
}

func TestReadReportsAFailedRead(t *testing.T) {
	if _, _, err := Read(t.Context(), &fakeQuerier{err: errors.New("connection refused")}); err == nil {
		t.Fatal("Read = nil error, want the failure")
	}
}

func newTestResolver(q Querier, ttl time.Duration) (*Resolver, *time.Time) {
	now := time.Date(2026, 9, 19, 12, 0, 0, 0, time.UTC)
	resolver := NewResolver(q, ttl, nil)
	resolver.now = func() time.Time { return now }
	return resolver, &now
}

func TestResolverServesAReadForItsTTL(t *testing.T) {
	saved := Defaults()
	saved.MFARequiredForTenantAdmin = true
	q := &fakeQuerier{config: savedRow(saved, 1)}
	resolver, now := newTestResolver(q, CacheTTL)

	for range 3 {
		policy, err := resolver.Policy(t.Context())
		if err != nil {
			t.Fatalf("Policy: %v", err)
		}
		if !policy.MFARequiredForTenantAdmin {
			t.Fatal("Policy did not answer the saved row")
		}
	}
	if q.reads != 1 {
		t.Fatalf("reads = %d, want one inside the TTL", q.reads)
	}

	// A save reaches this instance once the TTL has passed.
	saved.MFARequiredForTenantAdmin = false
	q.config = savedRow(saved, 2)
	*now = now.Add(CacheTTL)
	policy, err := resolver.Policy(t.Context())
	if err != nil {
		t.Fatalf("Policy after the TTL: %v", err)
	}
	if policy.MFARequiredForTenantAdmin || q.reads != 2 {
		t.Fatalf("after the TTL policy = %+v with %d reads, want the new row read once more", policy, q.reads)
	}
}

// Falling back to the defaults while the database is unreachable would loosen
// whatever the operator tightened.
func TestResolverKeepsTheLastReadWhenARereadFails(t *testing.T) {
	saved := Defaults()
	saved.Community.CommentPost = MinuteDay{PerMinute: 1, PerDay: 1}
	q := &fakeQuerier{config: savedRow(saved, 1)}
	resolver, now := newTestResolver(q, CacheTTL)

	if _, err := resolver.Policy(t.Context()); err != nil {
		t.Fatalf("Policy: %v", err)
	}
	q.err = errors.New("connection refused")
	*now = now.Add(CacheTTL)

	policy, err := resolver.Policy(t.Context())
	if err != nil {
		t.Fatalf("Policy after a failed reread: %v", err)
	}
	if policy != saved {
		t.Fatalf("Policy after a failed reread = %+v, want the last policy read", policy)
	}
}

// While the database is down, the resolver retries once per TTL rather than on
// every request.
func TestResolverBacksOffAfterAFailedReread(t *testing.T) {
	q := &fakeQuerier{config: savedRow(Defaults(), 1)}
	resolver, now := newTestResolver(q, CacheTTL)

	if _, err := resolver.Policy(t.Context()); err != nil {
		t.Fatalf("Policy: %v", err)
	}
	q.err = errors.New("connection refused")
	*now = now.Add(CacheTTL)
	for range 3 {
		if _, err := resolver.Policy(t.Context()); err != nil {
			t.Fatalf("Policy during the outage: %v", err)
		}
	}
	if q.reads != 2 {
		t.Fatalf("reads = %d, want one failed reread for the whole TTL", q.reads)
	}

	*now = now.Add(CacheTTL)
	if _, err := resolver.Policy(t.Context()); err != nil {
		t.Fatalf("Policy after another TTL: %v", err)
	}
	if q.reads != 3 {
		t.Fatalf("reads = %d, want another reread once the TTL passed", q.reads)
	}
}

func TestResolverReportsAFailureWithNothingRead(t *testing.T) {
	resolver, _ := newTestResolver(&fakeQuerier{err: errors.New("connection refused")}, CacheTTL)
	if _, err := resolver.Policy(t.Context()); err == nil {
		t.Fatal("Policy = nil error, want the failure")
	}
}

// A refusal names the field at fault as the request carries it, so the
// Connect handler and publiractl policy set name the same one.
func TestSaveParamsValidateNamesTheRequestField(t *testing.T) {
	for want, adjust := range map[string]func(*SaveParams){
		"policy.password_verification.per_minute": func(p *SaveParams) { p.Policy.PasswordVerification.PerMinute = 0 },
		"policy.community_limit_defaults.contact_message_per_client.per_day": func(p *SaveParams) {
			p.Policy.Community.ContactMessagePerClient.PerDay = p.Policy.Community.ContactMessagePerClient.PerHour - 1
		},
		"policy." + FieldDuplicateCommentWindow:    func(p *SaveParams) { p.Policy.Community.DuplicateCommentWindow = 0 },
		"policy." + FieldDisposableEmailDomainsURL: func(p *SaveParams) { p.Policy.DisposableEmailDomainsURL = "ftp://lists.example.com" },
		FieldExpectedRevision:                      func(p *SaveParams) { p.ExpectedRevision = new(int64(-1)) },
	} {
		t.Run(want, func(t *testing.T) {
			params := SaveParams{Policy: Defaults()}
			adjust(&params)
			if got := fielderr.Field(params.Validate()); got != want {
				t.Fatalf("Validate() names %q, want %q", got, want)
			}
		})
	}
}
