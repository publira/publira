package main

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/publira/publira/server/internal/auditlog"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/platformpolicy"
	"github.com/publira/publira/server/internal/revalidate"
)

var policyGroup = commandGroup{
	name:    "policy",
	summary: "Change the platform's security policy and the community limit defaults",
	commands: []command{
		{name: "set", summary: "Save the flags given over the platform policy, keeping every other value", setup: setupPolicySet},
		{name: "show", summary: "Print the platform policy, or the built-in defaults when none is saved", setup: setupPolicyShow},
	},
}

type policySettings = platformpolicy.Policy

// limitUsage is the usage of one half of a limit on what, in window. A
// community limit is also what a tenant starts from and may loosen up to.
func limitUsage(what, window string, community bool) string {
	usage := "the `number` of " + what + " allowed in " + window
	if community {
		usage += ", the default a tenant starts from and may loosen up to"
	}
	return usage
}

func minuteDayFlags(field, flag, what string, community bool, limit func(*policySettings) *platformpolicy.MinuteDay) []fieldFlag[policySettings] {
	return []fieldFlag[policySettings]{
		{field + ".per_minute", flag + "-per-minute", limitUsage(what, "a minute", community), func(p *policySettings, v int) { limit(p).PerMinute = v }},
		{field + ".per_day", flag + "-per-day", limitUsage(what, "a day", community), func(p *policySettings, v int) { limit(p).PerDay = v }},
	}
}

func hourDayFlags(field, flag, what string, community bool, limit func(*policySettings) *platformpolicy.HourDay) []fieldFlag[policySettings] {
	return []fieldFlag[policySettings]{
		{field + ".per_hour", flag + "-per-hour", limitUsage(what, "an hour", community), func(p *policySettings, v int) { limit(p).PerHour = v }},
		{field + ".per_day", flag + "-per-day", limitUsage(what, "a day", community), func(p *policySettings, v int) { limit(p).PerDay = v }},
	}
}

// readLimitFlags are the anonymous read limits, each of which has one window.
func readLimitFlags() []fieldFlag[policySettings] {
	window := strconv.Itoa(int(platformpolicy.ReadWindow/time.Second)) + " seconds"
	flag := func(name, flagName, what string, set func(*platformpolicy.ReadLimits, int)) fieldFlag[policySettings] {
		return fieldFlag[policySettings]{
			platformpolicy.FieldAnonymousReadLimits + "." + name, "anonymous-read-" + flagName + "-per-10-seconds",
			limitUsage(what, window, false),
			func(p *policySettings, v int) { set(&p.AnonymousReads, v) },
		}
	}
	return []fieldFlag[policySettings]{
		flag("public_api", "public-api", "public API calls but the search from one client", func(l *platformpolicy.ReadLimits, v int) { l.PublicAPI = v }),
		flag("search", "search", "catalog searches from one client", func(l *platformpolicy.ReadLimits, v int) { l.Search = v }),
		flag("images", "images", "images from one client, on a tenant's site and image hosts and, counted apart, on its console host", func(l *platformpolicy.ReadLimits, v int) { l.Images = v }),
	}
}

