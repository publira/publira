package outbox_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/secretcrypto"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/testutil"
)

// recordingMailer keeps every mail it was handed, so a test can say who heard
// about a contact message and what they were told. failFor, when set, answers
// for one recipient before fail does.
type recordingMailer struct {
	mu      sync.Mutex
	sent    []sentMail
	fail    error
	failFor func(recipient string) error
}

type sentMail struct {
	recipient string
	email     internalsmtp.RenderedEmail
}

func (m *recordingMailer) SendRenderedEmail(_ context.Context, _ emailsettings.SMTPSettings, recipient string, email internalsmtp.RenderedEmail) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.failFor != nil {
		if err := m.failFor(recipient); err != nil {
			return err
		}
	}
	if m.fail != nil {
		return m.fail
	}
	m.sent = append(m.sent, sentMail{recipient: recipient, email: email})
	return nil
}

func (m *recordingMailer) NewSession(settings emailsettings.SMTPSettings) internalsmtp.Session {
	return outbox.MailerSession{Mailer: m, Settings: settings}
}

func (m *recordingMailer) recipients() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	addresses := make([]string, 0, len(m.sent))
	for _, mail := range m.sent {
		addresses = append(addresses, mail.recipient)
	}
	sort.Strings(addresses)
	return addresses
}

// contactMessageEnv is a tenant with SMTP configured and one stored message, in
// the shape the staff mail handler reads them back. Beside it stands another
// tenant with an active tenant admin, whom every test's list of recipients
// leaves out: the tenant is the one thing that keeps their inbox apart.
type contactMessageEnv struct {
	pg            *testutil.PostgresEnv
	queries       *dbmodels.Queries
	encryptor     secretcrypto.SecretManager
	tenantID      uuid.UUID
	otherTenantID uuid.UUID
	messageID     uuid.UUID
}

func newContactMessageEnv(t *testing.T, ctx context.Context, tenantPublicID, domain string, message dbmodels.CreateContactMessageParams) contactMessageEnv {
	t.Helper()

	pg := testutil.StartPostgres(t)
	pg.Reset(t)
	return newContactMessageEnvOn(t, ctx, pg, tenantPublicID, domain, message)
}

// newContactMessageEnvOn seeds the same tenants and message on pg, for a test
// that runs in parallel on a database of its own.
func newContactMessageEnvOn(t *testing.T, ctx context.Context, pg *testutil.PostgresEnv, tenantPublicID, domain string, message dbmodels.CreateContactMessageParams) contactMessageEnv {
	t.Helper()

	tenant := pg.SeedTenant(t, tenantPublicID, domain, "Aoto Press")
	other := pg.SeedTenant(t, tenantPublicID+"X", "other-"+domain, "Other Press")
	pg.SeedTenantAdmin(t, other.ID, "OUTBOXOTH01", "admin@other-press.example.com", "Other Admin")
	queries := dbmodels.New(pg.DB)

	encryptor, err := secretcrypto.NewManager(map[string][]byte{"test": make([]byte, 32)}, "test")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	password, err := encryptor.EncryptString(secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword), "smtp-password")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	if _, err := queries.InsertPlatformSMTPConfig(ctx, dbmodels.InsertPlatformSMTPConfigParams{
		Host: "smtp.example.com", Port: 587, Username: "mailer", PasswordEncrypted: password,
		Encryption: "starttls", FromAddress: "no-reply@example.com",
	}); err != nil {
		t.Fatalf("InsertPlatformSMTPConfig: %v", err)
	}

	message.ID = uuid.Must(uuid.NewV7())
	message.TenantID = tenant.ID
	stored, err := queries.CreateContactMessage(ctx, message)
	if err != nil {
		t.Fatalf("CreateContactMessage: %v", err)
	}
	return contactMessageEnv{pg: pg, queries: queries, encryptor: encryptor, tenantID: tenant.ID, otherTenantID: other.ID, messageID: stored.ID}
}

