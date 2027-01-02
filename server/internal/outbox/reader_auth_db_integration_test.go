package outbox_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/mfaflow"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/secretcrypto"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/testutil"
)

// recordingReaderMailer keeps what the handler asked to be delivered, which is
// the only place a test can see the recipient the stored rows decided on.
type recordingReaderMailer struct {
	internalsmtp.RenderedSender
	recipients []string
	emails     []internalsmtp.RenderedEmail
	failure    error
}

func (m *recordingReaderMailer) SendRenderedEmail(
	_ context.Context,
	_ emailsettings.SMTPSettings,
	recipient string,
	email internalsmtp.RenderedEmail,
) error {
	if m.failure != nil {
		return m.failure
	}
	m.recipients = append(m.recipients, recipient)
	m.emails = append(m.emails, email)
	return nil
}

type recordingReaderRenderer struct{ requests []emailrenderer.Request }

func (r *recordingReaderRenderer) Render(_ context.Context, request emailrenderer.Request) (emailrenderer.Email, error) {
	r.requests = append(r.requests, request)
	return emailrenderer.Email{HTML: "<p>Reader</p>"}, nil
}

// newReaderEmailEnv seeds a tenant with somewhere to send through, which is what
// every reader auth mail needs before its own row is looked at.
func newReaderEmailEnv(t *testing.T) (*testutil.PostgresEnv, testutil.Tenant, secretcrypto.SecretManager) {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newInvitationEncryptor(t)
	seedPlatformSMTPConfig(t, pg, encryptor)
	return pg, pg.SeedTenant(t, "READEROUT001", "reader-outbox.example.com", "Reader Outbox Tenant"), encryptor
}

func newReaderOutboxEvent(t *testing.T, tenantID uuid.UUID, eventType string, payload any, idempotencyKey string) dbmodels.OutboxEvent {
	t.Helper()

	body, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal %s payload: %v", eventType, err)
	}
	return dbmodels.OutboxEvent{
		ID:             uuid.Must(uuid.NewV7()),
		TenantID:       uuid.NullUUID{UUID: tenantID, Valid: true},
		EventType:      eventType,
		Payload:        body,
		IdempotencyKey: idempotencyKey,
		Status:         outbox.StatusPending,
		AvailableAt:    time.Now(),
	}
}

func seedReaderVerificationToken(
	t *testing.T,
	pg *testutil.PostgresEnv,
	tenantID, userID uuid.UUID,
	token string,
	expiresAt time.Time,
) uuid.UUID {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tokenID := uuid.Must(uuid.NewV7())
	if _, err := dbmodels.New(pg.DB).CreateUserEmailVerificationToken(ctx, dbmodels.CreateUserEmailVerificationTokenParams{
		ID:        tokenID,
		TenantID:  tenantID,
		UserID:    userID,
		TokenHash: auth.HashToken(token),
		ExpiresAt: expiresAt,
	}); err != nil {
		t.Fatalf("CreateUserEmailVerificationToken: %v", err)
	}
	return tokenID
}

func seedReaderPasswordResetToken(
	t *testing.T,
	pg *testutil.PostgresEnv,
	tenantID, userID uuid.UUID,
	token string,
	expiresAt time.Time,
) uuid.UUID {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tokenID := uuid.Must(uuid.NewV7())
	if _, err := dbmodels.New(pg.DB).CreateUserPasswordResetToken(ctx, dbmodels.CreateUserPasswordResetTokenParams{
		ID:        tokenID,
		TenantID:  tenantID,
		UserID:    userID,
		TokenHash: auth.HashToken(token),
		ExpiresAt: expiresAt,
	}); err != nil {
		t.Fatalf("CreateUserPasswordResetToken: %v", err)
	}
	return tokenID
}

func seedReaderEmailChangeToken(
	t *testing.T,
	pg *testutil.PostgresEnv,
	tenantID, userID uuid.UUID,
	currentEmail, newEmail, currentToken, newToken string,
) uuid.UUID {
	t.Helper()

	return seedReaderEmailChangeTokenExpiringAt(t, pg, tenantID, userID, currentEmail, newEmail, currentToken, newToken, time.Now().Add(time.Hour))
}

func seedReaderEmailChangeTokenExpiringAt(
	t *testing.T,
	pg *testutil.PostgresEnv,
	tenantID, userID uuid.UUID,
	currentEmail, newEmail, currentToken, newToken string,
	expiresAt time.Time,
) uuid.UUID {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tokenID := uuid.Must(uuid.NewV7())
	if _, err := dbmodels.New(pg.DB).CreateUserEmailChangeToken(ctx, dbmodels.CreateUserEmailChangeTokenParams{
		ID:                    tokenID,
		TenantID:              tenantID,
		UserID:                userID,
		CurrentEmail:          currentEmail,
		NewEmail:              newEmail,
		CurrentEmailTokenHash: auth.HashToken(currentToken),
		NewEmailTokenHash:     auth.HashToken(newToken),
		ExpiresAt:             expiresAt,
	}); err != nil {
		t.Fatalf("CreateUserEmailChangeToken: %v", err)
	}
	return tokenID
}

func TestDBReaderEmailVerificationEmailRendersTheStoredSignup(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedUnverifiedEndUser(t, tenant.ID, "READEROUTB01", "reader@example.com", "Reader")
	tokenID := seedReaderVerificationToken(t, pg, tenant.ID, reader.ID, "verify-token", time.Now().Add(time.Hour))

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderEmailVerificationEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderEmailVerificationEmail,
		outbox.ReaderEmailVerificationEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "verify-token"},
		"reader_email_verification_email:"+tokenID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "reader_email_verification" {
		t.Fatalf("template = %q, want reader_email_verification", request.Template)
	}
	if request.Locale != tenant.DefaultLocale {
		t.Fatalf("locale = %q, want the tenant's %q", request.Locale, tenant.DefaultLocale)
	}
	if url, _ := request.Data["verify_url"].(string); url != "https://"+tenant.Domain+"/verify?token=verify-token" {
		t.Fatalf("verify_url = %v", request.Data["verify_url"])
	}
	if request.Data["tenant_name"] != tenant.Name {
		t.Fatalf("tenant_name = %v, want %q", request.Data["tenant_name"], tenant.Name)
	}
	if _, ok := request.Data["expires_at"].(string); !ok {
		t.Fatalf("expires_at = %v, want an RFC3339 string", request.Data["expires_at"])
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != reader.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, reader.Email)
	}
	if mailer.emails[0].HTML == "" || mailer.emails[0].Text == "" {
		t.Fatalf("delivered email = %+v, want both alternatives", mailer.emails[0])
	}
}

