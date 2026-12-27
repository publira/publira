package outbox

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/url"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/emailsettings"
	maileventproviders "github.com/publira/publira/server/internal/mailevent/providers"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/testutil"
)

// testUnsubscribeSigner signs the unsubscribe URLs of the mail these tests
// compose, and verifies them back.
var testUnsubscribeSigner = auth.NewTokenManager([]byte("publira-unit-test-unsubscribe-secret-32b"))

// stubNotificationEmailQuerier answers recipients the way the query walks
// them: in user_id order after the cursor, leaving out the rows already
// marked emailed.
type stubNotificationEmailQuerier struct {
	recipients []dbmodels.ListNotificationEmailRecipientsRow
	emailed    map[uuid.UUID]bool
	recorded   []sql.NullString
	listCalls  int
	// listedTenants is the tenant every page named, in call order.
	listedTenants []uuid.UUID
	// undeliverable is the address recorded as refused, by user.
	undeliverable map[uuid.UUID]string
	// claimLost answers that the event is no longer claimed by the run, so
	// recording its progress updates no row.
	claimLost bool
	// deliveries are the attempts recorded, in call order.
	deliveries []dbmodels.CreateNotificationEmailDeliveryParams
	// platformProvider and tenantProvider are the mail event provider enabled
	// for each relay, none when empty.
	platformProvider, tenantProvider string
}

func (s *stubNotificationEmailQuerier) CreateNotificationEmailDelivery(_ context.Context, arg dbmodels.CreateNotificationEmailDeliveryParams) (time.Time, error) {
	s.deliveries = append(s.deliveries, arg)
	return time.Now(), nil
}

func (s *stubNotificationEmailQuerier) GetEnabledPlatformMailEventProvider(context.Context) (string, error) {
	return enabledMailEventProvider(s.platformProvider)
}

func (s *stubNotificationEmailQuerier) GetEnabledTenantMailEventProvider(context.Context, uuid.UUID) (string, error) {
	return enabledMailEventProvider(s.tenantProvider)
}

func enabledMailEventProvider(id string) (string, error) {
	if id == "" {
		return "", sql.ErrNoRows
	}
	return id, nil
}

func (s *stubNotificationEmailQuerier) ListNotificationEmailRecipients(
	_ context.Context,
	arg dbmodels.ListNotificationEmailRecipientsParams,
) ([]dbmodels.ListNotificationEmailRecipientsRow, error) {
	s.listCalls++
	s.listedTenants = append(s.listedTenants, arg.TenantID)
	var page []dbmodels.ListNotificationEmailRecipientsRow
	for _, recipient := range s.recipients {
		if strings.Compare(recipient.UserID.String(), arg.AfterUserID.String()) <= 0 || s.emailed[recipient.NotificationID] {
			continue
		}
		page = append(page, recipient)
		if int32(len(page)) == arg.Limit {
			break
		}
	}
	return page, nil
}

func (s *stubNotificationEmailQuerier) MarkNotificationEmailed(_ context.Context, arg dbmodels.MarkNotificationEmailedParams) error {
	if s.emailed == nil {
		s.emailed = map[uuid.UUID]bool{}
	}
	s.emailed[arg.ID] = true
	return nil
}

func (s *stubNotificationEmailQuerier) MarkUserEmailUndeliverable(_ context.Context, arg dbmodels.MarkUserEmailUndeliverableParams) error {
	if s.undeliverable == nil {
		s.undeliverable = map[uuid.UUID]string{}
	}
	s.undeliverable[arg.ID] = arg.Email
	return nil
}

func (s *stubNotificationEmailQuerier) RecordOutboxEventProgress(_ context.Context, arg dbmodels.RecordOutboxEventProgressParams) (int64, error) {
	if s.claimLost {
		return 0, nil
	}
	s.recorded = append(s.recorded, arg.ProgressCursor)
	return 1, nil
}

// failingRecipientMailer answers the addresses in fail with their error and
// records the rest as sent.
type failingRecipientMailer struct {
	fail      map[string]error
	attempted []string
	sent      []string
	mails     []internalsmtp.RenderedEmail
}

var (
	errRelayDown          = errors.New("dial tcp: connection refused")
	errRefusedForNow      = &internalsmtp.RecipientRefusedError{Code: 452, Err: errors.New("452 mailbox full")}
	errRefusedPermanently = &internalsmtp.RecipientRefusedError{Code: 550, Err: errors.New("550 mailbox unavailable")}
)

func (m *failingRecipientMailer) SendRenderedEmail(_ context.Context, _ emailsettings.SMTPSettings, recipient string, email internalsmtp.RenderedEmail) error {
	m.attempted = append(m.attempted, recipient)
	if err := m.fail[recipient]; err != nil {
		return err
	}
	m.sent = append(m.sent, recipient)
	m.mails = append(m.mails, email)
	return nil
}