// policyFlags are the numeric fields of the PlatformPolicy message. The others
// are --mfa-required-for-tenant-admin, --mfa-required-for-platform-operator
// and --tenant-coins-allowed, booleans, and --disposable-email-domains-url, a
// URL.
var policyFlags = slices.Concat(
	minuteDayFlags("password_verification", "password-verification", "password verifications of one account", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.PasswordVerification }),
	minuteDayFlags("store_purchase_confirmation", "store-purchase-confirmation", "in-app purchase confirmations of one reader", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.StorePurchaseConfirmation }),
	minuteDayFlags("wait_free_ticket_use", "wait-free-ticket-use", "wait-for-free ticket uses by one reader", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.WaitFreeTicketUse }),
	minuteDayFlags("legal_page_agreement", "legal-page-agreement", "agreements to the terms and privacy policy by one reader", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.LegalPageAgreement }),
	minuteDayFlags("identity_link", "identity-link", "provider accounts one reader asks to link or unlink", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.IdentityLink }),
	minuteDayFlags("icon_change", "icon-change", "icon uploads and removals by one reader", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.IconChange }),
	minuteDayFlags("passkey", "passkey", "passkey registrations, confirmations, renames and removals by one reader", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.Passkey }),
	minuteDayFlags("series_remainder_checkout", "series-remainder-checkout", "checkouts of the rest of a series one reader starts", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.SeriesRemainderCheckout }),
	minuteDayFlags("subscription_checkout", "subscription-checkout", "subscription checkouts and billing portals one reader starts", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.SubscriptionCheckout }),
	minuteDayFlags("coin_payment", "coin-payment", "episodes one reader pays for with coins", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.CoinPayment }),
	minuteDayFlags("purchase_checkout", "purchase-checkout", "purchases of an episode, a volume, or a coin pack one reader starts, on the web or through the app's store", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.PurchaseCheckout }),
	minuteDayFlags("promotion_code_attempt", "promotion-code-attempt", "promotion codes one reader has looked up, quoted or entered at a purchase", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.PromotionCodeAttempt }),
	minuteDayFlags("api_key_request", "api-key-request", "requests one of a tenant's API keys has made", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.APIKeyRequest }),
	minuteDayFlags("content_view_per_client", "content-view-per-client", "page views recorded from one client", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.ContentViewPerClient }),
	minuteDayFlags("push_device", "push-device", "push device registrations and removals by one reader", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.PushDevice }),
	minuteDayFlags("follow", "follow", "follows and unfollows by one reader", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.Follow }),
	minuteDayFlags("profile_update", "profile-update", "name and birth date changes by one reader", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.ProfileUpdate }),
	minuteDayFlags("mark_as_read", "mark-as-read", "announcements and notifications one reader marks as read", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.MarkAsRead }),
	minuteDayFlags("reading_progress", "reading-progress", "finished episodes and saved pages recorded by one reader", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.ReadingProgress }),
	minuteDayFlags("comment_withdrawal", "comment-withdrawal", "comments one reader withdraws", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.CommentWithdrawal }),
	minuteDayFlags("payment_webhook_per_client", "payment-webhook-per-client", "unsigned payment notifications from one client to one tenant", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.PaymentWebhookPerClient }),
	hourDayFlags("inbound_email_replies_per_message", "inbound-email-replies-per-message", "mailed replies stored under one contact message", false,
		func(p *policySettings) *platformpolicy.HourDay { return &p.InboundEmailRepliesPerMessage }),
	hourDayFlags("inbound_email_replies_per_tenant", "inbound-email-replies-per-tenant", "mailed replies stored under one tenant's contact messages", false,
		func(p *policySettings) *platformpolicy.HourDay { return &p.InboundEmailRepliesPerTenant }),
	minuteDayFlags("login_attempts_per_account", "login-attempts-per-account", "sign-in attempts for one address", false,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.LoginAttemptsPerAccount }),
	hourDayFlags("login_attempts_per_source", "login-attempts-per-source", "failed sign-ins from one source", false,
		func(p *policySettings) *platformpolicy.HourDay { return &p.LoginAttemptsPerSource }),
	hourDayFlags("data_export", "data-export", "archives of their data one reader asks for", false,
		func(p *policySettings) *platformpolicy.HourDay { return &p.DataExport }),
	hourDayFlags("mail_requests_per_address", "mail-requests-per-address", "email requests for one address", false,
		func(p *policySettings) *platformpolicy.HourDay { return &p.MailRequestsPerAddress }),
	hourDayFlags("mail_requests_per_source", "mail-requests-per-source", "email requests from one source", false,
		func(p *policySettings) *platformpolicy.HourDay { return &p.MailRequestsPerSource }),
	minuteDayFlags("community_limit_defaults.comment_post", "comment-post", "comment posts by one reader", true,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.Community.CommentPost }),
	minuteDayFlags("community_limit_defaults.comment_report", "comment-report", "comment reports by one reader", true,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.Community.CommentReport }),
	minuteDayFlags("community_limit_defaults.episode_rating", "episode-rating", "episode ratings by one reader", true,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.Community.EpisodeRating }),
	hourDayFlags("community_limit_defaults.contact_message_per_account", "contact-message-per-account", "contact messages from one account", true,
		func(p *policySettings) *platformpolicy.HourDay { return &p.Community.ContactMessagePerAccount }),
	hourDayFlags("community_limit_defaults.contact_message_per_client", "contact-message-per-client", "contact messages from one client", true,
		func(p *policySettings) *platformpolicy.HourDay { return &p.Community.ContactMessagePerClient }),
	minuteDayFlags("community_limit_defaults.viewer_preferences", "viewer-preferences", "viewer preference updates by one reader", true,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.Community.ViewerPreferencesUpdate }),
	minuteDayFlags("community_limit_defaults.notification_settings", "notification-settings", "notification settings updates by one reader", true,
		func(p *policySettings) *platformpolicy.MinuteDay { return &p.Community.NotificationSettingsUpdate }),
	readLimitFlags(),
	[]fieldFlag[policySettings]{{
		platformpolicy.FieldDuplicateCommentWindow, "duplicate-comment-window-minutes",
		"for how many `minutes` the same comment by one reader on one episode is refused, the default a tenant starts from and may loosen up to",
		func(p *policySettings, v int) { p.Community.DuplicateCommentWindow = time.Duration(v) * time.Minute },
	}},
)