// The link uses the configured scheme and the tenant's stored host.
func TestDBReaderEmailVerificationEmailLinksTheDeploymentOrigin(t *testing.T) {
	t.Parallel()

	pg, _, encryptor := newReaderEmailEnv(t)
	tenant := pg.SeedTenant(t, "READEROUT016", "reader-outbox.example.com:3180", "Reader Outbox Tenant")
	reader := pg.SeedUnverifiedEndUser(t, tenant.ID, "READEROUTB16", "reader@example.com", "Reader")
	tokenID := seedReaderVerificationToken(t, pg, tenant.ID, reader.ID, "verify-token", time.Now().Add(time.Hour))

	renderer := &recordingReaderRenderer{}
	handler := outbox.NewReaderEmailVerificationEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: &recordingReaderMailer{}, Renderer: renderer,
		TenantURLScheme: tenantorigin.HTTP,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderEmailVerificationEmail,
		outbox.ReaderEmailVerificationEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "verify-token"},
		"reader_email_verification_email:"+tokenID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	if url, _ := renderer.requests[0].Data["verify_url"].(string); url != "http://"+tenant.Domain+"/verify?token=verify-token" {
		t.Fatalf("verify_url = %v", renderer.requests[0].Data["verify_url"])
	}
}

// A worker configured with no renderer is a deployment that runs none: the
// handler delivers the text it composed and reports success, so the event ends
// done rather than spending attempts until it dead-letters.
func TestDBReaderEmailVerificationEmailDeliversWithoutARenderer(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedUnverifiedEndUser(t, tenant.ID, "READEROUTB01", "reader@example.com", "Reader")
	tokenID := seedReaderVerificationToken(t, pg, tenant.ID, reader.ID, "verify-token", time.Now().Add(time.Hour))

	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderEmailVerificationEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderEmailVerificationEmail,
		outbox.ReaderEmailVerificationEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "verify-token"},
		"reader_email_verification_email:"+tokenID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(mailer.emails) != 1 {
		t.Fatalf("delivered %d emails, want 1", len(mailer.emails))
	}
	if mailer.emails[0].HTML != "" {
		t.Errorf("html = %q, want none", mailer.emails[0].HTML)
	}
	if mailer.emails[0].Subject == "" || mailer.emails[0].Text == "" {
		t.Errorf("delivered email = %+v, want a subject and a text body", mailer.emails[0])
	}
}

// A tenant locale no catalog covers will not start rendering after a retry, so
// the event fails permanently instead of looping.
func TestDBReaderEmailVerificationEmailFailsPermanentlyOnAnUnusableLocale(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	setTenantDefaultLocale(t, pg, tenant.ID, "fr")
	reader := pg.SeedUnverifiedEndUser(t, tenant.ID, "READEROUTB03", "reader@example.com", "Reader")
	tokenID := seedReaderVerificationToken(t, pg, tenant.ID, reader.ID, "verify-token", time.Now().Add(time.Hour))

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderEmailVerificationEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderEmailVerificationEmail,
		outbox.ReaderEmailVerificationEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "verify-token"},
		"reader_email_verification_email:"+tokenID.String())

	err := handler(context.Background(), event)
	if err == nil {
		t.Fatal("handler returned no error for a tenant locale no catalog covers")
	}
	if !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent failure", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
}

// A worker started without encryption keys has no manager to decrypt the stored
// SMTP password with. That has to surface as a retriable failure — an operator
// restarting the process with the keys makes the event deliverable — rather than
// as a panic from a nil manager reaching the decryption path.
func TestDBReaderEmailVerificationEmailRetriesWithoutASecretManager(t *testing.T) {
	t.Parallel()

	pg, tenant, _ := newReaderEmailEnv(t)
	reader := pg.SeedUnverifiedEndUser(t, tenant.ID, "READEROUTB04", "reader@example.com", "Reader")
	tokenID := seedReaderVerificationToken(t, pg, tenant.ID, reader.ID, "verify-token", time.Now().Add(time.Hour))

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderEmailVerificationEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: nil, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderEmailVerificationEmail,
		outbox.ReaderEmailVerificationEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "verify-token"},
		"reader_email_verification_email:"+tokenID.String())

	err := handler(context.Background(), event)
	if err == nil {
		t.Fatal("handler returned no error without a secret manager")
	}
	if outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a retriable failure", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
}

// An SMTP outage is a condition that clears on its own, so a delivery failure
// leaves the event pending rather than burning the reader's only link.
func TestDBReaderEmailVerificationEmailRetriesWhenDeliveryFails(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedUnverifiedEndUser(t, tenant.ID, "READEROUTB12", "reader@example.com", "Reader")
	tokenID := seedReaderVerificationToken(t, pg, tenant.ID, reader.ID, "verify-token", time.Now().Add(time.Hour))

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{failure: errors.New("smtp is unreachable")}
	handler := outbox.NewReaderEmailVerificationEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderEmailVerificationEmail,
		outbox.ReaderEmailVerificationEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "verify-token"},
		"reader_email_verification_email:"+tokenID.String())

	err := handler(context.Background(), event)
	if err == nil {
		t.Fatal("handler returned no error for a mailer that refused the message")
	}
	if outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a retriable failure", err)
	}
}

// One tenant's event must never reach another tenant's rows, so a payload whose
// tenant disagrees with the event's column is refused outright.
func TestDBReaderEmailVerificationEmailRejectsAMismatchedTenant(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedUnverifiedEndUser(t, tenant.ID, "READEROUTB05", "reader@example.com", "Reader")
	tokenID := seedReaderVerificationToken(t, pg, tenant.ID, reader.ID, "verify-token", time.Now().Add(time.Hour))

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderEmailVerificationEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderEmailVerificationEmail,
		outbox.ReaderEmailVerificationEmailPayload{
			TenantID: uuid.Must(uuid.NewV7()).String(),
			TokenID:  tokenID.String(),
			Token:    "verify-token",
		},
		"reader_email_verification_email:"+tokenID.String())

	err := handler(context.Background(), event)
	if err == nil {
		t.Fatal("handler returned no error for a payload naming another tenant")
	}
	if !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent failure", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
}