func (m *failingRecipientMailer) NewSession(settings emailsettings.SMTPSettings) internalsmtp.Session {
	return MailerSession{Mailer: m, Settings: settings}
}

// notificationEmailRecipients is one episode_published row per address, in
// the user_id order the query answers them in.
func notificationEmailRecipients(t *testing.T, addresses ...string) []dbmodels.ListNotificationEmailRecipientsRow {
	t.Helper()
	payload, err := json.Marshal(EpisodePublishedNotificationBody{
		EpisodeID: "EPISODE00001", EpisodeTitle: "The First Night",
		SeriesID: "SERIES000001", SeriesTitle: "The Lighthouse Keeper",
	})
	if err != nil {
		t.Fatalf("encode payload: %v", err)
	}
	rows := make([]dbmodels.ListNotificationEmailRecipientsRow, 0, len(addresses))
	for index, address := range addresses {
		rows = append(rows, dbmodels.ListNotificationEmailRecipientsRow{
			NotificationID: uuid.Must(uuid.NewV7()),
			UserID:         uuid.Must(uuid.NewV7()),
			UserPublicID:   fmt.Sprintf("READER%06d", index),
			Category:       string(NotificationCategoryFollowedEpisodes),
			Payload:        payload,
			Email:          address,
		})
	}
	return rows
}

func notificationEmailEvent(t *testing.T, tenantID uuid.UUID, notificationType string, cursor *notificationEmailCursor) dbmodels.OutboxEvent {
	t.Helper()
	payload, err := json.Marshal(NotificationEmailPayload{
		TenantID:         tenantID.String(),
		NotificationType: notificationType,
		SubjectKey:       "episode:EPISODE00001",
	})
	if err != nil {
		t.Fatalf("encode payload: %v", err)
	}
	event := dbmodels.OutboxEvent{
		ID:        uuid.Must(uuid.NewV7()),
		TenantID:  uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType: EventTypeNotificationEmail,
		Payload:   payload,
	}
	if cursor != nil {
		encoded, err := json.Marshal(cursor)
		if err != nil {
			t.Fatalf("encode cursor: %v", err)
		}
		event.ProgressCursor = sql.NullString{String: string(encoded), Valid: true}
	}
	return event
}

func notificationEmailTestHandler(mailer internalsmtp.RenderedSender, queries notificationEmailQuerier, paging notificationEmailPaging) Handler {
	resolve := func(context.Context, uuid.UUID) (tenantDelivery, error) {
		return tenantDelivery{mailTenant: mailTenant{
			locale:     "en",
			tenant:     dbmodels.Tenant{Domain: "aoto.example.test"},
			tenantName: "Aoto Press",
			timeZone:   "UTC",
		}}, nil
	}
	return newNotificationEmailHandler(HandlerConfig{DB: &sql.DB{}, Mailer: mailer, Unsubscribe: testUnsubscribeSigner}, queries, resolve, paging)
}