// enqueue stores the message's staff mail as a pending event, for a worker to
// claim.
func (e contactMessageEnv) enqueue(t *testing.T) dbmodels.OutboxEvent {
	t.Helper()

	return e.insertStaffEmail(t, outbox.ContactMessageStaffEmailPayload{
		TenantID:  e.tenantID.String(),
		MessageID: e.messageID.String(),
	}, outbox.ContactMessageStaffEmailIdempotencyKey(e.messageID))
}

// event is the message's staff mail as a run of the handler holds it: claimed,
// so the handler can record its progress on it.
func (e contactMessageEnv) event(t *testing.T) dbmodels.OutboxEvent {
	t.Helper()
	return e.claim(t, e.enqueue(t))
}

func (e contactMessageEnv) insertStaffEmail(t *testing.T, payload outbox.ContactMessageStaffEmailPayload, idempotencyKey string) dbmodels.OutboxEvent {
	t.Helper()

	encoded, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	event, err := e.queries.InsertOutboxEvent(t.Context(), dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: e.tenantID, Valid: true},
		EventType:      outbox.EventTypeContactMessageStaffEmail,
		Payload:        encoded,
		IdempotencyKey: idempotencyKey,
		AvailableAt:    time.Now().Add(-time.Second),
	})
	if err != nil {
		t.Fatalf("InsertOutboxEvent: %v", err)
	}
	return event
}

// claim marks event processing, as the worker does before it runs a handler.
func (e contactMessageEnv) claim(t *testing.T, event dbmodels.OutboxEvent) dbmodels.OutboxEvent {
	t.Helper()

	if _, err := e.pg.DB.ExecContext(t.Context(), `UPDATE outbox_events SET status = 'processing' WHERE id = $1`, event.ID); err != nil {
		t.Fatalf("claim the event: %v", err)
	}
	claimed, err := e.queries.GetOutboxEvent(t.Context(), event.ID)
	if err != nil {
		t.Fatalf("GetOutboxEvent: %v", err)
	}
	return claimed
}

// worker drains the message's staff mail the way the worker process does.
func (e contactMessageEnv) worker(t *testing.T, mailer internalsmtp.RenderedSender) *outbox.Worker {
	t.Helper()

	handlers := outbox.NewRegistry()
	handlers.RegisterMessage(outbox.EventTypeContactMessageStaffEmail, e.handler(mailer))
	return startTestWorker(t, e.pg.DB, outbox.Config{Handlers: handlers})
}

func (e contactMessageEnv) handler(mailer internalsmtp.RenderedSender) outbox.Handler {
	// No renderer: the plain-text alternative is composed from the catalogs, so
	// what the mail says is this package's own and testable without one.
	return outbox.NewContactMessageStaffEmailHandler(outbox.HandlerConfig{
		DB: e.pg.DB, Encryptor: e.encryptor, Mailer: mailer,
	})
}

func TestDBContactMessageStaffEmailReachesEveryActiveTenantAdmin(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newContactMessageEnv(t, ctx, "OUTBOXCT001", "outbox-contact1.example.com", dbmodels.CreateContactMessageParams{
		PublicID:     "CONTACTMSG01",
		ReplyToEmail: "reader@example.test",
		Subject:      sql.NullString{String: "Wrong date of birth", Valid: true},
		Body:         "The date of birth on my account is wrong.\nCould you correct it?",
	})
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF01", "first@aoto.example.com", "First")
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF02", "second@aoto.example.com", "Second")
	// A reader of the same tenant holds no staff role and hears nothing.
	env.pg.SeedEndUser(t, env.tenantID, "OUTBOXRDR01", "reader@aoto.example.com", "Reader")
	// An editor and an auditor cannot open the inbox, so they are not mailed a
	// message they could neither read in the console nor answer.
	env.pg.SeedTenantUser(t, env.tenantID, "OUTBOXEDT01", "editor@aoto.example.com", "Editor", "tenant_editor")
	env.pg.SeedTenantUser(t, env.tenantID, "OUTBOXAUD01", "auditor@aoto.example.com", "Auditor", "tenant_auditor")
	// A tenant admin that was deactivated cannot sign in to work the message,
	// so it is not one of the people told about it either.
	suspended := env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF03", "gone@aoto.example.com", "Gone")
	if _, err := env.pg.DB.ExecContext(ctx, `UPDATE users SET status = 'suspended' WHERE id = $1`, suspended.ID); err != nil {
		t.Fatalf("suspend the staff account: %v", err)
	}

	mailer := &recordingMailer{}
	if err := env.handler(mailer)(ctx, env.event(t)); err != nil {
		t.Fatalf("contact message staff email handler: %v", err)
	}

	got := mailer.recipients()
	want := []string{"first@aoto.example.com", "second@aoto.example.com"}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("mailed %v, want %v", got, want)
	}

	sent := mailer.sent[0].email
	if !strings.Contains(sent.Subject, "Aoto Press") {
		t.Errorf("subject = %q", sent.Subject)
	}
	for _, fragment := range []string{
		"reader@example.test",
		"Wrong date of birth",
		"Could you correct it?",
	} {
		if !strings.Contains(sent.Text, fragment) {
			t.Errorf("the mail does not carry %q:\n%s", fragment, sent.Text)
		}
	}
}