var errNoPolicyFlag = errors.New("no value was given; name at least one with its flag")

func setupPolicySet(f *commandFlags) func(context.Context, *commandEnv) error {
	flags := declareFieldFlags(f, policyFlags)
	f.BoolFunc("mfa-required-for-tenant-admin",
		"refuse a tenant administrator with no authenticator a session on a password alone; =false stops refusing",
		func(v string) error {
			required, err := strconv.ParseBool(v)
			if err != nil {
				return err
			}
			flags.edit(func(p *policySettings) { p.MFARequiredForTenantAdmin = required })
			return nil
		})
	f.BoolFunc("mfa-required-for-platform-operator",
		"hold a platform operator with no authenticator and no passkey at enrollment instead of giving it a session on a password alone; =false stops holding",
		func(v string) error {
			required, err := strconv.ParseBool(v)
			if err != nil {
				return err
			}
			flags.edit(func(p *policySettings) { p.MFARequiredForPlatformOperator = required })
			return nil
		})
	f.BoolFunc("tenant-coins-allowed",
		"let tenants issue coins that readers buy in advance and spend on episodes; =false stops every tenant's coins from being sold or spent, keeping balances",
		func(v string) error {
			allowed, err := strconv.ParseBool(v)
			if err != nil {
				return err
			}
			flags.edit(func(p *policySettings) { p.TenantCoinsAllowed = allowed })
			return nil
		})
	flags.flags[platformpolicy.FieldDisposableEmailDomainsURL] = "--disposable-email-domains-url"
	f.Func("disposable-email-domains-url",
		"the http or https `URL` the list of disposable email domains is read from, one domain per line; an empty value leaves no list",
		func(v string) error {
			flags.edit(func(p *policySettings) { p.DisposableEmailDomainsURL = v })
			return nil
		})
	return func(ctx context.Context, env *commandEnv) error {
		if len(flags.edits) == 0 {
			return errNoPolicyFlag
		}
		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		stored, revision, err := platformpolicy.Read(ctx, dbmodels.New(db))
		if err != nil {
			return err
		}
		params := platformpolicy.SaveParams{Policy: flags.apply(stored), ExpectedRevision: &revision}
		if err := params.Validate(); err != nil {
			return flags.named(platformpolicy.FieldPolicy, err)
		}
		saved, err := platformpolicy.Save(ctx, db, env.logger, auditlog.SystemPlatformActor, params, revalidate.RecordCatalogDrop)
		if err != nil {
			return flags.named(platformpolicy.FieldPolicy, err)
		}
		_, err = fmt.Fprintf(env.stdout, "Saved the platform policy, revision %d. Running servers apply it within %s.\n", saved.Revision, platformpolicy.CacheTTL)
		return err
	}
}