func TestNotificationEmailMailsEveryRecipientOnceAcrossPages(t *testing.T) {
	queries := &stubNotificationEmailQuerier{recipients: notificationEmailRecipients(t, "a@example.test", "b@example.test", "c@example.test")}
	mailer := &failingRecipientMailer{}
	handler := notificationEmailTestHandler(mailer, queries, notificationEmailPaging{pageSize: 2, sendTimeout: time.Second})
	tenantID := uuid.New()

	if err := handler(context.Background(), notificationEmailEvent(t, tenantID, NotificationTypeEpisodePublished, nil)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if want := []string{"a@example.test", "b@example.test", "c@example.test"}; !slices.Equal(mailer.sent, want) {
		t.Fatalf("mailed %v, want %v", mailer.sent, want)
	}
	if len(queries.emailed) != 3 {
		t.Fatalf("rows marked emailed = %d, want 3", len(queries.emailed))
	}
	mail := mailer.mails[0]
	if mail.Subject != "New episode of The Lighthouse Keeper" {
		t.Fatalf("subject = %q", mail.Subject)
	}
	for _, link := range []string{
		"https://aoto.example.test/series/SERIES000001/episodes/EPISODE00001",
		"https://aoto.example.test/settings/notifications",
	} {
		if !strings.Contains(mail.Text, link) {
			t.Errorf("the mail does not link %s:\n%s", link, mail.Text)
		}
	}

	// A second run over the same event, which is what a redelivery looks
	// like, finds every row marked and mails nobody.
	mailer.sent = nil
	if err := handler(context.Background(), notificationEmailEvent(t, tenantID, NotificationTypeEpisodePublished, nil)); err != nil {
		t.Fatalf("second run: %v", err)
	}
	if len(mailer.sent) != 0 {
		t.Fatalf("second run mailed %v, want nobody", mailer.sent)
	}
	assertListedFor(t, "the recipient query", queries.listedTenants, tenantID)
}

// A recipient the relay refuses for now fails the event once the rest are
// mailed, and the cursor starts over so the retry asks about them again; the
// rows already mailed are marked, so the retry mails nobody twice.
func TestNotificationEmailRetriesOnlyTheRecipientsItFailed(t *testing.T) {
	queries := &stubNotificationEmailQuerier{recipients: notificationEmailRecipients(t, "a@example.test", "bounce@example.test", "c@example.test")}
	mailer := &failingRecipientMailer{fail: map[string]error{"bounce@example.test": errRefusedForNow}}
	handler := notificationEmailTestHandler(mailer, queries, defaultNotificationEmailPaging)
	tenantID := uuid.New()

	err := handler(context.Background(), notificationEmailEvent(t, tenantID, NotificationTypeEpisodePublished, nil))
	if err == nil || IsPermanent(err) {
		t.Fatalf("handler err = %v, want a retriable failure", err)
	}
	if want := []string{"a@example.test", "c@example.test"}; !slices.Equal(mailer.sent, want) {
		t.Fatalf("mailed %v, want %v", mailer.sent, want)
	}
	if len(queries.recorded) != 1 || queries.recorded[0].Valid {
		t.Fatalf("recorded cursors = %+v, want the cursor cleared once", queries.recorded)
	}
	if len(queries.undeliverable) != 0 {
		t.Fatalf("recorded undeliverable %v, want nothing for a refusal for now", queries.undeliverable)
	}

	mailer.sent = nil
	mailer.fail = nil
	if err := handler(context.Background(), notificationEmailEvent(t, tenantID, NotificationTypeEpisodePublished, nil)); err != nil {
		t.Fatalf("retry: %v", err)
	}
	if want := []string{"bounce@example.test"}; !slices.Equal(mailer.sent, want) {
		t.Fatalf("retry mailed %v, want %v", mailer.sent, want)
	}
}

// A recipient refused for good is passed over: the rest are mailed, and the
// event is done rather than retried for a mailbox that will not take it. The
// refused address is recorded on its reader, so later notifications leave it
// out.
func TestNotificationEmailPassesOverARecipientRefusedForGood(t *testing.T) {
	queries := &stubNotificationEmailQuerier{recipients: notificationEmailRecipients(t, "a@example.test", "gone@example.test", "c@example.test")}
	mailer := &failingRecipientMailer{fail: map[string]error{"gone@example.test": errRefusedPermanently}}
	handler := notificationEmailTestHandler(mailer, queries, defaultNotificationEmailPaging)

	if err := handler(context.Background(), notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, nil)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if want := []string{"a@example.test", "c@example.test"}; !slices.Equal(mailer.sent, want) {
		t.Fatalf("mailed %v, want %v", mailer.sent, want)
	}
	if len(queries.emailed) != 2 {
		t.Fatalf("rows marked emailed = %d, want 2", len(queries.emailed))
	}
	gone := queries.recipients[1]
	if want := map[uuid.UUID]string{gone.UserID: gone.Email}; !maps.Equal(queries.undeliverable, want) {
		t.Fatalf("recorded undeliverable %v, want %v", queries.undeliverable, want)
	}
}

// countingRenderer counts the mails it renders, failing the first failures.
type countingRenderer struct {
	failures int
	calls    int
}

func (r *countingRenderer) Render(_ context.Context, request emailrenderer.Request) (emailrenderer.Email, error) {
	r.calls++
	if r.calls <= r.failures {
		return emailrenderer.Email{}, errors.New("renderer unavailable")
	}
	return emailrenderer.Email{HTML: fmt.Sprintf("<p>%s</p>", request.Data["episode_title"])}, nil
}

// The recipients of one notice are mailed over one connection with the HTML
// rendered once, and each mail is still its own reader's.
func TestNotificationEmailRendersOnceAndMailsEveryRecipientOverOneConnection(t *testing.T) {
	server := testutil.StartSMTPServer(t)
	queries := &stubNotificationEmailQuerier{recipients: notificationEmailRecipients(t, "a@example.test", "b@example.test", "c@example.test")}
	renderer := &countingRenderer{}
	resolve := func(context.Context, uuid.UUID) (tenantDelivery, error) {
		return tenantDelivery{
			mailTenant: mailTenant{locale: "en", tenant: dbmodels.Tenant{Domain: "aoto.example.test"}, tenantName: "Aoto Press", timeZone: "UTC"},
			settings: emailsettings.SMTPSettings{
				Host: server.Host, Port: server.Port, Username: "mailer", Password: "password",
				Encryption: "starttls", FromAddress: "no-reply@example.test", Platform: true,
			},
		}, nil
	}
	cfg := HandlerConfig{DB: &sql.DB{}, Mailer: internalsmtp.NewClient(), Renderer: renderer, Unsubscribe: testUnsubscribeSigner}
	handler := newNotificationEmailHandler(cfg, queries, resolve, notificationEmailPaging{pageSize: 2, sendTimeout: 10 * time.Second})

	if err := handler(t.Context(), notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, nil)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if connections := server.Connections(); renderer.calls != 1 || connections != 1 {
		t.Fatalf("renders = %d, connections = %d, want 1 of each", renderer.calls, connections)
	}
	messages := server.Messages()
	if len(messages) != len(queries.recipients) {
		t.Fatalf("messages = %d, want %d", len(messages), len(queries.recipients))
	}
	for index, message := range messages {
		for _, want := range []string{
			"To: " + queries.recipients[index].Email + "\r\n",
			"Message-ID: <" + queries.deliveries[index].MessageID + ">\r\n",
			"<p>The First Night</p>",
		} {
			if !strings.Contains(message, want) {
				t.Errorf("message %d does not carry %q:\n%s", index, want, message)
			}
		}
	}
}

// Only a mail of the same data is answered with one rendered before, and a
// render that failed is asked for again.
func TestMailRunRendersEachDistinctMailOnce(t *testing.T) {
	mailer := &failingRecipientMailer{}
	renderer := &countingRenderer{failures: 1}
	run := newMailRun(HandlerConfig{Mailer: mailer, Renderer: renderer}, emailsettings.SMTPSettings{})
	defer run.close()
	request := func(episodeTitle string) emailrenderer.Request {
		return emailrenderer.Request{
			Template: "reader_episode_published", Locale: "en", TimeZone: "UTC",
			Data: map[string]any{
				"episode_title": episodeTitle, "episode_url": "https://aoto.example.test/episode",
				"series_title": "The Lighthouse Keeper", "settings_url": "https://aoto.example.test/settings",
				"tenant_name": "Aoto Press",
			},
		}
	}

	if err := run.deliver(t.Context(), "a@example.test", request("One"), mailHeaders{}); err == nil {
		t.Fatal("the mail went out without the part the renderer failed")
	}
	for _, title := range []string{"One", "Two", "One", "Two"} {
		if err := run.deliver(t.Context(), "a@example.test", request(title), mailHeaders{}); err != nil {
			t.Fatalf("deliver %s: %v", title, err)
		}
		if got, want := mailer.mails[len(mailer.mails)-1].HTML, "<p>"+title+"</p>"; got != want {
			t.Fatalf("html = %q, want %q", got, want)
		}
	}
	if renderer.calls != 3 {
		t.Fatalf("renders = %d, want the failed one and one for each title", renderer.calls)
	}
}

// unsubscribeClaims reads back the token of an unsubscribe URL a mail was
// composed with, after checking the URL is the storefront route that takes it.
func unsubscribeClaims(t *testing.T, link string) *auth.AccessTokenClaims {
	t.Helper()
	parsed, err := url.Parse(link)
	if err != nil {
		t.Fatalf("parse unsubscribe url %q: %v", link, err)
	}
	if got, want := parsed.Scheme+"://"+parsed.Host+parsed.Path, "https://aoto.example.test"+unsubscribePath; got != want {
		t.Fatalf("unsubscribe url = %q, want it on %q", link, want)
	}
	claims, err := testUnsubscribeSigner.VerifyEmailUnsubscribeToken(parsed.Query().Get("token"))
	if err != nil {
		t.Fatalf("verify the unsubscribe token of %q: %v", link, err)
	}
	return claims
}

// A mail a notification setting could have kept out names, as its
// List-Unsubscribe, the URL that turns off that setting's email cell for its
// reader, and one no setting keeps out names none.
func TestNotificationEmailNamesTheEmailCellAsListUnsubscribeOnlyWhereASettingKeepsItOut(t *testing.T) {
	tenantID := uuid.New()
	links := notificationEmailLinks{
		tenant:   dbmodels.Tenant{ID: tenantID, Domain: "aoto.example.test"},
		settings: "https://aoto.example.test/settings/notifications",
		signer:   testUnsubscribeSigner,
		now:      time.Now(),
	}
	encode := func(body any) []byte {
		t.Helper()
		payload, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("encode payload: %v", err)
		}
		return payload
	}
	episode := encode(EpisodePublishedNotificationBody{EpisodeID: "EPISODE00001", SeriesID: "SERIES000001"})
	announcement := encode(announcementNotificationBody{AnnouncementTitle: "Closed for the holidays"})
	for name, tc := range map[string]struct {
		notificationType string
		category         NotificationCategory
		payload          []byte
		// cell is the category the unsubscribe URL turns off, empty for a
		// mail that names none.
		cell NotificationCategory
	}{
		"an episode of a followed series": {
			notificationType: NotificationTypeEpisodePublished,
			category:         NotificationCategoryFollowedEpisodes,
			payload:          episode,
			cell:             NotificationCategoryFollowedEpisodes,
		},
		"an episode of a followed creator": {
			notificationType: NotificationTypeEpisodePublished,
			category:         NotificationCategoryFollowedCreators,
			payload:          episode,
			cell:             NotificationCategoryFollowedCreators,
		},
		"an approved comment": {
			notificationType: NotificationTypeCommentApproved,
			category:         NotificationCategoryComments,
			payload:          encode(commentAuthorNotificationBody{EpisodeID: "EPISODE00001", SeriesID: "SERIES000001"}),
			cell:             NotificationCategoryComments,
		},
		"an announcement the readers' cells decide": {
			notificationType: NotificationTypeAnnouncementPosted,
			category:         NotificationCategoryAnnouncements,
			payload:          announcement,
			cell:             NotificationCategoryAnnouncements,
		},
		"an announcement for everyone": {
			notificationType: NotificationTypeAnnouncementPosted,
			category:         NotificationCategoryEveryone,
			payload:          announcement,
		},
		"a ready data export": {
			notificationType: NotificationTypeDataExportReady,
			category:         NotificationCategoryAccount,
			payload:          encode(dataExportNotificationBody{ExpiresAt: "2026-12-15T00:00:00Z"}),
		},
	} {
		t.Run(name, func(t *testing.T) {
			row := dbmodels.ListNotificationEmailRecipientsRow{
				UserPublicID: "READER000001", Email: "reader@example.test", Category: string(tc.category), Payload: tc.payload,
			}
			mailer := &failingRecipientMailer{}
			run := newMailRun(HandlerConfig{Mailer: mailer}, emailsettings.SMTPSettings{})
			delivery := tenantDelivery{mailTenant: mailTenant{locale: "en", tenant: dbmodels.Tenant{Domain: "aoto.example.test"}, tenantName: "Aoto Books", timeZone: "UTC"}}
			references := func(string) []internalsmtp.Header { return nil }
			if _, err := sendNotificationEmail(t.Context(), run, &stubNotificationEmailQuerier{}, delivery, references, links, notificationEmailTemplates[tc.notificationType], row, time.Second); err != nil {
				t.Fatalf("send notification email: %v", err)
			}
			if len(mailer.mails) != 1 {
				t.Fatalf("mailed %d mails, want 1", len(mailer.mails))
			}
			mail := mailer.mails[0]
			if tc.cell == "" {
				if mail.ListUnsubscribe != "" || mail.ListUnsubscribePost {
					t.Fatalf("got unsubscribe headers (%q, %t), want none", mail.ListUnsubscribe, mail.ListUnsubscribePost)
				}
				return
			}
			if !mail.ListUnsubscribePost {
				t.Fatal("mail is missing List-Unsubscribe-Post")
			}
			claims := unsubscribeClaims(t, mail.ListUnsubscribe)
			if claims.Subject != row.UserPublicID || claims.TenantID != tenantID.String() || claims.EmailCategory != string(tc.cell) {
				t.Fatalf("unsubscribe token names (%q, %q, %q), want (%q, %q, %q)",
					claims.Subject, claims.TenantID, claims.EmailCategory, row.UserPublicID, tenantID, tc.cell)
			}
		})
	}
}