// countingRenderer counts the mails it renders.
type countingRenderer struct{ calls int }

func (r *countingRenderer) Render(context.Context, emailrenderer.Request) (emailrenderer.Email, error) {
	r.calls++
	return emailrenderer.Email{HTML: "<p>A reader wrote in</p>"}, nil
}

// Every admin gets the same mail, so it is rendered once and sent to all of
// them over one connection.
func TestDBContactMessageStaffEmailRendersOnceAndSendsOverOneConnection(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newContactMessageEnvOn(t, ctx, testutil.StartIsolatedPostgres(t), "OUTBOXCT020", "outbox-contact20.example.com", dbmodels.CreateContactMessageParams{
		PublicID:     "CONTACTMSG20",
		ReplyToEmail: "reader@example.test",
		Body:         "A question.",
	})
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF20", "first@aoto.example.com", "First")
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF21", "second@aoto.example.com", "Second")
	server := testutil.StartSMTPServer(t)
	if _, err := env.pg.DB.ExecContext(ctx, `UPDATE platform_smtp_config SET host = $1, port = $2`, server.Host, server.Port); err != nil {
		t.Fatalf("point the SMTP settings at the test server: %v", err)
	}

	renderer := &countingRenderer{}
	handler := outbox.NewContactMessageStaffEmailHandler(outbox.HandlerConfig{
		DB: env.pg.DB, Encryptor: env.encryptor, Mailer: internalsmtp.NewClient(), Renderer: renderer,
	})
	if err := handler(ctx, env.event(t)); err != nil {
		t.Fatalf("contact message staff email handler: %v", err)
	}
	if messages := len(server.Messages()); messages != 2 {
		t.Fatalf("messages = %d, want one for each admin", messages)
	}
	if connections := server.Connections(); renderer.calls != 1 || connections != 1 {
		t.Fatalf("renders = %d, connections = %d, want 1 of each", renderer.calls, connections)
	}
}

// A subject holding a line break is quoted on one line, the way the template
// that draws the same mail requires it.
func TestDBContactMessageStaffEmailPutsAMultiLineSubjectOnOneLine(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newContactMessageEnv(t, ctx, "OUTBOXCT005", "outbox-contact5.example.com", dbmodels.CreateContactMessageParams{
		PublicID:     "CONTACTMSG05",
		ReplyToEmail: "reader@example.test",
		Subject:      sql.NullString{String: "Wrong date\nof birth", Valid: true},
		Body:         "A question.",
	})
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF06", "staff@aoto.example.com", "Staff")

	mailer := &recordingMailer{}
	if err := env.handler(mailer)(ctx, env.event(t)); err != nil {
		t.Fatalf("contact message staff email handler: %v", err)
	}
	if text := mailer.sent[0].email.Text; !strings.Contains(text, "Wrong date of birth") {
		t.Errorf("the mail does not carry the subject on one line:\n%s", text)
	}
}

