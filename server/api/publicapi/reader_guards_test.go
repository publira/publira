package publicapi

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/platformpolicy"
	"github.com/publira/publira/server/internal/ratelimit"
)

func TestReaderRulesFollowThePlatformPolicy(t *testing.T) {
	policy := platformpolicy.Defaults()
	policy.Community.CommentPost = platformpolicy.MinuteDay{PerMinute: 3, PerDay: 7}
	policy.Community.CommentReport = platformpolicy.MinuteDay{PerMinute: 2, PerDay: 5}
	policy.Community.EpisodeRating = platformpolicy.MinuteDay{PerMinute: 4, PerDay: 9}
	policy.Community.ViewerPreferencesUpdate = platformpolicy.MinuteDay{PerMinute: 11, PerDay: 12}
	policy.Community.ContactMessagePerAccount = platformpolicy.HourDay{PerHour: 1, PerDay: 2}
	policy.Community.ContactMessagePerClient = platformpolicy.HourDay{PerHour: 13, PerDay: 14}
	policy.StorePurchaseConfirmation = platformpolicy.MinuteDay{PerMinute: 15, PerDay: 16}
	policy.WaitFreeTicketUse = platformpolicy.MinuteDay{PerMinute: 17, PerDay: 18}
	policy.LegalPageAgreement = platformpolicy.MinuteDay{PerMinute: 19, PerDay: 20}
	policy.IdentityLink = platformpolicy.MinuteDay{PerMinute: 21, PerDay: 22}
	policy.IconChange = platformpolicy.MinuteDay{PerMinute: 23, PerDay: 24}
	policy.Passkey = platformpolicy.MinuteDay{PerMinute: 25, PerDay: 26}
	policy.SeriesRemainderCheckout = platformpolicy.MinuteDay{PerMinute: 27, PerDay: 28}
	policy.Community.NotificationSettingsUpdate = platformpolicy.MinuteDay{PerMinute: 29, PerDay: 30}
	policy.SubscriptionCheckout = platformpolicy.MinuteDay{PerMinute: 31, PerDay: 32}
	policy.CoinPayment = platformpolicy.MinuteDay{PerMinute: 33, PerDay: 34}
	policy.PurchaseCheckout = platformpolicy.MinuteDay{PerMinute: 35, PerDay: 36}
	policy.DataExport = platformpolicy.HourDay{PerHour: 37, PerDay: 38}
	policy.PromotionCodeAttempt = platformpolicy.MinuteDay{PerMinute: 39, PerDay: 40}
	policy.ContentViewPerClient = platformpolicy.MinuteDay{PerMinute: 41, PerDay: 42}
	policy.PushDevice = platformpolicy.MinuteDay{PerMinute: 43, PerDay: 44}
	policy.PaymentWebhookPerClient = platformpolicy.MinuteDay{PerMinute: 45, PerDay: 46}
	policy.InboundEmailRepliesPerMessage = platformpolicy.HourDay{PerHour: 47, PerDay: 48}
	policy.InboundEmailRepliesPerTenant = platformpolicy.HourDay{PerHour: 49, PerDay: 50}
	policy.Follow = platformpolicy.MinuteDay{PerMinute: 51, PerDay: 52}
	policy.ProfileUpdate = platformpolicy.MinuteDay{PerMinute: 53, PerDay: 54}
	policy.MarkAsRead = platformpolicy.MinuteDay{PerMinute: 55, PerDay: 56}
	policy.ReadingProgress = platformpolicy.MinuteDay{PerMinute: 57, PerDay: 58}
	policy.CommentWithdrawal = platformpolicy.MinuteDay{PerMinute: 59, PerDay: 60}

	want := map[readerAction][]ratelimit.Rule{
		actionPostComment:                    {{Limit: 3, Window: time.Minute}, {Limit: 7, Window: 24 * time.Hour}},
		actionReportComment:                  {{Limit: 2, Window: time.Minute}, {Limit: 5, Window: 24 * time.Hour}},
		actionRateEpisode:                    {{Limit: 4, Window: time.Minute}, {Limit: 9, Window: 24 * time.Hour}},
		actionUpdateViewerPreferences:        {{Limit: 11, Window: time.Minute}, {Limit: 12, Window: 24 * time.Hour}},
		actionSubmitContactMessage:           {{Limit: 1, Window: time.Hour}, {Limit: 2, Window: 24 * time.Hour}},
		actionSubmitContactMessageFromClient: {{Limit: 13, Window: time.Hour}, {Limit: 14, Window: 24 * time.Hour}},
		actionConfirmStorePurchase:           {{Limit: 15, Window: time.Minute}, {Limit: 16, Window: 24 * time.Hour}},
		actionUseWaitFreeTicket:              {{Limit: 17, Window: time.Minute}, {Limit: 18, Window: 24 * time.Hour}},
		actionAgreeToLegalPages:              {{Limit: 19, Window: time.Minute}, {Limit: 20, Window: 24 * time.Hour}},
		actionLinkIdentity:                   {{Limit: 21, Window: time.Minute}, {Limit: 22, Window: 24 * time.Hour}},
		actionChangeIcon:                     {{Limit: 23, Window: time.Minute}, {Limit: 24, Window: 24 * time.Hour}},
		actionPasskey:                        {{Limit: 25, Window: time.Minute}, {Limit: 26, Window: 24 * time.Hour}},
		actionStartSeriesRemainderCheckout:   {{Limit: 27, Window: time.Minute}, {Limit: 28, Window: 24 * time.Hour}},
		actionUpdateNotificationSettings:     {{Limit: 29, Window: time.Minute}, {Limit: 30, Window: 24 * time.Hour}},
		actionStartSubscriptionCheckout:      {{Limit: 31, Window: time.Minute}, {Limit: 32, Window: 24 * time.Hour}},
		actionPayWithCoins:                   {{Limit: 33, Window: time.Minute}, {Limit: 34, Window: 24 * time.Hour}},
		actionStartPurchaseCheckout:          {{Limit: 35, Window: time.Minute}, {Limit: 36, Window: 24 * time.Hour}},
		actionRequestDataExport:              {{Limit: 37, Window: time.Hour}, {Limit: 38, Window: 24 * time.Hour}},
		actionPreviewPromotionCode:           {{Limit: 39, Window: time.Minute}, {Limit: 40, Window: 24 * time.Hour}},
		actionRecordContentViewFromClient:    {{Limit: 41, Window: time.Minute}, {Limit: 42, Window: 24 * time.Hour}},
		actionPushDevice:                     {{Limit: 43, Window: time.Minute}, {Limit: 44, Window: 24 * time.Hour}},
		actionPaymentWebhookFromClient:       {{Limit: 45, Window: time.Minute}, {Limit: 46, Window: 24 * time.Hour}},
		actionInboundEmailReplyPerMessage:    {{Limit: 47, Window: time.Hour}, {Limit: 48, Window: 24 * time.Hour}},
		actionInboundEmailReplyPerTenant:     {{Limit: 49, Window: time.Hour}, {Limit: 50, Window: 24 * time.Hour}},
		actionFollow:                         {{Limit: 51, Window: time.Minute}, {Limit: 52, Window: 24 * time.Hour}},
		actionUpdateProfile:                  {{Limit: 53, Window: time.Minute}, {Limit: 54, Window: 24 * time.Hour}},
		actionMarkAsRead:                     {{Limit: 55, Window: time.Minute}, {Limit: 56, Window: 24 * time.Hour}},
		actionRecordReadingProgress:          {{Limit: 57, Window: time.Minute}, {Limit: 58, Window: 24 * time.Hour}},
		actionWithdrawComment:                {{Limit: 59, Window: time.Minute}, {Limit: 60, Window: 24 * time.Hour}},
	}
	got := readerRules(policy)
	if len(got) != len(want) {
		t.Fatalf("rules name %d actions, want %d", len(got), len(want))
	}
	for action, rules := range want {
		if fmt.Sprint(got[action]) != fmt.Sprint(rules) {
			t.Fatalf("%s = %v, want %v", action, got[action], rules)
		}
	}
}