// Each recipient's mail is handed to the relay with its own reader's one-click
// unsubscribe.
func TestNotificationEmailHandsTheRelayEachReadersOneClickUnsubscribe(t *testing.T) {
	queries := &stubNotificationEmailQuerier{recipients: notificationEmailRecipients(t, "a@example.test", "b@example.test")}
	mailer := &failingRecipientMailer{}
	handler := notificationEmailTestHandler(mailer, queries, defaultNotificationEmailPaging)

	if err := handler(context.Background(), notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, nil)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(mailer.mails) != 2 {
		t.Fatalf("mailed %d mails, want 2", len(mailer.mails))
	}
	for index, mail := range mailer.mails {
		if !mail.ListUnsubscribePost {
			t.Errorf("mail %d offers no one-click unsubscribe", index)
		}
		if got, want := unsubscribeClaims(t, mail.ListUnsubscribe).Subject, queries.recipients[index].UserPublicID; got != want {
			t.Errorf("mail %d unsubscribes %q, want its own reader %q", index, got, want)
		}
	}
}

// deliveryRecordingMailer notes how many attempts were on record when the
// relay was handed each mail.
type deliveryRecordingMailer struct {
	failingRecipientMailer
	queries  *stubNotificationEmailQuerier
	recorded []int
}

func (m *deliveryRecordingMailer) SendRenderedEmail(ctx context.Context, settings emailsettings.SMTPSettings, recipient string, email internalsmtp.RenderedEmail) error {
	m.recorded = append(m.recorded, len(m.queries.deliveries))
	return m.failingRecipientMailer.SendRenderedEmail(ctx, settings, recipient, email)
}

