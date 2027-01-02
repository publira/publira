package publicapi

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"log/slog"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/clientip"
	"github.com/publira/publira/server/internal/platformpolicy"
	"github.com/publira/publira/server/internal/ratelimit"
	"github.com/publira/publira/server/internal/rpcerrors"
)

// readerAction names one reader-writable RPC. It is part of the key the
// counters are kept under, so renaming one resets its budgets.
type readerAction string

const (
	actionPostComment   readerAction = "comment.post"
	actionReportComment readerAction = "comment.report"
	// Every press of the rating control charges, because every press that adds
	// a point files an event of its own.
	actionRateEpisode readerAction = "episode.rate"
	// How the reader wants the viewer laid out. The control that writes it sits
	// in the viewer rather than on a settings screen, so a press is as cheap as
	// a rating's and the budget is the same size.
	actionUpdateViewerPreferences readerAction = "viewer.preferences.update"
	// The reader's notification settings. Each request upserts the reader's
	// settings row however much of it the request names, so the budget counts
	// requests rather than the settings they carry.
	actionUpdateNotificationSettings readerAction = "notification.settings.update"
	// A message written to the tenant's staff through the contact form. It is
	// the one reader-writable RPC a guest may reach, so it is charged twice: the
	// account holds one allowance when there is an account, and the client holds
	// another whether or not anyone is signed in. Without the second, a sender
	// who never signs in would have no allowance at all.
	actionSubmitContactMessage           readerAction = "contact.submit"
	actionSubmitContactMessageFromClient readerAction = "contact.submit.client"
	// A store transaction handed to ConfirmStorePurchase. Charged before the
	// transaction is verified, because a transaction the server has not seen is
	// verified with the store on the tenant's credentials and API quota.
	actionConfirmStorePurchase readerAction = "store_purchase.confirm"
	// A request to spend a wait-for-free ticket. One that succeeds is bounded
	// by the series' recharge interval; the budget is for the ones refused,
	// each of which reads the episode, the rule, and the reader's grants.
	actionUseWaitFreeTicket readerAction = "wait_free.use"
	// An agreement to the tenant's terms of service or privacy policy. One sent
	// twice writes nothing, but each request reads the tenant's legal pages and
	// the versions it names, and a reader can name every version the pages
	// have ever published.
	actionAgreeToLegalPages readerAction = "legal_pages.agree"
	// A provider account linked to the reader's account, or unlinked from it.
	// A reader keeps one per provider, but a refused link spends no nonce, so
	// the same sign-in can be sent again, and each one verifies the token and
	// reads the reader's links. An unlink shares it, so alternating the two is
	// no way around it.
	actionLinkIdentity readerAction = "identity.link"
	// An upload or a removal of the reader's icon. An upload is decoded,
	// scaled, and stored as an object that stays in the bucket until the
	// orphan sweep reclaims it, so the budget bounds what one account can leave
	// there; a removal shares it, so alternating the two is no way around it.
	actionChangeIcon readerAction = "icon.change"
	// A passkey registration or confirmation begun, or a passkey renamed or
	// removed. A begin stores a ceremony until it expires, and the account's
	// cap on open ceremonies drops the oldest rather than refusing, so without
	// this an account could make the storefront write one as fast as it asks.
	// A registration is charged as it begins and not again as it finishes,
	// since its finish needs a ceremony that a begin stored.
	actionPasskey readerAction = "passkey"
	// A checkout of the rest of a series started. Each start may write a
	// series bundle and asks the payment provider for a checkout, which a
	// reader could otherwise make the storefront repeat as fast as they ask.
	actionStartSeriesRemainderCheckout readerAction = "series_remainder_checkout.start"
	// A subscription started, through a checkout on the site or through the
	// app's store, counted together: one reader starts one subscription at a
	// time whichever way they pay. A checkout writes the reader's latest
	// checkout, may expire the one before it, and asks the payment provider
	// for a checkout; a store start writes an intent. Reading the reader's
	// subscription again from its provider or store, when GetMySubscription
	// finds one recorded past its period, spends the same allowance, since it
	// is a request on the tenant's credentials too, and so does asking the
	// provider for a billing portal.
	actionStartSubscriptionCheckout readerAction = "subscription_checkout.start"
	// An episode paid for with coins. Each payment writes a purchase and the
	// coins it spent.
	actionPayWithCoins readerAction = "coin_payment.pay"
	// A purchase of an episode, a volume, or a coin pack started, or a tip to
	// the Authors of an episode. A checkout writes nothing, so no row bounds
	// it, but each one asks the payment provider for a checkout on the
	// tenant's credentials. A store purchase or tip writes its intent again on
	// every start, even when it is already open. They all share the allowance,
	// so moving from one to another, or from the web to the app, buys a reader
	// no more requests.
	actionStartPurchaseCheckout readerAction = "purchase_checkout.start"
	// A promotion code looked up: quoted by PreviewPromotionCode, or carried
	// by a checkout or a store purchase started with it, which spends this on
	// top of actionStartPurchaseCheckout. A code is a secret the tenant handed
	// out, so this is charged before the code is read, and its budget is what
	// bounds how fast one account can guess at a tenant's codes. The quote and
	// the purchases share it, so guessing through either buys no more tries.
	actionPreviewPromotionCode readerAction = "promotion_code.preview"
	// An archive of what the install keeps about the reader asked for. It
	// writes one row, but has the worker read every table that holds the
	// reader's rows and store the result in the bucket, so it is counted in
	// hours and days rather than minutes.
	actionRequestDataExport readerAction = "data_export.request"
	// A page view recorded by RecordContentView. A view needs no account, and
	// a signed-out one files a new viewer whenever it carries no identifier,
	// so the client holds the allowance whoever is signed in, and it is what
	// bounds the views and the viewers one client can add to a tenant's
	// rankings. It is the platform's limit alone: a tenant has no setting of
	// its own for it.
	actionRecordContentViewFromClient readerAction = "content_view.record.client"
	// A push device registered or removed. A registration is a destination the
	// worker sends every notification for the reader to, and one past the
	// account's cap replaces the oldest, so the cap bounds how many there are
	// and this bounds how fast an account can replace them. A removal shares
	// it, so alternating the two is no way around it.
	actionPushDevice readerAction = "push_device"
	// A follow or an unfollow of an episode, an Author, or a series. Each one
	// writes or deletes a row, and the two share the allowance, so alternating
	// them is no way around it.
	actionFollow readerAction = "follow"
	// A change of the reader's name or birth date, each of which rewrites the
	// account row.
	actionUpdateProfile readerAction = "profile.update"
	// An announcement or a notification marked as read, one at a time or all
	// at once. They share the allowance, so moving between them buys a reader
	// no more writes.
	actionMarkAsRead readerAction = "mark_as_read"
	// An episode recorded as finished, or the page the reader rests on saved.
	// The storefront saves a page once the reader has rested on it, and the
	// app sends what it recorded offline in one go, so the budget is wider
	// than a rating's. Removing what was recorded shares it, so alternating
	// the two is no way around it.
	actionRecordReadingProgress readerAction = "reading_progress"
	// A comment of the reader's withdrawn.
	actionWithdrawComment readerAction = "comment.withdraw"
	// A notification handed to ProcessPaymentWebhook for a payment provider
	// that signs none. The server reads each one back from the provider's API
	// on the tenant's credentials, so the client that sends it holds the
	// allowance, and nobody is signed in to hold another. It is the platform's
	// limit alone: a tenant has no setting of its own for it.
	actionPaymentWebhookFromClient readerAction = "payment_webhook.client"
	// A reply mailed back to a contact message and stored under it by
	// ProcessInboundEmailWebhook. Nobody is signed in, and the provider's own
	// servers post every sender's mail, so neither an account nor a client can
	// hold the allowance: the message the reply is stored under holds one, and
	// the tenant holds another across all of its messages, so that holding the
	// reply addresses of many messages buys a sender no more. Both are the
	// platform's limits alone.
	actionInboundEmailReplyPerMessage readerAction = "inbound_email_reply.message"
	actionInboundEmailReplyPerTenant  readerAction = "inbound_email_reply.tenant"
)