func TestReaderGuardsWithDefaultsFillsInAMissingPolicy(t *testing.T) {
	// The zero value has to mean the default guard rather than no guard: a
	// limiter that is not there would take the flood control off the RPCs
	// without anything saying so.
	guards := readerGuards{}.withDefaults()

	if guards.limiter == nil {
		t.Fatal("limiter = nil, want the in-process default")
	}
	policy, err := guards.policy.Policy(t.Context())
	if err != nil {
		t.Fatalf("policy: %v", err)
	}
	if policy != platformpolicy.Defaults() {
		t.Fatalf("policy = %+v, want the built-in defaults", policy)
	}
}

type unreachablePolicy struct{}

func (unreachablePolicy) Policy(context.Context) (platformpolicy.Policy, error) {
	return platformpolicy.Policy{}, errors.New("database unreachable")
}

// A policy that cannot be resolved refuses the write rather than letting it
// through unlimited.
func TestChargeReaderActionRefusesWhenThePolicyCannotBeResolved(t *testing.T) {
	server := &apiServer{
		logger: slog.Default(),
		guards: readerGuards{policy: unreachablePolicy{}}.withDefaults(),
	}

	err := server.chargeReaderAction(t.Context(), actionPostComment, uuid.New(), uuid.New())
	if connect.CodeOf(err) != connect.CodeInternal {
		t.Fatalf("chargeReaderAction = %v, want internal", err)
	}
}

func TestReaderActionSubjectKeepsReadersAndTenantsApart(t *testing.T) {
	tenantA := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	tenantB := uuid.MustParse("22222222-2222-4222-8222-222222222222")
	reader := uuid.MustParse("33333333-3333-4333-8333-333333333333")
	otherReader := uuid.MustParse("44444444-4444-4444-8444-444444444444")

	base := readerActionSubject(actionPostComment, tenantA, reader)
	for name, subject := range map[string]string{
		"another reader": readerActionSubject(actionPostComment, tenantA, otherReader),
		"another tenant": readerActionSubject(actionPostComment, tenantB, reader),
		"another action": readerActionSubject(actionReportComment, tenantA, reader),
	} {
		if subject == base {
			t.Fatalf("%s shares the subject %q, want a budget of its own", name, subject)
		}
	}
}