func (m *deliveryRecordingMailer) NewSession(settings emailsettings.SMTPSettings) internalsmtp.Session {
	return MailerSession{Mailer: m, Settings: settings}
}

// Every mail is on record under a Message-ID of its own before the relay sees
// it, with the relay it goes through, and carries the id where the relay's
// provider gives it back.
func TestNotificationEmailRecordsEachMailBeforeTheRelaySeesIt(t *testing.T) {
	tenant := dbmodels.Tenant{ID: uuid.New(), Domain: "aoto.example.test"}
	for name, tc := range map[string]struct {
		platform  bool
		providers [2]string
		relay     string
		header    string
	}{
		"the platform's relay behind SendGrid":    {platform: true, providers: [2]string{"sendgrid", "mailgun"}, relay: "platform", header: "X-SMTPAPI"},
		"a tenant's relay behind Mailgun":         {providers: [2]string{"sendgrid", "mailgun"}, relay: "tenant", header: "X-Mailgun-Variables"},
		"a tenant's relay behind SES":             {providers: [2]string{"sendgrid", "ses"}, relay: "tenant"},
		"a tenant's relay with no provider saved": {providers: [2]string{"sendgrid", ""}, relay: "tenant"},
	} {
		t.Run(name, func(t *testing.T) {
			queries := &stubNotificationEmailQuerier{
				recipients:       notificationEmailRecipients(t, "a@example.test", "b@example.test"),
				platformProvider: tc.providers[0],
				tenantProvider:   tc.providers[1],
			}
			mailer := &deliveryRecordingMailer{queries: queries}
			resolve := func(context.Context, uuid.UUID) (tenantDelivery, error) {
				return tenantDelivery{
					mailTenant: mailTenant{locale: "en", tenant: tenant, tenantName: "Aoto Press", timeZone: "UTC"},
					settings:   emailsettings.SMTPSettings{Platform: tc.platform},
				}, nil
			}
			cfg := HandlerConfig{DB: &sql.DB{}, Mailer: mailer, Unsubscribe: testUnsubscribeSigner, MailEvents: maileventproviders.Registry()}
			handler := newNotificationEmailHandler(cfg, queries, resolve, defaultNotificationEmailPaging)
			if err := handler(t.Context(), notificationEmailEvent(t, tenant.ID, NotificationTypeEpisodePublished, nil)); err != nil {
				t.Fatalf("handler: %v", err)
			}

			if !slices.Equal(mailer.recorded, []int{1, 2}) {
				t.Fatalf("attempts on record at each send = %v, want 1 then 2", mailer.recorded)
			}
			for index, delivery := range queries.deliveries {
				recipient, mail := queries.recipients[index], mailer.mails[index]
				if delivery.TenantID != tenant.ID || delivery.UserID != recipient.UserID || delivery.Email != recipient.Email || delivery.Relay != tc.relay {
					t.Errorf("delivery %d = %+v, want it to name its reader, address, and the %s relay", index, delivery, tc.relay)
				}
				if delivery.MessageID == "" || delivery.MessageID != mail.MessageID {
					t.Errorf("delivery %d is recorded as %q and sent as %q", index, delivery.MessageID, mail.MessageID)
				}
				if tc.header == "" {
					if len(mail.Headers) != 0 {
						t.Errorf("mail %d carries %+v, want no header beside the Message-ID", index, mail.Headers)
					}
					continue
				}
				if len(mail.Headers) != 1 || mail.Headers[0].Name != tc.header || !strings.Contains(mail.Headers[0].Value, delivery.MessageID) {
					t.Errorf("mail %d carries %+v, want its Message-ID in %s", index, mail.Headers, tc.header)
				}
			}
			if queries.deliveries[0].MessageID == queries.deliveries[1].MessageID {
				t.Error("two mails share a Message-ID")
			}
		})
	}
}