// Both sides of a change confirm, and the token decides which side a given
// event addresses.
func TestDBReaderEmailChangeConfirmationEmailAddressesTheSideItsTokenBelongsTo(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB06", "reader@example.com", "Reader")
	tokenID := seedReaderEmailChangeToken(t, pg, tenant.ID, reader.ID,
		"reader@example.com", "moved@example.com", "current-token", "new-token")

	cases := []struct {
		name          string
		token         string
		wantRecipient string
		wantKind      string
	}{
		{name: "current address", token: "current-token", wantRecipient: "reader@example.com", wantKind: "current_email"},
		{name: "new address", token: "new-token", wantRecipient: "moved@example.com", wantKind: "new_email"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			renderer := &recordingReaderRenderer{}
			mailer := &recordingReaderMailer{}
			handler := outbox.NewReaderEmailChangeConfirmationEmailHandler(outbox.HandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
			})
			event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderEmailChangeConfirmationEmail,
				outbox.ReaderEmailChangeConfirmationEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: tc.token},
				"reader_email_change_confirmation_email:"+tokenID.String()+":"+tc.wantKind)

			if err := handler(context.Background(), event); err != nil {
				t.Fatalf("handler: %v", err)
			}
			if len(renderer.requests) != 1 {
				t.Fatalf("render requests = %d, want 1", len(renderer.requests))
			}
			request := renderer.requests[0]
			if request.Template != "reader_email_change_confirmation" {
				t.Fatalf("template = %q", request.Template)
			}
			if kind, _ := request.Data["recipient_kind"].(string); kind != tc.wantKind {
				t.Fatalf("recipient_kind = %v, want %s", request.Data["recipient_kind"], tc.wantKind)
			}
			if url, _ := request.Data["confirm_url"].(string); url != "https://"+tenant.Domain+"/confirm-email?token="+tc.token {
				t.Fatalf("confirm_url = %v", request.Data["confirm_url"])
			}
			if request.Data["current_email"] != "reader@example.com" || request.Data["new_email"] != "moved@example.com" {
				t.Fatalf("addresses = %v / %v", request.Data["current_email"], request.Data["new_email"])
			}
			if len(mailer.recipients) != 1 || mailer.recipients[0] != tc.wantRecipient {
				t.Fatalf("recipients = %v, want [%s]", mailer.recipients, tc.wantRecipient)
			}
		})
	}
}

// A second request deletes the pending rows, so the mail for the first one has
// nothing left to invite anyone to confirm.
func TestDBReaderEmailChangeConfirmationEmailSkipsASupersededRequest(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB07", "reader@example.com", "Reader")
	tokenID := seedReaderEmailChangeToken(t, pg, tenant.ID, reader.ID,
		"reader@example.com", "moved@example.com", "stale-current", "stale-new")

	ctx := context.Background()
	if err := dbmodels.New(pg.DB).DeleteUserEmailChangeTokensByUserID(ctx, dbmodels.DeleteUserEmailChangeTokensByUserIDParams{TenantID: tenant.ID, UserID: reader.ID}); err != nil {
		t.Fatalf("DeleteUserEmailChangeTokensByUserID: %v", err)
	}

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderEmailChangeConfirmationEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderEmailChangeConfirmationEmail,
		outbox.ReaderEmailChangeConfirmationEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "stale-current"},
		"reader_email_change_confirmation_email:"+tokenID.String()+":current_email")

	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
}

func TestDBReaderEmailChangedNoticeEmailGoesToThePreviousAddress(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB08", "reader@example.com", "Reader")
	tokenID := seedReaderEmailChangeToken(t, pg, tenant.ID, reader.ID,
		"reader@example.com", "moved@example.com", "current-token", "new-token")

	ctx := context.Background()
	if err := dbmodels.New(pg.DB).MarkUserEmailChangeCompleted(ctx, dbmodels.MarkUserEmailChangeCompletedParams{TenantID: tenant.ID, ID: tokenID}); err != nil {
		t.Fatalf("MarkUserEmailChangeCompleted: %v", err)
	}

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderEmailChangedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderEmailChangedNoticeEmail,
		outbox.ReaderEmailChangedNoticeEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String()},
		"reader_email_changed_notice_email:"+tokenID.String())

	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "reader_email_changed_notice" {
		t.Fatalf("template = %q", request.Template)
	}
	if request.Data["previous_email"] != "reader@example.com" || request.Data["new_email"] != "moved@example.com" {
		t.Fatalf("addresses = %v / %v", request.Data["previous_email"], request.Data["new_email"])
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != "reader@example.com" {
		t.Fatalf("recipients = %v, want [reader@example.com]", mailer.recipients)
	}
}

// The notice is written in the transaction that completes the change, so a row
// that is not completed is not the request this event names.
func TestDBReaderEmailChangedNoticeEmailFailsPermanentlyOnAnIncompleteRequest(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB09", "reader@example.com", "Reader")
	tokenID := seedReaderEmailChangeToken(t, pg, tenant.ID, reader.ID,
		"reader@example.com", "moved@example.com", "current-token", "new-token")

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderEmailChangedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderEmailChangedNoticeEmail,
		outbox.ReaderEmailChangedNoticeEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String()},
		"reader_email_changed_notice_email:"+tokenID.String())

	err := handler(context.Background(), event)
	if err == nil {
		t.Fatal("handler returned no error for an incomplete change request")
	}
	if !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent failure", err)
	}
	if len(mailer.recipients) != 0 {
		t.Fatalf("sent %d, want none", len(mailer.recipients))
	}
}

// A change made by someone who got hold of the old password tells the account's
// owner nothing by itself, so the mail is the one report of it — and the reset
// form is the only link it carries, because whoever made the change already
// knows the new password.
func TestDBReaderPasswordChangedNoticeEmailGoesToTheAccountOwner(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB14", "reader@example.com", "Reader")

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderPasswordChangedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderPasswordChangedNoticeEmail,
		outbox.ReaderPasswordChangedNoticeEmailPayload{TenantID: tenant.ID.String(), UserID: reader.ID.String()},
		"reader_password_changed_notice_email:"+reader.ID.String()+":2")

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "reader_password_changed_notice" {
		t.Fatalf("template = %q, want reader_password_changed_notice", request.Template)
	}
	if url, _ := request.Data["reset_url"].(string); url != "https://"+tenant.Domain+"/reset-password" {
		t.Fatalf("reset_url = %v", request.Data["reset_url"])
	}
	if request.Data["email"] != reader.Email {
		t.Fatalf("email = %v, want %s", request.Data["email"], reader.Email)
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != reader.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, reader.Email)
	}
}