// readerGuards is the flood control the reader-writable RPCs charge against.
type readerGuards struct {
	limiter *ratelimit.Limiter
	// policy answers the limits in force. An action readerRules names no rules
	// for is not rate limited at all, so adding an RPC to the flood control is
	// an entry there and a charge in the handler.
	policy platformpolicy.Source
}

// newReaderGuards charges the counters the deployment shares against the
// platform policy.
func newReaderGuards(policy platformpolicy.Source, logger *slog.Logger) readerGuards {
	return readerGuards{limiter: ratelimit.NewFromEnv(logger), policy: policy}
}

// readerRules pairs a burst window with a daily budget for each action. The
// minute keeps a script from emptying the day's budget in one breath, and the
// day is what a script pacing itself under the minute still runs into. The
// contact form counts in hours, because a minute is shorter than it takes to
// write one, and so does the data export, which a reader asks for once in a
// long while.
func readerRules(policy platformpolicy.Policy) map[readerAction][]ratelimit.Rule {
	community := policy.Community
	return map[readerAction][]ratelimit.Rule{
		actionPostComment:                    minuteDayRules(community.CommentPost),
		actionReportComment:                  minuteDayRules(community.CommentReport),
		actionRateEpisode:                    minuteDayRules(community.EpisodeRating),
		actionUpdateViewerPreferences:        minuteDayRules(community.ViewerPreferencesUpdate),
		actionUpdateNotificationSettings:     minuteDayRules(community.NotificationSettingsUpdate),
		actionSubmitContactMessage:           hourDayRules(community.ContactMessagePerAccount),
		actionSubmitContactMessageFromClient: hourDayRules(community.ContactMessagePerClient),
		actionConfirmStorePurchase:           minuteDayRules(policy.StorePurchaseConfirmation),
		actionUseWaitFreeTicket:              minuteDayRules(policy.WaitFreeTicketUse),
		actionAgreeToLegalPages:              minuteDayRules(policy.LegalPageAgreement),
		actionLinkIdentity:                   minuteDayRules(policy.IdentityLink),
		actionChangeIcon:                     minuteDayRules(policy.IconChange),
		actionPasskey:                        minuteDayRules(policy.Passkey),
		actionStartSeriesRemainderCheckout:   minuteDayRules(policy.SeriesRemainderCheckout),
		actionStartSubscriptionCheckout:      minuteDayRules(policy.SubscriptionCheckout),
		actionPayWithCoins:                   minuteDayRules(policy.CoinPayment),
		actionStartPurchaseCheckout:          minuteDayRules(policy.PurchaseCheckout),
		actionPreviewPromotionCode:           minuteDayRules(policy.PromotionCodeAttempt),
		actionRequestDataExport:              hourDayRules(policy.DataExport),
		actionRecordContentViewFromClient:    minuteDayRules(policy.ContentViewPerClient),
		actionPushDevice:                     minuteDayRules(policy.PushDevice),
		actionFollow:                         minuteDayRules(policy.Follow),
		actionUpdateProfile:                  minuteDayRules(policy.ProfileUpdate),
		actionMarkAsRead:                     minuteDayRules(policy.MarkAsRead),
		actionRecordReadingProgress:          minuteDayRules(policy.ReadingProgress),
		actionWithdrawComment:                minuteDayRules(policy.CommentWithdrawal),
		actionPaymentWebhookFromClient:       minuteDayRules(policy.PaymentWebhookPerClient),
		actionInboundEmailReplyPerMessage:    hourDayRules(policy.InboundEmailRepliesPerMessage),
		actionInboundEmailReplyPerTenant:     hourDayRules(policy.InboundEmailRepliesPerTenant),
	}
}

