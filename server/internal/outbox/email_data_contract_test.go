package outbox

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"flag"
	"maps"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/paymentprovider"
	"github.com/publira/publira/server/internal/signin"
	"github.com/publira/publira/server/internal/tenantorigin"
)

var updateEmailData = flag.Bool("update", false, "rewrite "+emailDataContractPath+" from the requests the handlers build")

// emailDataContractPath is where the requests below are written for the
// email-templates package, whose test runs each one through its template's
// schema. A request the schema refuses is a mail sent without its HTML part.
const emailDataContractPath = "../../../packages/email-templates/testdata/server-email-data.json"

// emailDataContractCase is one request as the renderer receives it.
type emailDataContractCase struct {
	Name     string         `json:"name"`
	Template string         `json:"template"`
	Locale   string         `json:"locale"`
	TimeZone string         `json:"time_zone"`
	Data     map[string]any `json:"data"`
}

// emailDataContractRequests builds, through the same functions the handlers
// call, one request per template the worker sends, one more for each branch a
// builder takes on what it was given, and one for each stored text a builder
// passes on as somebody wrote it, at the edges of what the server stores: a
// tenant with no name, a Platform Console with the longest one, a title over several lines, a subject with a line break
// in it, a reader's message of one character, and a review comment as long as
// the console takes.
func emailDataContractRequests(t *testing.T) map[string]emailrenderer.Request {
	t.Helper()
	at := time.Date(2030, time.January, 15, 12, 0, 0, 0, time.UTC)
	tenant := dbmodels.Tenant{Domain: "aoto.example.test", Name: "  Aoto Press  ", Timezone: "Asia/Tokyo"}
	delivery := tenantDelivery{mailTenant: mailTenant{locale: "en", tenant: tenant, tenantName: tenantDisplayName(tenant.Name), timeZone: tenant.Timezone}}
	unnamed := delivery
	unnamed.tenantName = tenantDisplayName("   ")
	platform := platformDelivery{locale: "en", timeZone: "UTC"}
	namedPlatform := platform
	namedPlatform.consoleName = strings.Repeat("📚", 50)
	change := func(kind string) emailChangeConfirmation {
		return emailChangeConfirmation{currentEmail: "old@example.com", newEmail: "new@example.com", recipientKind: kind, expiresAt: at}
	}

	requests := map[string]emailrenderer.Request{
		"reader_email_verification":                          readerEmailVerificationEmailRequest(delivery, at, "https://aoto.example.test/verify?token=t"),
		"reader_email_change_confirmation to the current":    readerEmailChangeConfirmationEmailRequest(delivery, change("current_email"), "https://aoto.example.test/confirm-email?token=t"),
		"reader_email_change_confirmation to the new":        readerEmailChangeConfirmationEmailRequest(delivery, change("new_email"), "https://aoto.example.test/confirm-email?token=t"),
		"reader_email_changed_notice":                        readerEmailChangedNoticeEmailRequest(delivery, "old@example.com", "new@example.com"),
		"reader_password_reset":                              readerPasswordResetEmailRequest(delivery, at, "https://aoto.example.test/confirm-password?token=t"),
		"reader_password_reset from a tenant with no name":   readerPasswordResetEmailRequest(unnamed, at, "https://aoto.example.test/confirm-password?token=t"),
		"reader_password_changed_notice":                     readerPasswordChangedNoticeEmailRequest(delivery, "reader@example.com", "https://aoto.example.test/reset-password"),
		"reader_sign_in_method_changed_notice for a passkey": readerSignInMethodChangedNoticeEmailRequest(delivery, SignInMethodPasskeyAdded, "", "reader@example.com", "https://aoto.example.test/settings/security"),
		"reader_sign_in_method_changed_notice for an identity": readerSignInMethodChangedNoticeEmailRequest(delivery, SignInMethodIdentityUnlinked,
			signInProviderName(signin.ProviderGoogle), "reader@example.com", "https://aoto.example.test/settings/security"),
		"reader_signup_attempt_notice to a confirmed account":    readerSignupAttemptNoticeEmailRequest(delivery, "confirmed", "https://aoto.example.test/reset-password", "reader@example.com"),
		"reader_signup_attempt_notice to an unconfirmed account": readerSignupAttemptNoticeEmailRequest(delivery, "unconfirmed", "https://aoto.example.test/resend-verification", "reader@example.com"),

		"admin_console_password_reset":                              adminPasswordResetEmailRequest(delivery, at, "https://admin.aoto.example.test/confirm-password?token=t"),
		"admin_console_email_change_confirmation to the current":    adminEmailChangeConfirmationEmailRequest(delivery, change("current_email"), "https://admin.aoto.example.test/confirm-email?token=t"),
		"admin_console_email_change_confirmation to the new":        adminEmailChangeConfirmationEmailRequest(delivery, change("new_email"), "https://admin.aoto.example.test/confirm-email?token=t"),
		"admin_console_email_changed_notice":                        adminEmailChangedNoticeEmailRequest(delivery, "old@example.com", "new@example.com"),
		"admin_console_password_changed_notice":                     adminPasswordChangedNoticeEmailRequest(delivery, "staff@example.com", "https://admin.aoto.example.test/forgot-password"),
		"platform_console_password_changed_notice":                  platformPasswordChangedNoticeEmailRequest(platform, "operator@example.com", "https://platform.example.test/reset-password"),
		"platform_console_password_reset":                           platformPasswordLinkEmailRequest(platform, "", at, "https://platform.example.test/confirm-password?token=t"),
		"platform_console_password_reset under the longest name":    platformPasswordLinkEmailRequest(namedPlatform, "", at, "https://platform.example.test/confirm-password?token=t"),
		"platform_console_operator_added":                           platformPasswordLinkEmailRequest(platform, PlatformPasswordLinkOperatorAdded, at, "https://platform.example.test/confirm-password?token=t"),
		"platform_console_operator_role_granted":                    platformOperatorRoleGrantedEmailRequest(platform, "https://platform.example.test/login"),
		"platform_console_email_change_confirmation to the current": platformEmailChangeConfirmationEmailRequest(platform, change("current_email"), "https://platform.example.test/confirm-email?token=t"),
		"platform_console_email_change_confirmation to the new":     platformEmailChangeConfirmationEmailRequest(platform, change("new_email"), "https://platform.example.test/confirm-email?token=t"),
		"platform_console_email_changed_notice":                     platformEmailChangedNoticeEmailRequest(platform, "old@example.com", "new@example.com"),
	}
	for _, mfaChange := range adminMfaChanges {
		requests["admin_console_mfa_changed_notice "+string(mfaChange)] = adminMfaChangedNoticeEmailRequest(delivery, mfaChange, at)
	}
	for _, mfaChange := range readerMfaChanges {
		requests["reader_mfa_changed_notice "+string(mfaChange)] = readerMfaChangedNoticeEmailRequest(delivery, mfaChange, at, "reader@example.com", "https://aoto.example.test/settings/security")
	}
	for _, mfaChange := range platformMfaChanges {
		requests["platform_console_mfa_changed_notice "+string(mfaChange)] = platformMfaChangedNoticeEmailRequest(platform, mfaChange, at)
	}

	for _, role := range []string{"tenant_admin", "tenant_editor", "tenant_auditor"} {
		request, err := tenantAdminInvitationRequest(tenantorigin.HTTPS, delivery, dbmodels.TenantAdminInvitation{ExpiresAt: at, Role: role}, "t")
		if err != nil {
			t.Fatalf("tenantAdminInvitationRequest: %v", err)
		}
		requests["tenant_admin_invitation as a "+role] = request
	}

	message := dbmodels.GetContactMessageByIDForTenantRow{
		ReplyToEmail: "reader@example.com",
		Subject:      sql.NullString{String: "About\r\nvolume 2", Valid: true},
		Body:         "Hello.\nWhen does volume 2 come out?",
		CreatedAt:    at,
		SenderName:   sql.NullString{String: " Mika ", Valid: true},
		Reference:    sql.NullString{String: "7K3MA-9QXTB", Valid: true},
	}
	anonymous := message
	anonymous.Reference = sql.NullString{}
	anonymous.Subject = sql.NullString{}
	anonymous.SenderName = sql.NullString{}
	requests["staff_contact_message_notice"] = contactMessageStaffEmailRequest(delivery.mailTenant, message, contactMessageWriting{body: message.Body, receivedAt: at})
	requests["staff_contact_message_notice with no name or subject"] = contactMessageStaffEmailRequest(delivery.mailTenant, anonymous, contactMessageWriting{body: "?", receivedAt: at})
	requests["reader_contact_message_received"] = contactMessageReceivedEmailRequest(delivery.mailTenant, message, true)
	requests["reader_contact_message_received that quotes nothing"] = contactMessageReceivedEmailRequest(delivery.mailTenant, message, false)
	reply := dbmodels.GetContactMessageEntryForTenantRow{Body: "Thank you.\nI found it."}
	requests["staff_contact_reply"] = contactMessageReplyEmailRequest(delivery.mailTenant, message, reply)
	requests["staff_contact_reply to a message with no subject or reference"] = contactMessageReplyEmailRequest(delivery.mailTenant, anonymous, reply)

	notice := dbmodels.GetDecidedEpisodeReviewNoticeRow{
		Comment:      sql.NullString{String: "Page 3 is upside down.\nPlease upload it again.", Valid: true},
		EpisodeTitle: "Chapter 1\nThe Shore",
		SeriesTitle:  "The Lighthouse Keeper",
	}
	requests["staff_episode_review_returned"] = staffEpisodeReviewReturnedEmailRequest(delivery.mailTenant, notice, "https://admin.aoto.example.test/series/S/episodes/E")
	// The console takes a comment of up to 2000 characters, counted as code
	// points, which is more UTF-16 code units than that once it holds emoji.
	notice.Comment = sql.NullString{String: strings.Repeat("📖", 2000), Valid: true}
	requests["staff_episode_review_returned with the longest comment"] = staffEpisodeReviewReturnedEmailRequest(delivery.mailTenant, notice, "https://admin.aoto.example.test/series/S/episodes/E")

	for name, purchase := range emailDataContractPurchases(at) {
		requests["purchase_receipt of "+name] = purchaseReceiptEmailRequest(delivery, purchase, emailDataContractEpisodes(purchase), "https://aoto.example.test/library")
		requests["purchase_refund_notice of "+name] = purchaseRefundNoticeEmailRequest(delivery, purchase, emailDataContractEpisodes(purchase),
			PurchaseRefundNoticePayload{RefundedAmount: 100, RefundedTotal: 100, Currency: purchase.Currency}, "https://aoto.example.test/library")
	}
	requests["purchase_refund_notice that closes the purchase"] = purchaseRefundNoticeEmailRequest(delivery, emailDataContractPurchases(at)["an episode"], nil,
		PurchaseRefundNoticePayload{RefundedAmount: 200, RefundedTotal: 300, Currency: "JPY", Closed: true}, "https://aoto.example.test/library")

	payment := dbmodels.GetSubscriptionPaymentMailForTenantRow{Amount: 980, Currency: "JPY", PeriodStart: at, PeriodEnd: at.AddDate(0, 1, 0), PlanName: "Monthly 📚"}
	requests["subscription_started"] = subscriptionPaymentEmailRequest(EventTypeSubscriptionStarted, delivery, payment, "https://aoto.example.test/mypage")
	payment.IsTest = true
	requests["subscription_renewed in test mode"] = subscriptionPaymentEmailRequest(EventTypeSubscriptionRenewed, delivery, payment, "https://aoto.example.test/mypage")
	failed := SubscriptionPaymentFailedPayload{Amount: 980, Currency: "JPY", PeriodEnd: at}
	requests["subscription_payment_failed with no next attempt"] = subscriptionPaymentFailedEmailRequest(delivery, failed, "Monthly", "https://aoto.example.test/mypage")
	next := at.Add(72 * time.Hour)
	failed.NextAttempt = &next
	requests["subscription_payment_failed"] = subscriptionPaymentFailedEmailRequest(delivery, failed, "Monthly", "https://aoto.example.test/mypage")
	requests["subscription_ended"] = subscriptionEndedEmailRequest(delivery, SubscriptionEndedPayload{EndedAt: at}, "Monthly", "https://aoto.example.test/plans")

	links := notificationEmailLinks{tenant: tenant, settings: "https://aoto.example.test/settings/notifications", signer: testUnsubscribeSigner, now: at}
	for name, notification := range map[string]struct {
		compose  notificationEmailComposer
		category string
		body     any
	}{
		"reader_episode_published": {episodePublishedEmail, string(NotificationCategoryFollowedEpisodes), EpisodePublishedNotificationBody{
			EpisodeID: "E", EpisodeTitle: "Chapter 1\nThe Shore", SeriesID: "S", SeriesTitle: "The Lighthouse Keeper",
		}},
		"reader_announcement_posted to followers": {announcementPostedEmail, string(NotificationCategoryAnnouncements), announcementNotificationBody{AnnouncementTitle: "Summer break"}},
		"reader_announcement_posted to everyone": {announcementPostedEmail, string(NotificationCategoryEveryone),
			announcementNotificationBody{AnnouncementTitle: "Terms updated"}},
		"reader_comment_approved": {commentApprovedEmail, string(NotificationCategoryComments), commentAuthorNotificationBody{
			EpisodeID: "E", EpisodeTitle: "Chapter 1", SeriesID: "S", SeriesTitle: "The Lighthouse Keeper",
		}},
		"reader_data_export_ready": {dataExportReadyEmail, string(NotificationCategoryAccount), dataExportNotificationBody{ExpiresAt: at.Format(time.RFC3339Nano)}},
	} {
		payload, err := json.Marshal(notification.body)
		if err != nil {
			t.Fatalf("encode %s: %v", name, err)
		}
		email, err := notification.compose(dbmodels.ListNotificationEmailRecipientsRow{UserPublicID: "READER000001", Category: notification.category, Payload: payload}, links)
		if err != nil {
			t.Fatalf("compose %s: %v", name, err)
		}
		requests[name] = notificationEmailRequest(delivery, email)
	}
	return requests
}