func setupPolicyShow(_ *commandFlags) func(context.Context, *commandEnv) error {
	return func(ctx context.Context, env *commandEnv) error {
		db, err := env.openPlatformDB()
		if err != nil {
			return err
		}
		defer db.Close() //nolint:errcheck
		config, found, err := platformpolicy.Get(ctx, dbmodels.New(db))
		if err != nil {
			return err
		}
		p := platformpolicy.Defaults()
		if found {
			p = platformpolicy.FromConfig(config)
		} else if _, err := fmt.Fprintln(env.stdout, "No platform policy is saved, so these built-in defaults apply"); err != nil {
			return err
		}
		community := p.Community
		var b strings.Builder
		fmt.Fprintf(&b, "MFA required for tenant administrators:\t%s\n", yesNo(p.MFARequiredForTenantAdmin))
		fmt.Fprintf(&b, "MFA required for platform operators:\t%s\n", yesNo(p.MFARequiredForPlatformOperator))
		fmt.Fprintf(&b, "Tenants may issue coins:\t%s\n", yesNo(p.TenantCoinsAllowed))
		fmt.Fprintf(&b, "Password verifications:\t%s\n", perMinute(p.PasswordVerification))
		fmt.Fprintf(&b, "In-app purchase confirmations per reader:\t%s\n", perMinute(p.StorePurchaseConfirmation))
		fmt.Fprintf(&b, "Wait-for-free ticket uses per reader:\t%s\n", perMinute(p.WaitFreeTicketUse))
		fmt.Fprintf(&b, "Terms and privacy policy agreements per reader:\t%s\n", perMinute(p.LegalPageAgreement))
		fmt.Fprintf(&b, "Provider account links and unlinks per reader:\t%s\n", perMinute(p.IdentityLink))
		fmt.Fprintf(&b, "Icon changes per reader:\t%s\n", perMinute(p.IconChange))
		fmt.Fprintf(&b, "Passkey changes per reader:\t%s\n", perMinute(p.Passkey))
		fmt.Fprintf(&b, "Remainder checkouts per reader:\t%s\n", perMinute(p.SeriesRemainderCheckout))
		fmt.Fprintf(&b, "Subscription checkouts and billing portals per reader:\t%s\n", perMinute(p.SubscriptionCheckout))
		fmt.Fprintf(&b, "Coin payments per reader:\t%s\n", perMinute(p.CoinPayment))
		fmt.Fprintf(&b, "Purchase checkouts per reader:\t%s\n", perMinute(p.PurchaseCheckout))
		fmt.Fprintf(&b, "Promotion code attempts per reader:\t%s\n", perMinute(p.PromotionCodeAttempt))
		fmt.Fprintf(&b, "API key requests per key:\t%s\n", perMinute(p.APIKeyRequest))
		fmt.Fprintf(&b, "Page views recorded per client:\t%s\n", perMinute(p.ContentViewPerClient))
		fmt.Fprintf(&b, "Push device changes per reader:\t%s\n", perMinute(p.PushDevice))
		fmt.Fprintf(&b, "Follows and unfollows per reader:\t%s\n", perMinute(p.Follow))
		fmt.Fprintf(&b, "Profile changes per reader:\t%s\n", perMinute(p.ProfileUpdate))
		fmt.Fprintf(&b, "Announcements and notifications marked read per reader:\t%s\n", perMinute(p.MarkAsRead))
		fmt.Fprintf(&b, "Reading progress saves per reader:\t%s\n", perMinute(p.ReadingProgress))
		fmt.Fprintf(&b, "Comment withdrawals per reader:\t%s\n", perMinute(p.CommentWithdrawal))
		fmt.Fprintf(&b, "Unsigned payment notifications per client:\t%s\n", perMinute(p.PaymentWebhookPerClient))
		fmt.Fprintf(&b, "Mailed replies stored per contact message:\t%s\n", perHour(p.InboundEmailRepliesPerMessage))
		fmt.Fprintf(&b, "Mailed replies stored per tenant:\t%s\n", perHour(p.InboundEmailRepliesPerTenant))
		fmt.Fprintf(&b, "Sign-in attempts per address:\t%s\n", perMinute(p.LoginAttemptsPerAccount))
		fmt.Fprintf(&b, "Failed sign-ins per source:\t%s\n", perHour(p.LoginAttemptsPerSource))
		fmt.Fprintf(&b, "Data exports per reader:\t%s\n", perHour(p.DataExport))
		fmt.Fprintf(&b, "Email requests per address:\t%s\n", perHour(p.MailRequestsPerAddress))
		fmt.Fprintf(&b, "Email requests per source:\t%s\n", perHour(p.MailRequestsPerSource))
		fmt.Fprintf(&b, "Anonymous public API calls per client:\t%s\n", perReadWindow(p.AnonymousReads.PublicAPI))
		fmt.Fprintf(&b, "Anonymous searches per client:\t%s\n", perReadWindow(p.AnonymousReads.Search))
		fmt.Fprintf(&b, "Anonymous images per client:\t%s\n", perReadWindow(p.AnonymousReads.Images))
		list := p.DisposableEmailDomainsURL
		if list == "" {
			list = "none"
		}
		fmt.Fprintf(&b, "Disposable email domain list:\t%s\n", list)
		fmt.Fprintf(&b, "Community limit defaults:\t\n")
		fmt.Fprintf(&b, "  Comment posts:\t%s\n", perMinute(community.CommentPost))
		fmt.Fprintf(&b, "  Comment reports:\t%s\n", perMinute(community.CommentReport))
		fmt.Fprintf(&b, "  Duplicate comment window:\t%d minutes\n", int(community.DuplicateCommentWindow/time.Minute))
		fmt.Fprintf(&b, "  Episode ratings:\t%s\n", perMinute(community.EpisodeRating))
		fmt.Fprintf(&b, "  Contact messages per account:\t%s\n", perHour(community.ContactMessagePerAccount))
		fmt.Fprintf(&b, "  Contact messages per client:\t%s\n", perHour(community.ContactMessagePerClient))
		fmt.Fprintf(&b, "  Viewer preference updates:\t%s\n", perMinute(community.ViewerPreferencesUpdate))
		fmt.Fprintf(&b, "  Notification settings updates:\t%s\n", perMinute(community.NotificationSettingsUpdate))
		if found {
			fmt.Fprintf(&b, "Revision:\t%d\n", config.Revision)
			fmt.Fprintf(&b, "Updated:\t%s\n", formatTime(config.UpdatedAt))
		}
		return printTable(env.stdout, b.String())
	}
}

func perMinute(limit platformpolicy.MinuteDay) string {
	return fmt.Sprintf("%d per minute, %d per day", limit.PerMinute, limit.PerDay)
}

func perHour(limit platformpolicy.HourDay) string {
	return fmt.Sprintf("%d per hour, %d per day", limit.PerHour, limit.PerDay)
}

func perReadWindow(limit int) string {
	return fmt.Sprintf("%d per %d seconds", limit, int(platformpolicy.ReadWindow/time.Second))
}

func yesNo(value bool) string {
	if value {
		return "yes"
	}
	return "no"
}