func minuteDayRules(limit platformpolicy.MinuteDay) []ratelimit.Rule {
	return []ratelimit.Rule{
		{Limit: limit.PerMinute, Window: time.Minute},
		{Limit: limit.PerDay, Window: 24 * time.Hour},
	}
}

func hourDayRules(limit platformpolicy.HourDay) []ratelimit.Rule {
	return []ratelimit.Rule{
		{Limit: limit.PerHour, Window: time.Hour},
		{Limit: limit.PerDay, Window: 24 * time.Hour},
	}
}

// withDefaults fills in what a caller left unset. Handing the reader-writable
// RPCs a limiter that is not there would take the guard off them silently, so
// the zero value is the built-in policy over in-process counters rather than no
// policy at all.
func (g readerGuards) withDefaults() readerGuards {
	if g.limiter == nil {
		g.limiter = ratelimit.New(ratelimit.NewMemoryStore())
	}
	if g.policy == nil {
		g.policy = platformpolicy.Fixed(platformpolicy.Defaults())
	}
	return g
}

func (s *apiServer) readerPolicy(ctx context.Context) (platformpolicy.Policy, error) {
	policy, err := s.guards.policy.Policy(ctx)
	if err != nil {
		return platformpolicy.Policy{}, s.internalError(ctx, "failed to resolve the platform policy", err)
	}
	return policy, nil
}