// The account is gone before the worker reaches the notice, so everything the
// mail says comes from the event. The attempt that fails is retried, the retry
// sends the one mail, and the event then lets go of the address.
func TestDBReaderAccountDeletedNoticeEmailIsSentOnceAfterTheAccountIsGone(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	setTenantDefaultLocale(t, pg, tenant.ID, "en")
	if _, err := pg.DB.ExecContext(ctx, `UPDATE tenants SET timezone = 'UTC' WHERE id = $1`, tenant.ID); err != nil {
		t.Fatalf("set the tenant's time zone: %v", err)
	}
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB40", "reader@example.com", "Reader")
	queries := dbmodels.New(pg.DB)
	account, err := queries.GetUserByID(ctx, dbmodels.GetUserByIDParams{TenantID: tenant.ID, ID: reader.ID})
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	if err := outbox.QueueReaderAccountDeletedNoticeEmail(ctx, queries, account, time.Date(2030, time.January, 15, 12, 0, 0, 0, time.UTC)); err != nil {
		t.Fatalf("QueueReaderAccountDeletedNoticeEmail: %v", err)
	}
	if err := queries.DeleteUserByID(ctx, dbmodels.DeleteUserByIDParams{TenantID: tenant.ID, ID: reader.ID}); err != nil {
		t.Fatalf("DeleteUserByID: %v", err)
	}
	var eventID uuid.UUID
	if err := pg.DB.QueryRowContext(ctx, `SELECT id FROM outbox_events WHERE event_type = $1`, outbox.EventTypeReaderAccountDeletedNoticeEmail).Scan(&eventID); err != nil {
		t.Fatalf("read the queued notice: %v", err)
	}

	mailer := &flakyMailer{}
	renderer := &recordingReaderRenderer{}
	handlers := outbox.NewRegistry()
	handlers.Register(outbox.EventTypeReaderAccountDeletedNoticeEmail, outbox.NewReaderAccountDeletedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	}))
	startTestWorker(t, pg.DB, outbox.Config{Handlers: handlers})
	done := waitStatus(t, ctx, queries, eventID, outbox.StatusDone)
	if done.Attempts != 1 {
		t.Errorf("attempts = %d, want the one failed attempt before the send", done.Attempts)
	}

	delivered := mailer.delivered()
	if len(delivered) != 1 {
		t.Fatalf("delivered %d mails, want 1", len(delivered))
	}
	if want := "Your account on " + tenant.Name + " was deleted"; delivered[0].Subject != want {
		t.Errorf("subject = %q, want %q", delivered[0].Subject, want)
	}
	if want := "Deleted at: Jan 15, 2030, 12:00 PM"; !strings.Contains(delivered[0].Text, want) {
		t.Errorf("text = %q, want it to contain %q", delivered[0].Text, want)
	}
	request := renderer.requests[len(renderer.requests)-1]
	if request.Template != "reader_account_deleted_notice" {
		t.Errorf("template = %q, want reader_account_deleted_notice", request.Template)
	}
	if url, _ := request.Data["contact_url"].(string); url != "https://"+tenant.Domain+"/contact" {
		t.Errorf("contact_url = %v", request.Data["contact_url"])
	}

	var kept map[string]string
	if err := json.Unmarshal(done.Payload, &kept); err != nil {
		t.Fatalf("decode the finished payload: %v", err)
	}
	if _, has := kept["email"]; has || kept["user_id"] != reader.ID.String() {
		t.Errorf("finished payload = %v, want the address gone and the rest kept", kept)
	}
}

func TestDBReaderAccountDeletedNoticeEmailGoesToTheAddressInTheEvent(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderAccountDeletedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: &recordingReaderRenderer{},
	})
	payload := outbox.ReaderAccountDeletedNoticeEmailPayload{
		TenantID:  tenant.ID.String(),
		UserID:    uuid.Must(uuid.NewV7()).String(),
		Email:     "gone@example.com",
		DeletedAt: "2030-01-15T12:00:00Z",
	}
	send := func(payload outbox.ReaderAccountDeletedNoticeEmailPayload) error {
		return handler(context.Background(), newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderAccountDeletedNoticeEmail, payload,
			"reader_account_deleted_notice_email:"+payload.UserID))
	}

	if err := send(payload); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != "gone@example.com" {
		t.Fatalf("recipients = %v, want [gone@example.com]", mailer.recipients)
	}

	unaddressed, undated := payload, payload
	unaddressed.Email = ""
	undated.DeletedAt = "yesterday"
	for name, malformed := range map[string]outbox.ReaderAccountDeletedNoticeEmailPayload{"no address": unaddressed, "no instant": undated} {
		if err := send(malformed); !outbox.IsPermanent(err) {
			t.Errorf("handler with %s = %v, want a permanent failure", name, err)
		}
	}
	if len(mailer.recipients) != 1 {
		t.Errorf("recipients = %v, want nobody mailed for a malformed payload", mailer.recipients)
	}
}

// The worker reads past RLS, so the account a payload names is looked up among
// the readers of the event's tenant, and another tenant's is one it does not
// have.
func TestDBReaderPasswordChangedNoticeEmailDropsAnAccountOfAnotherTenant(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	other := pg.SeedTenant(t, "READEROUT003", "other-password-outbox.example.com", "Other Password Outbox Tenant")
	stranger := pg.SeedEndUser(t, other.ID, "READEROUTB15", "stranger@example.com", "Stranger")

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderPasswordChangedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderPasswordChangedNoticeEmail,
		outbox.ReaderPasswordChangedNoticeEmailPayload{TenantID: tenant.ID.String(), UserID: stranger.ID.String()},
		"reader_password_changed_notice_email:"+stranger.ID.String()+":2")

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(mailer.recipients) != 0 {
		t.Fatalf("sent %d, want none", len(mailer.recipients))
	}
}