// A recipient whose address is not one is passed over like one refused for
// good, without asking the relay about it.
func TestNotificationEmailPassesOverARecipientThatIsNotAnAddress(t *testing.T) {
	queries := &stubNotificationEmailQuerier{recipients: notificationEmailRecipients(t, "a@example.test", "not an address", "c@example.test")}
	mailer := &failingRecipientMailer{}
	handler := notificationEmailTestHandler(mailer, queries, defaultNotificationEmailPaging)

	if err := handler(context.Background(), notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, nil)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if want := []string{"a@example.test", "c@example.test"}; !slices.Equal(mailer.sent, want) {
		t.Fatalf("mailed %v, want %v", mailer.sent, want)
	}
}

// A refusal is the relay answering for one mailbox, so a run that could afford
// only that one mail moves past it instead of handing the event back where it
// found it, and the recipients after it are mailed.
func TestNotificationEmailMovesPastARecipientRefusedFirst(t *testing.T) {
	recipients := notificationEmailRecipients(t, "bounce@example.test", "b@example.test")
	queries := &stubNotificationEmailQuerier{recipients: recipients}
	mailer := &failingRecipientMailer{fail: map[string]error{"bounce@example.test": errRefusedForNow}}
	handler := notificationEmailTestHandler(mailer, queries, notificationEmailPaging{pageSize: 10, sendTimeout: time.Hour})

	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	err := handler(ctx, notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, nil))
	if !errors.Is(err, ErrResume) {
		t.Fatalf("handler err = %v, want ErrResume", err)
	}
	if len(queries.recorded) != 1 {
		t.Fatalf("recorded cursors = %d, want 1", len(queries.recorded))
	}
	cursor, err := parseNotificationEmailCursor(queries.recorded[0])
	if err != nil {
		t.Fatalf("parse cursor: %v", err)
	}
	if cursor.UserID != recipients[0].UserID || !cursor.Failed {
		t.Fatalf("cursor = %+v, want after %s with the pass failed", cursor, recipients[0].UserID)
	}

	// The second run reaches the end of the pass the first one failed in, so
	// it fails for the retry to ask about the refused recipient again.
	err = handler(ctx, notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, &cursor))
	if err == nil || IsPermanent(err) || errors.Is(err, ErrResume) {
		t.Fatalf("second run err = %v, want a retriable failure", err)
	}
	if want := []string{"b@example.test"}; !slices.Equal(mailer.sent, want) {
		t.Fatalf("mailed %v, want %v", mailer.sent, want)
	}
}