// readerPolicyForTenant resolves the community half against the tenant's
// stored override. The platform value is still the ceiling: an older override
// can never become looser when an operator lowers that ceiling later.
func (s *apiServer) readerPolicyForTenant(ctx context.Context, tenantID uuid.UUID) (platformpolicy.Policy, error) {
	policy, err := s.readerPolicy(ctx)
	if err != nil {
		return platformpolicy.Policy{}, err
	}
	override, err := s.queriesFor(ctx).GetTenantCommunityLimitOverrides(ctx, tenantID)
	if errors.Is(err, sql.ErrNoRows) {
		return policy, nil
	}
	if err != nil {
		return platformpolicy.Policy{}, s.internalDBError(ctx, "failed to read tenant community limits", err, "tenant_id", tenantID.String())
	}
	min := func(a, b int) int {
		if b < a {
			return b
		}
		return a
	}
	if override.CommentPostLimitPerMinute.Valid {
		policy.Community.CommentPost.PerMinute = min(policy.Community.CommentPost.PerMinute, int(override.CommentPostLimitPerMinute.Int32))
		policy.Community.CommentPost.PerDay = min(policy.Community.CommentPost.PerDay, int(override.CommentPostLimitPerDay.Int32))
	}
	if override.CommentReportLimitPerMinute.Valid {
		policy.Community.CommentReport.PerMinute = min(policy.Community.CommentReport.PerMinute, int(override.CommentReportLimitPerMinute.Int32))
		policy.Community.CommentReport.PerDay = min(policy.Community.CommentReport.PerDay, int(override.CommentReportLimitPerDay.Int32))
	}
	if override.CommentDuplicateWindowMinutes.Valid {
		d := time.Duration(override.CommentDuplicateWindowMinutes.Int32) * time.Minute
		if d > policy.Community.DuplicateCommentWindow {
			policy.Community.DuplicateCommentWindow = d
		}
	}
	if override.EpisodeRatingLimitPerMinute.Valid {
		policy.Community.EpisodeRating.PerMinute = min(policy.Community.EpisodeRating.PerMinute, int(override.EpisodeRatingLimitPerMinute.Int32))
		policy.Community.EpisodeRating.PerDay = min(policy.Community.EpisodeRating.PerDay, int(override.EpisodeRatingLimitPerDay.Int32))
	}
	if override.ContactMessageLimitPerAccountPerHour.Valid {
		policy.Community.ContactMessagePerAccount.PerHour = min(policy.Community.ContactMessagePerAccount.PerHour, int(override.ContactMessageLimitPerAccountPerHour.Int32))
		policy.Community.ContactMessagePerAccount.PerDay = min(policy.Community.ContactMessagePerAccount.PerDay, int(override.ContactMessageLimitPerAccountPerDay.Int32))
	}
	if override.ContactMessageLimitPerClientPerHour.Valid {
		policy.Community.ContactMessagePerClient.PerHour = min(policy.Community.ContactMessagePerClient.PerHour, int(override.ContactMessageLimitPerClientPerHour.Int32))
		policy.Community.ContactMessagePerClient.PerDay = min(policy.Community.ContactMessagePerClient.PerDay, int(override.ContactMessageLimitPerClientPerDay.Int32))
	}
	if override.ViewerPreferencesLimitPerMinute.Valid {
		policy.Community.ViewerPreferencesUpdate.PerMinute = min(policy.Community.ViewerPreferencesUpdate.PerMinute, int(override.ViewerPreferencesLimitPerMinute.Int32))
		policy.Community.ViewerPreferencesUpdate.PerDay = min(policy.Community.ViewerPreferencesUpdate.PerDay, int(override.ViewerPreferencesLimitPerDay.Int32))
	}
	if override.NotificationSettingsLimitPerMinute.Valid {
		policy.Community.NotificationSettingsUpdate.PerMinute = min(policy.Community.NotificationSettingsUpdate.PerMinute, int(override.NotificationSettingsLimitPerMinute.Int32))
		policy.Community.NotificationSettingsUpdate.PerDay = min(policy.Community.NotificationSettingsUpdate.PerDay, int(override.NotificationSettingsLimitPerDay.Int32))
	}
	return policy, nil
}