// A reader who deleted their account before the worker reached a notice about
// it has nobody left to tell, and the change request an address change left
// goes with the account. That is ordinary operation, so each event is done with
// one warning rather than dead.
func TestDBReaderNoticesSkipAnAccountThatIsGone(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	ctx := context.Background()
	deleteReader := func(t *testing.T, readerID uuid.UUID) {
		t.Helper()
		if _, err := pg.DB.ExecContext(ctx, `DELETE FROM users WHERE id = $1`, readerID); err != nil {
			t.Fatalf("delete the reader: %v", err)
		}
	}

	cases := map[string]func(t *testing.T) (handler func(outbox.HandlerConfig) outbox.Handler, event dbmodels.OutboxEvent, subjectID, reason string){
		"password changed notice": func(t *testing.T) (func(outbox.HandlerConfig) outbox.Handler, dbmodels.OutboxEvent, string, string) {
			reader := pg.SeedEndUser(t, tenant.ID, "READEROUTD01", "gone-password@example.com", "Reader")
			deleteReader(t, reader.ID)
			return outbox.NewReaderPasswordChangedNoticeEmailHandler,
				newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderPasswordChangedNoticeEmail,
					outbox.ReaderPasswordChangedNoticeEmailPayload{TenantID: tenant.ID.String(), UserID: reader.ID.String()},
					"reader_password_changed_notice_email:"+reader.ID.String()+":1"),
				reader.ID.String(), "user_not_found"
		},
		"sign-in method changed notice": func(t *testing.T) (func(outbox.HandlerConfig) outbox.Handler, dbmodels.OutboxEvent, string, string) {
			reader := pg.SeedEndUser(t, tenant.ID, "READEROUTD02", "gone-passkey@example.com", "Reader")
			deleteReader(t, reader.ID)
			return outbox.NewReaderSignInMethodChangedNoticeEmailHandler,
				newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderSignInMethodChangedNoticeEmail,
					outbox.ReaderSignInMethodChangedNoticeEmailPayload{
						TenantID: tenant.ID.String(), UserID: reader.ID.String(), Change: outbox.SignInMethodPasskeyAdded,
					},
					"reader_sign_in_method_changed_notice_email:"+uuid.Must(uuid.NewV7()).String()),
				reader.ID.String(), "user_not_found"
		},
		"mfa changed notice": func(t *testing.T) (func(outbox.HandlerConfig) outbox.Handler, dbmodels.OutboxEvent, string, string) {
			reader := pg.SeedEndUser(t, tenant.ID, "READEROUTD05", "gone-mfa@example.com", "Reader")
			deleteReader(t, reader.ID)
			return outbox.NewReaderMfaChangedNoticeEmailHandler,
				newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderMfaChangedNoticeEmail,
					outbox.NewReaderMfaChangedNoticeEmailPayload(tenant.ID, reader.ID, mfaflow.ChangeTotpEnabled, time.Now()),
					"reader_mfa_changed_notice_email:"+uuid.Must(uuid.NewV7()).String()),
				reader.ID.String(), "user_not_found"
		},
		"signup attempt notice": func(t *testing.T) (func(outbox.HandlerConfig) outbox.Handler, dbmodels.OutboxEvent, string, string) {
			reader := pg.SeedEndUser(t, tenant.ID, "READEROUTD03", "gone-signup@example.com", "Reader")
			deleteReader(t, reader.ID)
			return outbox.NewReaderSignupAttemptNoticeEmailHandler,
				newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderSignupAttemptNoticeEmail,
					outbox.ReaderSignupAttemptNoticeEmailPayload{TenantID: tenant.ID.String(), UserID: reader.ID.String()},
					"reader_signup_attempt_notice_email:"+uuid.Must(uuid.NewV7()).String()),
				reader.ID.String(), "user_not_found"
		},
		"email changed notice": func(t *testing.T) (func(outbox.HandlerConfig) outbox.Handler, dbmodels.OutboxEvent, string, string) {
			reader := pg.SeedEndUser(t, tenant.ID, "READEROUTD04", "gone-moved@example.com", "Reader")
			tokenID := seedReaderEmailChangeToken(t, pg, tenant.ID, reader.ID,
				"gone-moved@example.com", "gone-new@example.com", "gone-current-token", "gone-new-token")
			if err := dbmodels.New(pg.DB).MarkUserEmailChangeCompleted(ctx, dbmodels.MarkUserEmailChangeCompletedParams{TenantID: tenant.ID, ID: tokenID}); err != nil {
				t.Fatalf("MarkUserEmailChangeCompleted: %v", err)
			}
			deleteReader(t, reader.ID)
			return outbox.NewReaderEmailChangedNoticeEmailHandler,
				newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderEmailChangedNoticeEmail,
					outbox.ReaderEmailChangedNoticeEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String()},
					"reader_email_changed_notice_email:"+tokenID.String()),
				tokenID.String(), "token_not_found"
		},
	}
	for name, arrange := range cases {
		t.Run(name, func(t *testing.T) {
			newHandler, event, subjectID, reason := arrange(t)
			renderer := &recordingReaderRenderer{}
			mailer := &recordingReaderMailer{}
			logger, logs := newDropLogger(t)
			handler := newHandler(outbox.HandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer,
			})

			if err := handler(ctx, event); err != nil {
				t.Fatalf("handler: %v", err)
			}
			if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
				t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
			}
			assertDropLog(t, logs, event, subjectID, reason)
		})
	}
}

// A passkey added or a provider unlinked is reported to the account's address,
// with the storefront's security settings as the way to put it right, and a
// provider by its own name.
func TestDBReaderSignInMethodChangedNoticeEmailGoesToTheAccountOwner(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB40", "reader@example.com", "Reader")

	for _, testCase := range []struct {
		change, provider, wantProviderName string
	}{
		{change: outbox.SignInMethodPasskeyAdded},
		{change: outbox.SignInMethodPasskeyRemoved},
		{change: outbox.SignInMethodIdentityUnlinked, provider: "apple", wantProviderName: "Apple"},
		{change: outbox.SignInMethodIdentityUnlinked, provider: "microsoft", wantProviderName: "Microsoft"},
	} {
		t.Run(testCase.change, func(t *testing.T) {
			renderer := &recordingReaderRenderer{}
			mailer := &recordingReaderMailer{}
			handler := outbox.NewReaderSignInMethodChangedNoticeEmailHandler(outbox.HandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
			})
			event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderSignInMethodChangedNoticeEmail,
				outbox.ReaderSignInMethodChangedNoticeEmailPayload{
					TenantID: tenant.ID.String(), UserID: reader.ID.String(), Change: testCase.change, Provider: testCase.provider,
				},
				"reader_sign_in_method_changed_notice_email:"+testCase.change+":"+reader.ID.String())

			if err := handler(context.Background(), event); err != nil {
				t.Fatalf("handler: %v", err)
			}
			if len(renderer.requests) != 1 {
				t.Fatalf("render requests = %d, want 1", len(renderer.requests))
			}
			request := renderer.requests[0]
			if request.Template != "reader_sign_in_method_changed_notice" {
				t.Fatalf("template = %q, want reader_sign_in_method_changed_notice", request.Template)
			}
			if request.Data["change"] != testCase.change || request.Data["provider_name"] != testCase.wantProviderName {
				t.Fatalf("change, provider_name = %v, %v, want %s, %q", request.Data["change"], request.Data["provider_name"], testCase.change, testCase.wantProviderName)
			}
			if url, _ := request.Data["settings_url"].(string); url != "https://"+tenant.Domain+"/settings/security" {
				t.Fatalf("settings_url = %v", request.Data["settings_url"])
			}
			if len(mailer.recipients) != 1 || mailer.recipients[0] != reader.Email {
				t.Fatalf("recipients = %v, want [%s]", mailer.recipients, reader.Email)
			}
		})
	}
}

func TestDBReaderSignInMethodChangedNoticeEmailDefersUnknownValues(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB41", "reader@example.com", "Reader")

	for name, payload := range map[string]outbox.ReaderSignInMethodChangedNoticeEmailPayload{
		"an unknown change":   {UserID: reader.ID.String(), Change: "password_removed"},
		"an unknown provider": {UserID: reader.ID.String(), Change: outbox.SignInMethodIdentityUnlinked, Provider: "github"},
	} {
		t.Run(name, func(t *testing.T) {
			mailer := &recordingReaderMailer{}
			handler := outbox.NewReaderSignInMethodChangedNoticeEmailHandler(outbox.HandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: &recordingReaderRenderer{},
			})
			payload.TenantID = tenant.ID.String()
			event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderSignInMethodChangedNoticeEmail, payload,
				"reader_sign_in_method_changed_notice_email:"+name)

			err := handler(context.Background(), event)
			if !outbox.IsUnrecognized(err) || outbox.IsPermanent(err) {
				t.Fatalf("handler error = %v, want an unrecognized error", err)
			}
			if len(mailer.recipients) != 0 {
				t.Fatalf("sent %d, want none", len(mailer.recipients))
			}
		})
	}
}