// emailDataContractPurchases is one purchase of each thing a reader can buy,
// which is what a receipt and a refund notice are worded around.
func emailDataContractPurchases(at time.Time) map[string]dbmodels.GetPurchaseReceiptForTenantRow {
	base := dbmodels.GetPurchaseReceiptForTenantRow{
		PriceAtPurchase: 300,
		Currency:        "JPY",
		PurchasedAt:     at,
		Kind:            "purchase",
		SeriesTitle:     "The Lighthouse Keeper",
	}
	episode := base
	episode.EpisodeTitle = "Chapter 1\nThe Shore"
	episode.ExpiresAt = sql.NullTime{Time: at.AddDate(0, 0, 3), Valid: true}
	volume := base
	volume.VolumeTitle = "Volume 1"
	volume.TaxRateBps = sql.NullInt32{Int32: 1000, Valid: true}
	volume.TaxAmount = sql.NullInt32{Int32: 27, Valid: true}
	volume.InvoiceLegalName = sql.NullString{String: "Aoto Press LLC", Valid: true}
	volume.InvoiceRegistrationNumber = sql.NullString{String: "T1234567890123", Valid: true}
	bundle := base
	bundle.SeriesBundleEpisodeCount = 2
	bundle.IsTest = true
	pack := base
	pack.SeriesTitle = ""
	pack.CoinPackCoins = 500
	pack.CoinPackBonusCoins = 50
	pack.CoinName = "Coins"
	pack.CoinsExpireAt = sql.NullTime{Time: at.AddDate(1, 0, 0), Valid: true}
	tip := episode
	tip.Kind = string(paymentprovider.KindTip)
	tip.ExpiresAt = sql.NullTime{}
	return map[string]dbmodels.GetPurchaseReceiptForTenantRow{
		"an episode":           episode,
		"a volume":             volume,
		"the rest of a series": bundle,
		"a pack of coins":      pack,
		"a tip":                tip,
	}
}