// A run is given the job's timeout, and the default budget of one mail leaves
// room in it for more than the first.
func TestNotificationEmailSendsMoreThanOneMailWithinAJob(t *testing.T) {
	queries := &stubNotificationEmailQuerier{recipients: notificationEmailRecipients(t, "a@example.test", "b@example.test", "c@example.test")}
	mailer := &failingRecipientMailer{}
	handler := notificationEmailTestHandler(mailer, queries, defaultNotificationEmailPaging)

	ctx, cancel := context.WithTimeout(context.Background(), defaultJobTimeout)
	defer cancel()
	if err := handler(ctx, notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, nil)); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if want := []string{"a@example.test", "b@example.test", "c@example.test"}; !slices.Equal(mailer.sent, want) {
		t.Fatalf("mailed %v, want %v", mailer.sent, want)
	}
}

// A run whose every mail fails short of the relay answering for a recipient
// is a relay that is down: the cursor stays where the run found it, so the
// retry asks about the same recipients.
func TestNotificationEmailLeavesTheCursorWhenEveryMailFails(t *testing.T) {
	queries := &stubNotificationEmailQuerier{recipients: notificationEmailRecipients(t, "a@example.test", "b@example.test")}
	mailer := &failingRecipientMailer{fail: map[string]error{"a@example.test": errRelayDown, "b@example.test": errRelayDown}}
	handler := notificationEmailTestHandler(mailer, queries, defaultNotificationEmailPaging)

	err := handler(context.Background(), notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, nil))
	if err == nil || IsPermanent(err) {
		t.Fatalf("handler err = %v, want a retriable failure", err)
	}
	if len(queries.recorded) != 0 {
		t.Fatalf("recorded cursors = %+v, want none", queries.recorded)
	}
}

// A run out of time hands the event back with the last recipient it asked
// about, and the next run carries on after them.
func TestNotificationEmailResumesAfterTheLastRecipientWhenOutOfTime(t *testing.T) {
	recipients := notificationEmailRecipients(t, "a@example.test", "b@example.test")
	queries := &stubNotificationEmailQuerier{recipients: recipients}
	mailer := &failingRecipientMailer{}
	paging := notificationEmailPaging{pageSize: 10, sendTimeout: time.Hour}
	handler := notificationEmailTestHandler(mailer, queries, paging)

	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	err := handler(ctx, notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, nil))
	if !errors.Is(err, ErrResume) {
		t.Fatalf("handler err = %v, want ErrResume", err)
	}
	if want := []string{"a@example.test"}; !slices.Equal(mailer.sent, want) {
		t.Fatalf("mailed %v, want %v", mailer.sent, want)
	}
	if len(queries.recorded) != 1 {
		t.Fatalf("recorded cursors = %d, want 1", len(queries.recorded))
	}
	cursor, err := parseNotificationEmailCursor(queries.recorded[0])
	if err != nil {
		t.Fatalf("parse cursor: %v", err)
	}
	if cursor.UserID != recipients[0].UserID || cursor.Failed {
		t.Fatalf("cursor = %+v, want after %s with nothing failed", cursor, recipients[0].UserID)
	}
}