// The account a payload names is looked up among the readers of the event's
// tenant, and another tenant's is one it does not have.
func TestDBReaderSignInMethodChangedNoticeEmailDropsAnAccountOfAnotherTenant(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	other := pg.SeedTenant(t, "READEROUT040", "other-sign-in-outbox.example.com", "Other Sign-in Outbox Tenant")
	stranger := pg.SeedEndUser(t, other.ID, "READEROUTB42", "stranger@example.com", "Stranger")

	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderSignInMethodChangedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: &recordingReaderRenderer{},
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderSignInMethodChangedNoticeEmail,
		outbox.ReaderSignInMethodChangedNoticeEmailPayload{TenantID: tenant.ID.String(), UserID: stranger.ID.String(), Change: outbox.SignInMethodPasskeyAdded},
		"reader_sign_in_method_changed_notice_email:another-tenant")

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(mailer.recipients) != 0 {
		t.Fatalf("sent %d, want none", len(mailer.recipients))
	}
}

// A change to a reader's second factor is reported to the account's address,
// with when it was made and the storefront's security settings.
func TestDBReaderMfaChangedNoticeEmailGoesToTheAccountOwner(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB50", "reader@example.com", "Reader")
	changedAt := time.Date(2030, 1, 15, 12, 0, 0, 0, time.UTC)

	for _, change := range []mfaflow.Change{
		mfaflow.ChangeTotpEnabled, mfaflow.ChangeTotpDisabled, mfaflow.ChangeRecoveryCodesRegenerated, mfaflow.ChangeRemovedByStaff,
	} {
		t.Run(string(change), func(t *testing.T) {
			renderer := &recordingReaderRenderer{}
			mailer := &recordingReaderMailer{}
			handler := outbox.NewReaderMfaChangedNoticeEmailHandler(outbox.HandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
			})
			event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderMfaChangedNoticeEmail,
				outbox.NewReaderMfaChangedNoticeEmailPayload(tenant.ID, reader.ID, change, changedAt),
				"reader_mfa_changed_notice_email:"+string(change))

			if err := handler(context.Background(), event); err != nil {
				t.Fatalf("handler: %v", err)
			}
			if len(renderer.requests) != 1 {
				t.Fatalf("render requests = %d, want 1", len(renderer.requests))
			}
			request := renderer.requests[0]
			if request.Template != "reader_mfa_changed_notice" {
				t.Fatalf("template = %q, want reader_mfa_changed_notice", request.Template)
			}
			if request.Data["change"] != string(change) || request.Data["changed_at"] != "2030-01-15T12:00:00Z" {
				t.Fatalf("change, changed_at = %v, %v, want %s at 2030-01-15T12:00:00Z", request.Data["change"], request.Data["changed_at"], change)
			}
			if request.Data["settings_url"] != "https://"+tenant.Domain+"/settings/security" {
				t.Fatalf("settings_url = %v", request.Data["settings_url"])
			}
			if len(mailer.recipients) != 1 || mailer.recipients[0] != reader.Email {
				t.Fatalf("recipients = %v, want [%s]", mailer.recipients, reader.Email)
			}
		})
	}
}

// A change only a later release reports is left for its worker, the console's
// passkeys among them, which are never a reader's to be told of.
func TestDBReaderMfaChangedNoticeEmailDefersAnUnknownChange(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB51", "reader@example.com", "Reader")

	for _, change := range []mfaflow.Change{"totp_renamed", mfaflow.ChangePasskeyRemoved} {
		t.Run(string(change), func(t *testing.T) {
			mailer := &recordingReaderMailer{}
			handler := outbox.NewReaderMfaChangedNoticeEmailHandler(outbox.HandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: &recordingReaderRenderer{},
			})
			event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderMfaChangedNoticeEmail,
				outbox.NewReaderMfaChangedNoticeEmailPayload(tenant.ID, reader.ID, change, time.Now()),
				"reader_mfa_changed_notice_email:"+string(change))

			err := handler(context.Background(), event)
			if !outbox.IsUnrecognized(err) || outbox.IsPermanent(err) {
				t.Fatalf("handler error = %v, want an unrecognized error", err)
			}
			if len(mailer.recipients) != 0 {
				t.Fatalf("sent %d, want none", len(mailer.recipients))
			}
		})
	}
}

// The sign-up that produced this event was answered as if the address were
// free, so the mail is the only report of it, and the account's own inbox is
// the only place it may go.
func TestDBReaderSignupAttemptNoticeEmailGoesToTheAccountOwner(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB12", "reader@example.com", "Reader")

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderSignupAttemptNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	attemptID := uuid.Must(uuid.NewV7())
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderSignupAttemptNoticeEmail,
		outbox.ReaderSignupAttemptNoticeEmailPayload{TenantID: tenant.ID.String(), UserID: reader.ID.String()},
		"reader_signup_attempt_notice_email:"+attemptID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "reader_signup_attempt_notice" {
		t.Fatalf("template = %q, want reader_signup_attempt_notice", request.Template)
	}
	// The reset form, with no token: the notice reports an attempt on an
	// account it must never act on.
	if request.Data["account_state"] != "confirmed" {
		t.Fatalf("account_state = %v, want confirmed", request.Data["account_state"])
	}
	if url, _ := request.Data["action_url"].(string); url != "https://"+tenant.Domain+"/reset-password" {
		t.Fatalf("action_url = %v", request.Data["action_url"])
	}
	if request.Data["email"] != reader.Email {
		t.Fatalf("email = %v, want %s", request.Data["email"], reader.Email)
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != reader.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, reader.Email)
	}
}

// A sign-up for a tagged variant of an account's address is answered like one
// for the address itself, so the notice goes to the address it typed, which
// reaches the same inbox. It names that address and not the account's own: at
// a mail domain that does not deliver tags to one inbox the recipient is
// someone else, who must not learn the address the account was opened with.
func TestDBReaderSignupAttemptNoticeEmailGoesToTheTaggedAddressTheSignupTyped(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB12", "reader@example.com", "Reader")

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderSignupAttemptNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	attemptID := uuid.Must(uuid.NewV7())
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderSignupAttemptNoticeEmail,
		outbox.ReaderSignupAttemptNoticeEmailPayload{TenantID: tenant.ID.String(), UserID: reader.ID.String(), Email: "Reader+2@example.com"},
		"reader_signup_attempt_notice_email:"+attemptID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != "Reader+2@example.com" {
		t.Fatalf("recipients = %v, want [Reader+2@example.com]", mailer.recipients)
	}
	if len(renderer.requests) != 1 || renderer.requests[0].Data["email"] != "Reader+2@example.com" {
		t.Fatalf("render requests = %+v, want one naming Reader+2@example.com", renderer.requests)
	}
}