// A tenant with no active tenant admin has nobody to tell, even when it has
// editors and auditors, and a retry would find the same empty list. The
// message itself is stored and waiting.
func TestDBContactMessageStaffEmailCompletesWithNobodyToTell(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newContactMessageEnv(t, ctx, "OUTBOXCT002", "outbox-contact2.example.com", dbmodels.CreateContactMessageParams{
		PublicID:     "CONTACTMSG02",
		ReplyToEmail: "reader@example.test",
		Body:         "Is anybody there?",
	})
	env.pg.SeedTenantUser(t, env.tenantID, "OUTBOXEDT02", "editor@aoto.example.com", "Editor", "tenant_editor")
	env.pg.SeedTenantUser(t, env.tenantID, "OUTBOXAUD02", "auditor@aoto.example.com", "Auditor", "tenant_auditor")

	mailer := &recordingMailer{}
	if err := env.handler(mailer)(ctx, env.event(t)); err != nil {
		t.Fatalf("contact message staff email handler: %v", err)
	}
	if len(mailer.sent) != 0 {
		t.Fatalf("mailed %v on a tenant with no tenant admin", mailer.recipients())
	}
}

// A mail server that is down is an attempt to repeat, not a message to drop:
// the failure has to reach the worker so the event is retried.
func TestDBContactMessageStaffEmailRetriesAFailedSend(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newContactMessageEnv(t, ctx, "OUTBOXCT003", "outbox-contact3.example.com", dbmodels.CreateContactMessageParams{
		PublicID:     "CONTACTMSG03",
		ReplyToEmail: "reader@example.test",
		Body:         "A question.",
	})
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF04", "staff@aoto.example.com", "Staff")

	err := env.handler(&recordingMailer{fail: errors.New("smtp unavailable")})(ctx, env.event(t))
	if err == nil {
		t.Fatal("a failed send completed the event")
	}
	if outbox.IsPermanent(err) {
		t.Fatalf("a failed send is permanent: %v", err)
	}
}

// The event row names the tenant it belongs to, so a payload naming another
// is a row written around the producer. Following the payload would mail the
// other tenant's admins about their message under this tenant's event, so the
// event fails for good and nobody is mailed.
func TestDBContactMessageStaffEmailRefusesAPayloadNamingAnotherTenant(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newContactMessageEnvOn(t, ctx, testutil.StartIsolatedPostgres(t), "OUTBOXCT008", "outbox-contact8.example.com", dbmodels.CreateContactMessageParams{
		PublicID:     "CONTACTMSG08",
		ReplyToEmail: "reader@example.test",
		Body:         "A question.",
	})
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF13", "staff@aoto.example.com", "Staff")
	otherMessage, err := env.queries.CreateContactMessage(ctx, dbmodels.CreateContactMessageParams{
		ID:           uuid.Must(uuid.NewV7()),
		TenantID:     env.otherTenantID,
		PublicID:     "CONTACTMSG09",
		ReplyToEmail: "reader@other-press.example.com",
		Body:         "A question for the other press.",
	})
	if err != nil {
		t.Fatalf("CreateContactMessage: %v", err)
	}
	payload, err := json.Marshal(outbox.ContactMessageStaffEmailPayload{
		TenantID:  env.otherTenantID.String(),
		MessageID: otherMessage.ID.String(),
	})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	// The table refuses to store this row, so the event is built the way the
	// handler would be handed one.
	event := dbmodels.OutboxEvent{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: env.tenantID, Valid: true},
		EventType:      outbox.EventTypeContactMessageStaffEmail,
		Payload:        payload,
		IdempotencyKey: outbox.ContactMessageStaffEmailIdempotencyKey(otherMessage.ID),
	}

	mailer := &recordingMailer{}
	err = env.handler(mailer)(ctx, event)
	if !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent one", err)
	}
	if got := mailer.recipients(); len(got) != 0 {
		t.Fatalf("mailed %v, want nobody", got)
	}
}