// readerActionSubject names whose budget is being spent. The tenant is part of
// it as well as the reader: a user row belongs to one tenant, but a limit that
// left the tenant out would be one storefront's flood spending another's
// budget the day user identity is ever shared between them.
func readerActionSubject(action readerAction, tenantID, userID uuid.UUID) string {
	return string(action) + ":" + tenantID.String() + ":" + userID.String()
}

// clientActionSubject names the allowance one caller holds, whoever they are
// signed in as. It is what stands in front of an RPC a guest may reach, where
// there is no account to hold a budget.
//
// The tenant is deliberately absent. What this bounds is one client spreading
// the same traffic over every storefront on the platform, which a key per
// tenant would let them do once per tenant.
func clientActionSubject(action readerAction, client string) string {
	return string(action) + ":client:" + client
}

// chargeReaderAction spends one of the reader's allowances for action, and
// answers resource_exhausted once they are out of them.
func (s *apiServer) chargeReaderAction(ctx context.Context, action readerAction, tenantID, userID uuid.UUID) error {
	return s.chargeTenantAction(ctx, action, tenantID, readerActionSubject(action, tenantID, userID), "tenant_id", tenantID.String())
}

// chargePlatformReaderAction is chargeReaderAction for an action whose limit
// only the platform sets. It reads no tenant override, so an RPC a reader calls
// on every page they rest on pays no query of its own for the charge.
func (s *apiServer) chargePlatformReaderAction(ctx context.Context, action readerAction, tenantID, userID uuid.UUID) error {
	policy, err := s.readerPolicy(ctx)
	if err != nil {
		return err
	}
	return s.chargeAction(ctx, policy, action, readerActionSubject(action, tenantID, userID), "tenant_id", tenantID.String())
}

// chargeClientAction spends one of the calling client's allowances for action.
//
// It is charged alongside the reader's rather than instead of it: a sender who
// is signed in spends both, so neither a borrowed account nor a fresh one taken
// out for the purpose widens what one client can send.
func (s *apiServer) chargeClientAction(ctx context.Context, action readerAction, tenantID uuid.UUID) error {
	client := clientip.RateKeyFromContext(ctx)
	return s.chargeTenantAction(ctx, action, tenantID, clientActionSubject(action, client))
}

// chargePlatformClientAction is chargeClientAction for an action whose limit
// only the platform sets. It reads no tenant override, so the charge costs the
// request no query of its own.
func (s *apiServer) chargePlatformClientAction(ctx context.Context, action readerAction) error {
	policy, err := s.readerPolicy(ctx)
	if err != nil {
		return err
	}
	return s.chargeAction(ctx, policy, action, clientActionSubject(action, clientip.RateKeyFromContext(ctx)))
}