// A pass that failed somebody in an earlier run still fails at its end, so the
// recipient that run could not reach is asked about again.
func TestNotificationEmailFailsAPassAnEarlierRunFailedIn(t *testing.T) {
	queries := &stubNotificationEmailQuerier{recipients: notificationEmailRecipients(t, "a@example.test")}
	mailer := &failingRecipientMailer{}
	handler := notificationEmailTestHandler(mailer, queries, defaultNotificationEmailPaging)

	err := handler(context.Background(), notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, &notificationEmailCursor{Failed: true}))
	if err == nil || IsPermanent(err) {
		t.Fatalf("handler err = %v, want a retriable failure", err)
	}
	if len(queries.recorded) != 1 || queries.recorded[0].Valid {
		t.Fatalf("recorded cursors = %+v, want the cursor cleared once", queries.recorded)
	}
}

func TestNotificationEmailRefusesATypeThatIsNotMailed(t *testing.T) {
	queries := &stubNotificationEmailQuerier{}
	handler := notificationEmailTestHandler(&failingRecipientMailer{}, queries, defaultNotificationEmailPaging)

	err := handler(context.Background(), notificationEmailEvent(t, uuid.New(), NotificationTypeCommentAwaitingApproval, nil))
	if !IsPermanent(err) {
		t.Fatalf("handler err = %v, want a permanent failure", err)
	}
	if queries.listCalls != 0 {
		t.Fatalf("recipient pages read = %d, want none", queries.listCalls)
	}
}

func TestNotificationEmailRejectsAPayloadNamingAnotherTenant(t *testing.T) {
	queries := &stubNotificationEmailQuerier{recipients: notificationEmailRecipients(t, "a@example.test")}
	mailer := &failingRecipientMailer{}
	handler := notificationEmailTestHandler(mailer, queries, defaultNotificationEmailPaging)

	event := notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, nil)
	event.TenantID = uuid.NullUUID{UUID: uuid.New(), Valid: true}
	if err := handler(context.Background(), event); !IsPermanent(err) {
		t.Fatalf("handler err = %v, want a permanent failure", err)
	}
	if queries.listCalls != 0 || len(mailer.attempted) != 0 {
		t.Fatalf("recipient pages read = %d, mailed %v, want neither", queries.listCalls, mailer.attempted)
	}
}

func TestNotificationEmailRejectsAnUnreadableCursor(t *testing.T) {
	queries := &stubNotificationEmailQuerier{recipients: notificationEmailRecipients(t, "a@example.test")}
	mailer := &failingRecipientMailer{}
	handler := notificationEmailTestHandler(mailer, queries, defaultNotificationEmailPaging)

	event := notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, nil)
	event.ProgressCursor = sql.NullString{String: "a@example.test", Valid: true}
	if err := handler(context.Background(), event); !IsPermanent(err) {
		t.Fatalf("handler err = %v, want a permanent failure", err)
	}
	if queries.listCalls != 0 || len(mailer.attempted) != 0 {
		t.Fatalf("recipient pages read = %d, mailed %v, want neither", queries.listCalls, mailer.attempted)
	}
}

// A run whose progress no longer lands has lost the event to another run, so
// it fails rather than handing back an event it no longer holds, and mails
// nobody past the point it reached.
func TestNotificationEmailStopsWhenAnotherRunTookTheClaim(t *testing.T) {
	queries := &stubNotificationEmailQuerier{
		recipients: notificationEmailRecipients(t, "a@example.test", "b@example.test"),
		claimLost:  true,
	}
	mailer := &failingRecipientMailer{}
	handler := notificationEmailTestHandler(mailer, queries, notificationEmailPaging{pageSize: 10, sendTimeout: time.Hour})

	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	err := handler(ctx, notificationEmailEvent(t, uuid.New(), NotificationTypeEpisodePublished, nil))
	if err == nil || IsPermanent(err) || errors.Is(err, ErrResume) {
		t.Fatalf("handler err = %v, want a retriable failure that is not ErrResume", err)
	}
	if want := []string{"a@example.test"}; !slices.Equal(mailer.attempted, want) {
		t.Fatalf("mailed %v, want %v", mailer.attempted, want)
	}
}