// emailDataContractEpisodes is the episodes purchase covered, where it is of
// the rest of a series.
func emailDataContractEpisodes(purchase dbmodels.GetPurchaseReceiptForTenantRow) []dbmodels.ListPurchaseReceiptEpisodesForTenantRow {
	if purchase.SeriesBundleEpisodeCount == 0 {
		return nil
	}
	return []dbmodels.ListPurchaseReceiptEpisodesForTenantRow{
		{OrderIndex: 2, Title: "Chapter 2\nThe Storm"},
		{OrderIndex: 3, Title: "Chapter 3"},
	}
}

// The requests the handlers build are the ones the email-templates package
// checks against its schemas, so the file it reads is rewritten from them and
// never by hand: a builder that changes what it sends fails here until the file
// is regenerated with -update, and the regenerated file fails there until the
// schema accepts it. Each request is also worded by the worker's own copy,
// which is the plain-text part the mail is sent with either way.
func TestEmailDataContract(t *testing.T) {
	requests := emailDataContractRequests(t)

	covered := map[string]bool{}
	cases := make([]emailDataContractCase, 0, len(requests))
	for _, name := range slices.Sorted(maps.Keys(requests)) {
		request := requests[name]
		covered[request.Template] = true
		if _, err := emailCopy(request); err != nil {
			t.Errorf("%s: emailCopy: %v", name, err)
		}
		// The renderer receives the data as a protobuf Struct, where every
		// number is a double; JSON writes the same numbers.
		cases = append(cases, emailDataContractCase{
			Name:     name,
			Template: request.Template,
			Locale:   request.Locale,
			TimeZone: request.TimeZone,
			Data:     request.Data,
		})
	}
	for template := range emailTemplates {
		if !covered[template] {
			t.Errorf("no request builds %s", template)
		}
	}

	var encoded bytes.Buffer
	encoder := json.NewEncoder(&encoded)
	encoder.SetEscapeHTML(false)
	encoder.SetIndent("", "  ")
	if err := encoder.Encode(cases); err != nil {
		t.Fatalf("encode: %v", err)
	}
	if *updateEmailData {
		if err := os.WriteFile(emailDataContractPath, encoded.Bytes(), 0o644); err != nil {
			t.Fatalf("write %s: %v", emailDataContractPath, err)
		}
		return
	}
	stored, err := os.ReadFile(emailDataContractPath)
	if err != nil {
		t.Fatalf("read %s: %v", emailDataContractPath, err)
	}
	if !bytes.Equal(stored, encoded.Bytes()) {
		t.Errorf("%s is not what the handlers build; rewrite it with go test ./internal/outbox -run TestEmailDataContract -update", emailDataContractPath)
	}
}