// tenantClientActionSubject names the allowance one caller holds at one
// tenant, for an action whose legitimate traffic arrives from a few addresses
// for every tenant on the platform, as a payment provider's notifications do.
// A key without the tenant would let one tenant's volume spend every other
// tenant's allowance at those addresses, and what such an action bounds is
// already the tenant's own: its quota with the provider.
func tenantClientActionSubject(action readerAction, tenantID uuid.UUID, client string) string {
	return string(action) + ":" + tenantID.String() + ":client:" + client
}

// chargeTenantClientAction spends one of the calling client's allowances for
// action at the tenant, against the platform's limit alone.
func (s *apiServer) chargeTenantClientAction(ctx context.Context, action readerAction, tenantID uuid.UUID) error {
	policy, err := s.readerPolicy(ctx)
	if err != nil {
		return err
	}
	return s.chargeAction(ctx, policy, action, tenantClientActionSubject(action, tenantID, clientip.RateKeyFromContext(ctx)), "tenant_id", tenantID.String())
}

func (s *apiServer) chargeTenantAction(ctx context.Context, action readerAction, tenantID uuid.UUID, subject string, logAttrs ...any) error {
	policy, err := s.readerPolicyForTenant(ctx, tenantID)
	if err != nil {
		return err
	}
	return s.chargeAction(ctx, policy, action, subject, logAttrs...)
}

func (s *apiServer) chargeAction(ctx context.Context, policy platformpolicy.Policy, action readerAction, subject string, logAttrs ...any) error {
	rules := readerRules(policy)[action]
	if len(rules) == 0 {
		return nil
	}
	decision, err := s.guards.limiter.Allow(ctx, subject, rules...)
	if err != nil {
		return s.internalError(ctx, "failed to apply the reader rate limit", err, append(logAttrs, "action", string(action))...)
	}
	if decision.Allowed {
		return nil
	}
	return rpcerrors.NewRateLimitedError(ctx, decision.RetryAfter)
}

// chargeStepUp spends one of the account's step-up allowances, before the
// password ChangePassword, DeleteMe, RequestEmailChange and the steps
// confirmAccount confirms ask for on top of the session is verified, and
// before every code the multi-factor authentication RPCs
// check, VerifyMfa at sign-in included. The allowance is the login guard's
// rather than one of the reader actions above, because the tenant console
// checks the password of the same account and has to spend the same counters:
// the guard is the one object every API a process serves shares.
func (s *apiServer) chargeStepUp(ctx context.Context, tenantID, userID uuid.UUID) error {
	return s.login.ChargeStepUp(ctx, tenantID.String(), userID.String())
}

// clearStepUp clears the account's step-up count once a password or a code
// verified.
func (s *apiServer) clearStepUp(ctx context.Context, tenantID, userID uuid.UUID) {
	s.login.ClearStepUp(ctx, tenantID.String(), userID.String())
}

// duplicateCommentKey names one reader repeating themselves on one episode.
//
// The body reaches the key as a digest: the limiter holds nothing a reader
// wrote, and the key stays the same size whether the comment is a word or a
// thousand of them.
func duplicateCommentKey(tenantID, userID, episodeID uuid.UUID, body string) string {
	digest := sha256.Sum256([]byte(body))
	return "comment.duplicate:" + tenantID.String() + ":" + userID.String() + ":" + episodeID.String() + ":" + hex.EncodeToString(digest[:])
}

// claimCommentBody takes the reader's place for one body on one episode, and
// refuses a body they have already posted there inside the window.
//
// A refusal is already_exists rather than the rate limit's resource_exhausted:
// the reader has not run out of anything, and what they meant to say is on the
// page already.
func (s *apiServer) claimCommentBody(ctx context.Context, tenantID uuid.UUID, key string) error {
	policy, err := s.readerPolicyForTenant(ctx, tenantID)
	if err != nil {
		return err
	}
	fresh, err := s.guards.limiter.Claim(ctx, key, policy.Community.DuplicateCommentWindow)
	if err != nil {
		return s.internalError(ctx, "failed to claim the comment body", err)
	}
	if !fresh {
		return connect.NewError(connect.CodeAlreadyExists, "the same comment was posted a moment ago")
	}
	return nil
}