// A message deleted between the submission and the send has nothing left to
// announce. That is ordinary operation, not a failure for an operator to look
// into, so the event is done with a warning rather than dead.
func TestDBContactMessageStaffEmailDropsAMessageThatIsGone(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newContactMessageEnv(t, ctx, "OUTBOXCT004", "outbox-contact4.example.com", dbmodels.CreateContactMessageParams{
		PublicID:     "CONTACTMSG04",
		ReplyToEmail: "reader@example.test",
		Body:         "A question.",
	})
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF05", "staff@aoto.example.com", "Staff")
	if _, err := env.pg.DB.ExecContext(ctx, `DELETE FROM contact_messages WHERE id = $1`, env.messageID); err != nil {
		t.Fatalf("delete the contact message: %v", err)
	}

	mailer := &recordingMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewContactMessageStaffEmailHandler(outbox.HandlerConfig{
		DB: env.pg.DB, Encryptor: env.encryptor, Logger: logger, Mailer: mailer,
	})
	event := env.event(t)
	if err := handler(ctx, event); err != nil {
		t.Fatalf("contact message staff email handler: %v", err)
	}
	if got := mailer.recipients(); len(got) != 0 {
		t.Fatalf("mailed %v, want nobody", got)
	}
	assertDropLog(t, logs, event, env.messageID.String(), "contact_message_not_found")
}

// An admin whose address the mail server refuses for good is passed over: the
// admins before it and after it are each mailed once, the refused address is
// asked about once, and the event is done rather than dead.
func TestDBContactMessageStaffEmailPassesOverAnAdminRefusedForGood(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newContactMessageEnv(t, ctx, "OUTBOXCT006", "outbox-contact6.example.com", dbmodels.CreateContactMessageParams{
		PublicID:     "CONTACTMSG06",
		ReplyToEmail: "reader@example.test",
		Body:         "A question.",
	})
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF07", "first@aoto.example.com", "First")
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF08", "second@aoto.example.com", "Second")
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF09", "third@aoto.example.com", "Third")

	refusals := 0
	mailer := &recordingMailer{failFor: func(recipient string) error {
		if recipient != "second@aoto.example.com" {
			return nil
		}
		refusals++
		return &internalsmtp.RecipientRefusedError{Code: 550, Err: errors.New("550 5.1.1 mailbox unavailable")}
	}}
	worker := env.worker(t, mailer)
	event := env.enqueue(t)

	got := waitStatus(t, ctx, env.queries, event.ID, outbox.StatusDone)
	if got.Attempts != 0 {
		t.Fatalf("attempts = %d, want 0", got.Attempts)
	}
	if want := []string{"first@aoto.example.com", "third@aoto.example.com"}; !slices.Equal(mailer.recipients(), want) {
		t.Fatalf("mailed %v, want %v", mailer.recipients(), want)
	}
	mailer.mu.Lock()
	defer mailer.mu.Unlock()
	if refusals != 1 {
		t.Fatalf("the refused address was asked about %d times, want 1", refusals)
	}
	if n := worker.Metrics().Dead.Load(); n != 0 {
		t.Fatalf("dead metric = %d, want 0", n)
	}
}

// A send that fails for one admin fails the event once the others are mailed,
// and the retry mails only that admin: nobody hears about the message twice.
func TestDBContactMessageStaffEmailRetryMailsOnlyTheAdminsItFailed(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	env := newContactMessageEnv(t, ctx, "OUTBOXCT007", "outbox-contact7.example.com", dbmodels.CreateContactMessageParams{
		PublicID:     "CONTACTMSG07",
		ReplyToEmail: "reader@example.test",
		Body:         "A question.",
	})
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF10", "first@aoto.example.com", "First")
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF11", "second@aoto.example.com", "Second")
	env.pg.SeedTenantAdmin(t, env.tenantID, "OUTBOXSTF12", "third@aoto.example.com", "Third")

	failed := false
	mailer := &recordingMailer{failFor: func(recipient string) error {
		if recipient != "second@aoto.example.com" || failed {
			return nil
		}
		failed = true
		return &internalsmtp.RecipientRefusedError{Code: 452, Err: errors.New("452 4.2.2 mailbox full")}
	}}
	env.worker(t, mailer)
	event := env.enqueue(t)

	got := waitStatus(t, ctx, env.queries, event.ID, outbox.StatusDone)
	if got.Attempts != 1 {
		t.Fatalf("attempts = %d, want 1", got.Attempts)
	}
	want := []string{"first@aoto.example.com", "second@aoto.example.com", "third@aoto.example.com"}
	if !slices.Equal(mailer.recipients(), want) {
		t.Fatalf("mailed %v, want each of %v once", mailer.recipients(), want)
	}
}