// An account that moved to another inbox after the attempt no longer holds the
// address the sign-up typed, so whoever holds that address now hears nothing
// about where the account went.
func TestDBReaderSignupAttemptNoticeEmailIsDroppedOnceTheAccountMovedInbox(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB12", "moved@example.com", "Reader")

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderSignupAttemptNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	attemptID := uuid.Must(uuid.NewV7())
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderSignupAttemptNoticeEmail,
		outbox.ReaderSignupAttemptNoticeEmailPayload{TenantID: tenant.ID.String(), UserID: reader.ID.String(), Email: "reader+2@example.com"},
		"reader_signup_attempt_notice_email:"+attemptID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(mailer.recipients) != 0 {
		t.Fatalf("recipients = %v, want none", mailer.recipients)
	}
}

// A reset sets a password an account whose address is unconfirmed still cannot
// sign in with, so the notice its owner receives names the one page that does
// help: the form that mails a fresh confirmation link.
func TestDBReaderSignupAttemptNoticeEmailSendsAnUnconfirmedAccountToTheResendForm(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedUnverifiedEndUser(t, tenant.ID, "READEROUTB12", "reader@example.com", "Reader")

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderSignupAttemptNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	attemptID := uuid.Must(uuid.NewV7())
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderSignupAttemptNoticeEmail,
		outbox.ReaderSignupAttemptNoticeEmailPayload{TenantID: tenant.ID.String(), UserID: reader.ID.String()},
		"reader_signup_attempt_notice_email:"+attemptID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Data["account_state"] != "unconfirmed" {
		t.Fatalf("account_state = %v, want unconfirmed", request.Data["account_state"])
	}
	// The resend form, with no token: the attempt may have been made by someone
	// other than the owner, so what it produces must not confirm the address.
	if url, _ := request.Data["action_url"].(string); url != "https://"+tenant.Domain+"/resend-verification" {
		t.Fatalf("action_url = %v", request.Data["action_url"])
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != reader.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, reader.Email)
	}
}

// The worker reads past RLS, so the account a payload names is looked up among
// the readers of the event's tenant, and another tenant's is one it does not
// have.
func TestDBReaderSignupAttemptNoticeEmailDropsAnAccountOfAnotherTenant(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	other := pg.SeedTenant(t, "READEROUT002", "other-reader-outbox.example.com", "Other Reader Outbox Tenant")
	stranger := pg.SeedEndUser(t, other.ID, "READEROUTB13", "stranger@example.com", "Stranger")

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderSignupAttemptNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	attemptID := uuid.Must(uuid.NewV7())
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderSignupAttemptNoticeEmail,
		outbox.ReaderSignupAttemptNoticeEmailPayload{TenantID: tenant.ID.String(), UserID: stranger.ID.String()},
		"reader_signup_attempt_notice_email:"+attemptID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(mailer.recipients) != 0 {
		t.Fatalf("sent %d, want none", len(mailer.recipients))
	}
}

func TestDBReaderPasswordResetEmailRendersTheStoredRequest(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB10", "reader@example.com", "Reader")
	tokenID := seedReaderPasswordResetToken(t, pg, tenant.ID, reader.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderPasswordResetEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderPasswordResetEmail,
		outbox.ReaderPasswordResetEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "reset-token"},
		"reader_password_reset_email:"+tokenID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "reader_password_reset" {
		t.Fatalf("template = %q, want reader_password_reset", request.Template)
	}
	if url, _ := request.Data["reset_url"].(string); url != "https://"+tenant.Domain+"/confirm-password?token=reset-token" {
		t.Fatalf("reset_url = %v", request.Data["reset_url"])
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != reader.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, reader.Email)
	}
	if mailer.emails[0].HTML == "" || mailer.emails[0].Text == "" {
		t.Fatalf("delivered email = %+v, want both alternatives", mailer.emails[0])
	}
}

// A second request deletes the pending rows, so the mail for the first one has
// nothing left to announce and must not go out.
func TestDBReaderPasswordResetEmailSkipsASupersededRequest(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newReaderEmailEnv(t)
	reader := pg.SeedEndUser(t, tenant.ID, "READEROUTB11", "reader@example.com", "Reader")
	tokenID := seedReaderPasswordResetToken(t, pg, tenant.ID, reader.ID, "stale-token", time.Now().Add(time.Hour))

	ctx := context.Background()
	if err := dbmodels.New(pg.DB).DeleteUserPasswordResetTokensByUserID(ctx, dbmodels.DeleteUserPasswordResetTokensByUserIDParams{TenantID: tenant.ID, UserID: reader.ID}); err != nil {
		t.Fatalf("DeleteUserPasswordResetTokensByUserID: %v", err)
	}

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewReaderPasswordResetEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeReaderPasswordResetEmail,
		outbox.ReaderPasswordResetEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "stale-token"},
		"reader_password_reset_email:"+tokenID.String())

	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
}

// tenantAuthLinkEmail is a tenant-scoped handler that mails the link of a token
// row, with what a test needs to seed that row, spend it, and name it in an
// event. The reader and the tenant console handlers reload the same token
// tables, so both describe themselves with it.
type tenantAuthLinkEmail struct {
	name       string
	newHandler func(outbox.HandlerConfig) outbox.Handler
	seedUser   func(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, publicID, email string) uuid.UUID
	seedToken  func(t *testing.T, pg *testutil.PostgresEnv, tenantID, userID uuid.UUID, token string, expiresAt time.Time) uuid.UUID
	spend      func(ctx context.Context, queries *dbmodels.Queries, tenantID, tokenID uuid.UUID) error
	// spentReason is the reason the handler logs for a row spend leaves behind.
	spentReason string
	event       func(t *testing.T, tenantID, tokenID uuid.UUID, token string) dbmodels.OutboxEvent
}

// seedEmailChangeTokenAsLink stores an address change whose current address is
// mailed token, which is the side tenantAuthLinkEmail's events name.
func seedEmailChangeTokenAsLink(t *testing.T, pg *testutil.PostgresEnv, tenantID, userID uuid.UUID, token string, expiresAt time.Time) uuid.UUID {
	t.Helper()

	return seedReaderEmailChangeTokenExpiringAt(t, pg, tenantID, userID,
		"account@example.com", "moved@example.com", token, token+"-new", expiresAt)
}

func completeEmailChangeToken(ctx context.Context, queries *dbmodels.Queries, tenantID, tokenID uuid.UUID) error {
	return queries.MarkUserEmailChangeCompleted(ctx, dbmodels.MarkUserEmailChangeCompletedParams{TenantID: tenantID, ID: tokenID})
}

func claimPasswordResetToken(ctx context.Context, queries *dbmodels.Queries, tenantID, tokenID uuid.UUID) error {
	_, err := queries.ClaimUserPasswordResetToken(ctx, dbmodels.ClaimUserPasswordResetTokenParams{TenantID: tenantID, ID: tokenID})
	return err
}

// assertTenantAuthLinkEmailsDropStaleRows runs each handler against an event
// whose row no longer warrants its link: the payload carrying the token of
// another row, a row already spent, a row that has expired, and the token of a
// row in another tenant while the payload and the event agree on this one. Each
// is dropped with its reason, and nothing is rendered or sent.
func assertTenantAuthLinkEmailsDropStaleRows(
	t *testing.T,
	newEnv func(*testing.T) (*testutil.PostgresEnv, testutil.Tenant, secretcrypto.SecretManager),
	emails []tenantAuthLinkEmail,
) {
	t.Helper()

	cases := []struct {
		name string
		// reason is the drop reason; empty for the email's spentReason.
		reason string
		// arrange seeds the rows and answers the event with the row its payload names.
		arrange func(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, email tenantAuthLinkEmail) (dbmodels.OutboxEvent, uuid.UUID)
	}{
		{
			name:   "another row's token",
			reason: "token_id_mismatch",
			arrange: func(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, email tenantAuthLinkEmail) (dbmodels.OutboxEvent, uuid.UUID) {
				userID := email.seedUser(t, pg, tenantID, "STALELINK001", "account@example.com")
				named := email.seedToken(t, pg, tenantID, userID, "named-token", time.Now().Add(time.Hour))
				email.seedToken(t, pg, tenantID, userID, "other-token", time.Now().Add(time.Hour))
				return email.event(t, tenantID, named, "other-token"), named
			},
		},
		{
			name: "spent",
			arrange: func(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, email tenantAuthLinkEmail) (dbmodels.OutboxEvent, uuid.UUID) {
				userID := email.seedUser(t, pg, tenantID, "STALELINK001", "account@example.com")
				tokenID := email.seedToken(t, pg, tenantID, userID, "spent-token", time.Now().Add(time.Hour))
				if err := email.spend(context.Background(), dbmodels.New(pg.DB), tenantID, tokenID); err != nil {
					t.Fatalf("spend the row: %v", err)
				}
				return email.event(t, tenantID, tokenID, "spent-token"), tokenID
			},
		},
		{
			name:   "expired",
			reason: "token_expired",
			arrange: func(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, email tenantAuthLinkEmail) (dbmodels.OutboxEvent, uuid.UUID) {
				userID := email.seedUser(t, pg, tenantID, "STALELINK001", "account@example.com")
				tokenID := email.seedToken(t, pg, tenantID, userID, "expired-token", time.Now().Add(-time.Hour))
				return email.event(t, tenantID, tokenID, "expired-token"), tokenID
			},
		},
		{
			name:   "another tenant's row",
			reason: "token_not_found",
			arrange: func(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, email tenantAuthLinkEmail) (dbmodels.OutboxEvent, uuid.UUID) {
				other := pg.SeedTenant(t, "STALELINKT02", "stale-link-other.example.com", "Other Tenant")
				userID := email.seedUser(t, pg, other.ID, "STALELINK002", "other@example.com")
				tokenID := email.seedToken(t, pg, other.ID, userID, "foreign-token", time.Now().Add(time.Hour))
				return email.event(t, tenantID, tokenID, "foreign-token"), tokenID
			},
		},
	}
	for _, email := range emails {
		t.Run(email.name, func(t *testing.T) {
			t.Parallel()
			for _, tc := range cases {
				t.Run(tc.name, func(t *testing.T) {
					t.Parallel()
					pg, tenant, encryptor := newEnv(t)
					event, tokenID := tc.arrange(t, pg, tenant.ID, email)

					renderer := &recordingReaderRenderer{}
					mailer := &recordingReaderMailer{}
					logger, logs := newDropLogger(t)
					handler := email.newHandler(outbox.HandlerConfig{
						DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer,
					})
					if err := handler(context.Background(), event); err != nil {
						t.Fatalf("handler: %v", err)
					}
					if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
						t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
					}
					reason := tc.reason
					if reason == "" {
						reason = email.spentReason
					}
					assertDropLog(t, logs, event, tokenID.String(), reason)
				})
			}
		})
	}
}

// A link goes out only for the row the event was written for, while that row
// still waits for it: a payload whose token belongs to another row, a row
// already used or completed, an expired one, or one of another tenant would
// each mail a link that is stale or not the reader's.
func TestDBReaderAuthEmailsDropAStaleRequest(t *testing.T) {
	t.Parallel()
	seedReader := func(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, publicID, email string) uuid.UUID {
		t.Helper()
		return pg.SeedEndUser(t, tenantID, publicID, email, "Reader").ID
	}
	assertTenantAuthLinkEmailsDropStaleRows(t, newReaderEmailEnv, []tenantAuthLinkEmail{
		{
			name:       "email verification",
			newHandler: outbox.NewReaderEmailVerificationEmailHandler,
			seedUser: func(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, publicID, email string) uuid.UUID {
				t.Helper()
				return pg.SeedUnverifiedEndUser(t, tenantID, publicID, email, "Reader").ID
			},
			seedToken: seedReaderVerificationToken,
			spend: func(ctx context.Context, queries *dbmodels.Queries, tenantID, tokenID uuid.UUID) error {
				_, err := queries.ClaimUserEmailVerificationToken(ctx, dbmodels.ClaimUserEmailVerificationTokenParams{TenantID: tenantID, ID: tokenID})
				return err
			},
			spentReason: "token_used",
			event: func(t *testing.T, tenantID, tokenID uuid.UUID, token string) dbmodels.OutboxEvent {
				return newReaderOutboxEvent(t, tenantID, outbox.EventTypeReaderEmailVerificationEmail,
					outbox.ReaderEmailVerificationEmailPayload{TenantID: tenantID.String(), TokenID: tokenID.String(), Token: token},
					"reader_email_verification_email:"+tokenID.String())
			},
		},
		{
			name:        "email change confirmation",
			newHandler:  outbox.NewReaderEmailChangeConfirmationEmailHandler,
			seedUser:    seedReader,
			seedToken:   seedEmailChangeTokenAsLink,
			spend:       completeEmailChangeToken,
			spentReason: "token_completed",
			event: func(t *testing.T, tenantID, tokenID uuid.UUID, token string) dbmodels.OutboxEvent {
				return newReaderOutboxEvent(t, tenantID, outbox.EventTypeReaderEmailChangeConfirmationEmail,
					outbox.ReaderEmailChangeConfirmationEmailPayload{TenantID: tenantID.String(), TokenID: tokenID.String(), Token: token},
					"reader_email_change_confirmation_email:"+tokenID.String()+":current_email")
			},
		},
		{
			name:        "password reset",
			newHandler:  outbox.NewReaderPasswordResetEmailHandler,
			seedUser:    seedReader,
			seedToken:   seedReaderPasswordResetToken,
			spend:       claimPasswordResetToken,
			spentReason: "token_completed",
			event: func(t *testing.T, tenantID, tokenID uuid.UUID, token string) dbmodels.OutboxEvent {
				return newReaderOutboxEvent(t, tenantID, outbox.EventTypeReaderPasswordResetEmail,
					outbox.ReaderPasswordResetEmailPayload{TenantID: tenantID.String(), TokenID: tokenID.String(), Token: token},
					"reader_password_reset_email:"+tokenID.String())
			},
		},
	})
}
