package outbox_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/secretcrypto"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/testutil"
)

// recordingPlatformMailer keeps what the handler asked to be delivered, which is
// the only place a test can see the recipient the stored rows decided on.
type recordingPlatformMailer struct {
	internalsmtp.RenderedSender
	recipients []string
	emails     []internalsmtp.RenderedEmail
}

func (m *recordingPlatformMailer) SendRenderedEmail(
	_ context.Context,
	_ emailsettings.SMTPSettings,
	recipient string,
	email internalsmtp.RenderedEmail,
) error {
	m.recipients = append(m.recipients, recipient)
	m.emails = append(m.emails, email)
	return nil
}

type recordingPlatformRenderer struct{ requests []emailrenderer.Request }

func (r *recordingPlatformRenderer) Render(_ context.Context, request emailrenderer.Request) (emailrenderer.Email, error) {
	r.requests = append(r.requests, request)
	return emailrenderer.Email{HTML: "<p>Platform Console</p>"}, nil
}

// platformAppURL is the Platform Console origin the handlers are given, as the
// worker gives them the one it read at startup.
var platformAppURL = &url.URL{Scheme: "http", Host: "platform.localhost:3080"}

func newPlatformEmailEnv(t *testing.T) (*testutil.PostgresEnv, secretcrypto.SecretManager) {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newInvitationEncryptor(t)
	seedPlatformSMTPConfig(t, pg, encryptor)
	seedPlatformConfig(t, pg, "UTC", "ja")
	return pg, encryptor
}

func seedPlatformConfig(t *testing.T, pg *testutil.PostgresEnv, timezone, defaultLocale string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `
		INSERT INTO platform_config (singleton, default_timezone, default_locale)
		VALUES (TRUE, $1, $2)
		ON CONFLICT (singleton) DO UPDATE
		SET default_timezone = EXCLUDED.default_timezone, default_locale = EXCLUDED.default_locale
	`, timezone, defaultLocale); err != nil {
		t.Fatalf("seed platform_config: %v", err)
	}
}

func newPlatformOutboxEvent(t *testing.T, eventType string, payload any, idempotencyKey string) dbmodels.OutboxEvent {
	t.Helper()

	body, err := json.Marshal(payload)
	if err != nil {
		t.Fatalf("marshal %s payload: %v", eventType, err)
	}
	return dbmodels.OutboxEvent{
		ID:             uuid.Must(uuid.NewV7()),
		EventType:      eventType,
		Payload:        body,
		IdempotencyKey: idempotencyKey,
		Status:         outbox.StatusPending,
		AvailableAt:    time.Now(),
	}
}

func seedPlatformOperator(t *testing.T, pg *testutil.PostgresEnv, publicID, email string) dbmodels.PlatformUser {
	t.Helper()

	operator := pg.SeedPlatformOperator(t, publicID, email, "Platform Operator")
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	user, err := dbmodels.New(pg.DB).GetPlatformUserByID(ctx, operator.ID)
	if err != nil {
		t.Fatalf("GetPlatformUserByID: %v", err)
	}
	return user
}

func seedPlatformPasswordResetToken(t *testing.T, pg *testutil.PostgresEnv, userID uuid.UUID, token string, expiresAt time.Time) uuid.UUID {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tokenID := uuid.Must(uuid.NewV7())
	if _, err := dbmodels.New(pg.DB).CreatePlatformUserPasswordResetToken(ctx, dbmodels.CreatePlatformUserPasswordResetTokenParams{
		ID:             tokenID,
		PlatformUserID: userID,
		TokenHash:      auth.HashToken(token),
		ExpiresAt:      expiresAt,
	}); err != nil {
		t.Fatalf("CreatePlatformUserPasswordResetToken: %v", err)
	}
	return tokenID
}

func seedPlatformEmailChangeToken(
	t *testing.T,
	pg *testutil.PostgresEnv,
	userID uuid.UUID,
	currentEmail, newEmail, currentToken, newToken string,
) uuid.UUID {
	t.Helper()

	return seedPlatformEmailChangeTokenExpiringAt(t, pg, userID, currentEmail, newEmail, currentToken, newToken, time.Now().Add(time.Hour))
}

func seedPlatformEmailChangeTokenExpiringAt(
	t *testing.T,
	pg *testutil.PostgresEnv,
	userID uuid.UUID,
	currentEmail, newEmail, currentToken, newToken string,
	expiresAt time.Time,
) uuid.UUID {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	tokenID := uuid.Must(uuid.NewV7())
	if _, err := dbmodels.New(pg.DB).CreatePlatformUserEmailChangeToken(ctx, dbmodels.CreatePlatformUserEmailChangeTokenParams{
		ID:                    tokenID,
		PlatformUserID:        userID,
		CurrentEmail:          currentEmail,
		NewEmail:              newEmail,
		CurrentEmailTokenHash: auth.HashToken(currentToken),
		NewEmailTokenHash:     auth.HashToken(newToken),
		ExpiresAt:             expiresAt,
	}); err != nil {
		t.Fatalf("CreatePlatformUserEmailChangeToken: %v", err)
	}
	return tokenID
}

func TestDBPlatformPasswordResetEmailRendersTheStoredRequest(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX01", "operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordResetEmail,
		outbox.PlatformPasswordResetEmailPayload{TokenID: tokenID.String(), Token: "reset-token"},
		"platform_password_reset_email:"+tokenID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "platform_console_password_reset" {
		t.Fatalf("template = %q, want platform_console_password_reset", request.Template)
	}
	if request.Locale != "ja" || request.TimeZone != "UTC" {
		t.Fatalf("locale/time zone = %q/%q, want the platform defaults", request.Locale, request.TimeZone)
	}
	if url, _ := request.Data["reset_url"].(string); url != "http://platform.localhost:3080/confirm-password?token=reset-token" {
		t.Fatalf("reset_url = %v", request.Data["reset_url"])
	}
	if _, ok := request.Data["expires_at"].(string); !ok {
		t.Fatalf("expires_at = %v, want an RFC3339 string", request.Data["expires_at"])
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != operator.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, operator.Email)
	}
	if mailer.emails[0].HTML == "" || mailer.emails[0].Text == "" {
		t.Fatalf("delivered email = %+v, want both alternatives", mailer.emails[0])
	}
}

// The link that sets an added operator's first password is the reset's link,
// sent in the mail that says why it came.
func TestDBPlatformPasswordResetEmailSendsAnAddedOperatorTheirFirstPasswordLink(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX09", "new-operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "first-token", time.Now().Add(time.Hour))

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordResetEmail,
		outbox.PlatformPasswordResetEmailPayload{
			TokenID: tokenID.String(),
			Token:   "first-token",
			Purpose: outbox.PlatformPasswordLinkOperatorAdded,
		},
		"platform_password_reset_email:"+tokenID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "platform_console_operator_added" {
		t.Fatalf("template = %q, want platform_console_operator_added", request.Template)
	}
	if request.Locale != "ja" || request.TimeZone != "UTC" {
		t.Fatalf("locale/time zone = %q/%q, want the platform defaults", request.Locale, request.TimeZone)
	}
	if url, _ := request.Data["set_password_url"].(string); url != "http://platform.localhost:3080/confirm-password?token=first-token" {
		t.Fatalf("set_password_url = %v", request.Data["set_password_url"])
	}
	if _, ok := request.Data["expires_at"].(string); !ok {
		t.Fatalf("expires_at = %v, want an RFC3339 string", request.Data["expires_at"])
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != operator.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, operator.Email)
	}
	if !strings.Contains(mailer.emails[0].Text, "http://platform.localhost:3080/confirm-password?token=first-token") {
		t.Fatalf("text part = %q, want the link", mailer.emails[0].Text)
	}
}

// An operator suspended or deactivated before the mail goes out can no longer
// use the account the mail says is ready, so the mail is dropped. A reset the
// address asked for itself still goes out whatever the status.
func TestDBPlatformPasswordResetEmailSkipsAnAddedOperatorWhoIsNoLongerActive(t *testing.T) {
	t.Parallel()

	for _, status := range []string{"suspended", "inactive"} {
		t.Run(status, func(t *testing.T) {
			t.Parallel()

			pg, encryptor := newPlatformEmailEnv(t)
			operator := seedPlatformOperator(t, pg, "PLATOUTBOX12", "new-operator@example.com")
			setPlatformUserStatus(t, pg, operator.ID, status)
			addedTokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "first-token", time.Now().Add(time.Hour))

			renderer := &recordingPlatformRenderer{}
			mailer := &recordingPlatformMailer{}
			logger, logs := newDropLogger(t)
			handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.HandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
			})
			added := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordResetEmail,
				outbox.PlatformPasswordResetEmailPayload{
					TokenID: addedTokenID.String(),
					Token:   "first-token",
					Purpose: outbox.PlatformPasswordLinkOperatorAdded,
				},
				"platform_password_reset_email:"+addedTokenID.String())

			if err := handler(context.Background(), added); err != nil {
				t.Fatalf("handler: %v", err)
			}
			if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
				t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
			}
			assertDropLog(t, logs, added, addedTokenID.String(), "operator_not_active")

			resetTokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "reset-token", time.Now().Add(time.Hour))
			reset := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordResetEmail,
				outbox.PlatformPasswordResetEmailPayload{TokenID: resetTokenID.String(), Token: "reset-token"},
				"platform_password_reset_email:"+resetTokenID.String())
			if err := handler(context.Background(), reset); err != nil {
				t.Fatalf("handler for a reset: %v", err)
			}
			if len(mailer.recipients) != 1 {
				t.Fatalf("sent %d for a reset, want it delivered", len(mailer.recipients))
			}
		})
	}
}

// A purpose this worker has no mail for is not sent in a reset mail nobody
// asked for, and no retry will give it one.
func TestDBPlatformPasswordResetEmailRefusesAnUnknownPurpose(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX10", "operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordResetEmail,
		outbox.PlatformPasswordResetEmailPayload{TokenID: tokenID.String(), Token: "reset-token", Purpose: "welcome_back"},
		"platform_password_reset_email:"+tokenID.String())

	err := handler(context.Background(), event)
	if !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent failure", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
}

// An address that already had an account keeps its password, so its mail says
// it can sign in and links to the sign-in screen rather than to a password form.
func TestDBPlatformOperatorRoleGrantedEmailLinksToSignIn(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX11", "returning@example.com")

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformOperatorRoleGrantedEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformOperatorRoleGrantedEmail,
		outbox.PlatformOperatorRoleGrantedEmailPayload{PlatformUserID: operator.ID.String()},
		"platform_operator_role_granted_email:"+uuid.Must(uuid.NewV7()).String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "platform_console_operator_role_granted" {
		t.Fatalf("template = %q, want platform_console_operator_role_granted", request.Template)
	}
	if url, _ := request.Data["sign_in_url"].(string); url != "http://platform.localhost:3080/login" {
		t.Fatalf("sign_in_url = %v", request.Data["sign_in_url"])
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != operator.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, operator.Email)
	}
}

// A mail to an operator calls the console by the name stored when it goes out,
// and by the catalog's own once the name is cleared.
func TestDBPlatformEmailNamesTheConsoleAsStored(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX11", "returning@example.com")

	for _, tc := range []struct {
		name    string
		stored  sql.NullString
		subject string
	}{
		{name: "a name", stored: sql.NullString{String: "Aoto Backstage", Valid: true}, subject: "Aoto Backstage access"},
		{name: "no name", subject: "Publira Platform Console access"},
	} {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		_, err := pg.DB.ExecContext(ctx, `UPDATE platform_config SET default_locale = 'en', console_name = $1`, tc.stored)
		cancel()
		if err != nil {
			t.Fatalf("%s: store the console name: %v", tc.name, err)
		}
		renderer := &recordingPlatformRenderer{}
		mailer := &recordingPlatformMailer{}
		handler := outbox.NewPlatformOperatorRoleGrantedEmailHandler(outbox.HandlerConfig{
			DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
		})
		event := newPlatformOutboxEvent(t, outbox.EventTypePlatformOperatorRoleGrantedEmail,
			outbox.PlatformOperatorRoleGrantedEmailPayload{PlatformUserID: operator.ID.String()},
			"platform_operator_role_granted_email:"+uuid.Must(uuid.NewV7()).String())
		if err := handler(context.Background(), event); err != nil {
			t.Fatalf("%s: handler: %v", tc.name, err)
		}
		if len(renderer.requests) != 1 || renderer.requests[0].Data["console_name"] != tc.stored.String {
			t.Fatalf("%s: render requests = %v, want one with console_name %q", tc.name, renderer.requests, tc.stored.String)
		}
		if len(mailer.emails) != 1 || mailer.emails[0].Subject != tc.subject {
			t.Fatalf("%s: emails = %v, want the subject %q", tc.name, mailer.emails, tc.subject)
		}
	}
}

// The mail says the account can sign in, which a suspension or a deactivation
// made before it went out has made untrue.
func TestDBPlatformOperatorRoleGrantedEmailSkipsAnAccountThatIsNoLongerActive(t *testing.T) {
	t.Parallel()

	for _, status := range []string{"suspended", "inactive"} {
		t.Run(status, func(t *testing.T) {
			t.Parallel()

			pg, encryptor := newPlatformEmailEnv(t)
			operator := seedPlatformOperator(t, pg, "PLATOUTBOX13", "returning@example.com")
			setPlatformUserStatus(t, pg, operator.ID, status)

			renderer := &recordingPlatformRenderer{}
			mailer := &recordingPlatformMailer{}
			logger, logs := newDropLogger(t)
			handler := outbox.NewPlatformOperatorRoleGrantedEmailHandler(outbox.HandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
			})
			event := newPlatformOutboxEvent(t, outbox.EventTypePlatformOperatorRoleGrantedEmail,
				outbox.PlatformOperatorRoleGrantedEmailPayload{PlatformUserID: operator.ID.String()},
				"platform_operator_role_granted_email:"+uuid.Must(uuid.NewV7()).String())

			if err := handler(context.Background(), event); err != nil {
				t.Fatalf("handler: %v", err)
			}
			if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
				t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
			}
			assertDropLog(t, logs, event, operator.ID.String(), "operator_not_active")
		})
	}
}

// An account deleted between the grant and the send has nobody left to tell,
// and the event is done with a warning rather than dead.
func TestDBPlatformOperatorRoleGrantedEmailSkipsAUserThatIsGone(t *testing.T) {
	t.Parallel()
	pg, encryptor := newPlatformEmailEnv(t)
	userID := uuid.Must(uuid.NewV7())

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewPlatformOperatorRoleGrantedEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformOperatorRoleGrantedEmail,
		outbox.PlatformOperatorRoleGrantedEmailPayload{PlatformUserID: userID.String()},
		"platform_operator_role_granted_email:"+uuid.Must(uuid.NewV7()).String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(mailer.recipients) != 0 {
		t.Fatalf("sent %d, want none", len(mailer.recipients))
	}
	assertDropLog(t, logs, event, userID.String(), "user_not_found")
}

// A second request deletes the pending rows, so the mail for the first one has
// nothing left to announce and must not go out.
func TestDBPlatformPasswordResetEmailSkipsASupersededRequest(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX02", "operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "stale-token", time.Now().Add(time.Hour))

	ctx := context.Background()
	if err := dbmodels.New(pg.DB).DeletePlatformUserPasswordResetTokensByUserID(ctx, operator.ID); err != nil {
		t.Fatalf("DeletePlatformUserPasswordResetTokensByUserID: %v", err)
	}

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordResetEmail,
		outbox.PlatformPasswordResetEmailPayload{TokenID: tokenID.String(), Token: "stale-token"},
		"platform_password_reset_email:"+tokenID.String())

	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
	assertDropLog(t, logs, event, tokenID.String(), "token_not_found")
}

func TestDBPlatformPasswordResetEmailLogsAMismatchedTokenID(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATLOG00001", "operator@example.com")
	seedPlatformPasswordResetToken(t, pg, operator.ID, "reset-token", time.Now().Add(time.Hour))
	wantTokenID := uuid.Must(uuid.NewV7())

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordResetEmail,
		outbox.PlatformPasswordResetEmailPayload{TokenID: wantTokenID.String(), Token: "reset-token"},
		"platform_password_reset_email:"+wantTokenID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
	assertDropLog(t, logs, event, wantTokenID.String(), "token_id_mismatch")
}

// A platform default locale no catalog covers will not start rendering after a
// retry, so the event fails permanently instead of looping.
func TestDBPlatformPasswordResetEmailFailsPermanentlyOnAnUnusableLocale(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	seedPlatformConfig(t, pg, "UTC", "fr")
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX03", "operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordResetEmail,
		outbox.PlatformPasswordResetEmailPayload{TokenID: tokenID.String(), Token: "reset-token"},
		"platform_password_reset_email:"+tokenID.String())

	err := handler(context.Background(), event)
	if err == nil {
		t.Fatal("handler returned no error for a platform locale no catalog covers")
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
func TestDBPlatformPasswordResetEmailRetriesWithoutASecretManager(t *testing.T) {
	t.Parallel()

	pg, _ := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX08", "operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: nil, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordResetEmail,
		outbox.PlatformPasswordResetEmailPayload{TokenID: tokenID.String(), Token: "reset-token"},
		"platform_password_reset_email:"+tokenID.String())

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

// Both sides of a change confirm, and the token decides which side a given
// event addresses.
func TestDBPlatformEmailChangeConfirmationEmailAddressesTheSideItsTokenBelongsTo(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX04", "operator@example.com")
	tokenID := seedPlatformEmailChangeToken(t, pg, operator.ID, "operator@example.com", "moved@example.com", "current-token", "new-token")

	cases := []struct {
		name          string
		token         string
		wantRecipient string
		wantKind      string
	}{
		{name: "current address", token: "current-token", wantRecipient: "operator@example.com", wantKind: "current_email"},
		{name: "new address", token: "new-token", wantRecipient: "moved@example.com", wantKind: "new_email"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			renderer := &recordingPlatformRenderer{}
			mailer := &recordingPlatformMailer{}
			handler := outbox.NewPlatformEmailChangeConfirmationEmailHandler(outbox.HandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
			})
			event := newPlatformOutboxEvent(t, outbox.EventTypePlatformEmailChangeConfirmationEmail,
				outbox.PlatformEmailChangeConfirmationEmailPayload{TokenID: tokenID.String(), Token: tc.token},
				"platform_email_change_confirmation_email:"+tokenID.String()+":"+tc.wantKind)

			if err := handler(context.Background(), event); err != nil {
				t.Fatalf("handler: %v", err)
			}
			if len(renderer.requests) != 1 {
				t.Fatalf("render requests = %d, want 1", len(renderer.requests))
			}
			request := renderer.requests[0]
			if request.Template != "platform_console_email_change_confirmation" {
				t.Fatalf("template = %q", request.Template)
			}
			if kind, _ := request.Data["recipient_kind"].(string); kind != tc.wantKind {
				t.Fatalf("recipient_kind = %v, want %s", request.Data["recipient_kind"], tc.wantKind)
			}
			if url, _ := request.Data["confirm_url"].(string); url != "http://platform.localhost:3080/confirm-email?token="+tc.token {
				t.Fatalf("confirm_url = %v", request.Data["confirm_url"])
			}
			if request.Data["current_email"] != "operator@example.com" || request.Data["new_email"] != "moved@example.com" {
				t.Fatalf("addresses = %v / %v", request.Data["current_email"], request.Data["new_email"])
			}
			if len(mailer.recipients) != 1 || mailer.recipients[0] != tc.wantRecipient {
				t.Fatalf("recipients = %v, want [%s]", mailer.recipients, tc.wantRecipient)
			}
		})
	}
}

func TestDBPlatformEmailChangedNoticeEmailGoesToThePreviousAddress(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX05", "operator@example.com")
	tokenID := seedPlatformEmailChangeToken(t, pg, operator.ID, "operator@example.com", "moved@example.com", "current-token", "new-token")

	ctx := context.Background()
	if err := dbmodels.New(pg.DB).MarkPlatformUserEmailChangeCompleted(ctx, tokenID); err != nil {
		t.Fatalf("MarkPlatformUserEmailChangeCompleted: %v", err)
	}

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformEmailChangedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformEmailChangedNoticeEmail,
		outbox.PlatformEmailChangedNoticeEmailPayload{TokenID: tokenID.String()},
		"platform_email_changed_notice_email:"+tokenID.String())

	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "platform_console_email_changed_notice" {
		t.Fatalf("template = %q", request.Template)
	}
	if request.Data["previous_email"] != "operator@example.com" || request.Data["new_email"] != "moved@example.com" {
		t.Fatalf("addresses = %v / %v", request.Data["previous_email"], request.Data["new_email"])
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != "operator@example.com" {
		t.Fatalf("recipients = %v, want the previous address", mailer.recipients)
	}
}

// An event naming a tenant is a payload no platform mail could have produced,
// and no retry turns it into one.
func TestDBPlatformAuthEmailFailsPermanentlyOnATenantScopedEvent(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	tenant := pg.SeedTenant(t, "PLATOUTBOX06", "platform-outbox.example.com", "Platform Outbox Tenant")

	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: &recordingPlatformRenderer{}, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordResetEmail,
		outbox.PlatformPasswordResetEmailPayload{TokenID: uuid.Must(uuid.NewV7()).String(), Token: "reset-token"},
		"platform_password_reset_email:tenant-scoped")
	event.TenantID = uuid.NullUUID{UUID: tenant.ID, Valid: true}

	err := handler(context.Background(), event)
	if !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent failure", err)
	}
	if len(mailer.recipients) != 0 {
		t.Fatalf("recipients = %v, want none", mailer.recipients)
	}
}

// The worker claims across tenants, so a row with no tenant of its own is
// picked up and delivered like any other.
func TestDBWorkerDeliversTenantlessPlatformPasswordResetEmail(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX07", "operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "reset-token", time.Now().Add(time.Hour))

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	queries := dbmodels.New(pg.DB)
	payload, err := json.Marshal(outbox.PlatformPasswordResetEmailPayload{TokenID: tokenID.String(), Token: "reset-token"})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID:             uuid.Must(uuid.NewV7()),
		EventType:      outbox.EventTypePlatformPasswordResetEmail,
		Payload:        payload,
		IdempotencyKey: "platform_password_reset_email:" + tokenID.String(),
		AvailableAt:    time.Now().Add(-time.Second),
	})
	if err != nil {
		t.Fatalf("InsertOutboxEvent: %v", err)
	}
	if event.TenantID.Valid {
		t.Fatalf("tenant_id = %s, want null", event.TenantID.UUID)
	}

	mailer := &recordingPlatformMailer{}
	handlers := outbox.NewRegistry()
	handlers.Register(outbox.EventTypePlatformPasswordResetEmail, outbox.NewPlatformPasswordResetEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: &recordingPlatformRenderer{}, PlatformAppURL: platformAppURL,
	}))
	startTestWorker(t, pg.DB, outbox.Config{Handlers: handlers})
	waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)

	if len(mailer.recipients) != 1 || mailer.recipients[0] != operator.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, operator.Email)
	}
}

func setPlatformUserStatus(t *testing.T, pg *testutil.PostgresEnv, userID uuid.UUID, status string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if _, err := dbmodels.New(pg.DB).UpdatePlatformUserStatusByID(ctx, dbmodels.UpdatePlatformUserStatusByIDParams{
		ID:     userID,
		Status: status,
	}); err != nil {
		t.Fatalf("UpdatePlatformUserStatusByID: %v", err)
	}
}

// The notice carries the Platform Console's reset form, which takes no token,
// for the reason the tenant console's notice does.
func TestDBPlatformPasswordChangedNoticeEmailGoesToTheOperator(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX30", "operator@example.com")

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordChangedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordChangedNoticeEmail,
		outbox.PlatformPasswordChangedNoticeEmailPayload{PlatformUserID: operator.ID.String()},
		outbox.PlatformPasswordChangedNoticeEmailIdempotencyKey(operator.ID, 2))

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "platform_console_password_changed_notice" {
		t.Fatalf("template = %q", request.Template)
	}
	if url, _ := request.Data["reset_url"].(string); url != "http://platform.localhost:3080/reset-password" {
		t.Fatalf("reset_url = %v, want the Platform Console's reset form", request.Data["reset_url"])
	}
	if request.Data["email"] != operator.Email {
		t.Fatalf("email = %v, want %s", request.Data["email"], operator.Email)
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != operator.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, operator.Email)
	}
}

// An operator deleted since the reset has nobody left to tell.
func TestDBPlatformPasswordChangedNoticeEmailSkipsAnOperatorThatIsGone(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	userID := uuid.Must(uuid.NewV7())

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewPlatformPasswordChangedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordChangedNoticeEmail,
		outbox.PlatformPasswordChangedNoticeEmailPayload{PlatformUserID: userID.String()},
		outbox.PlatformPasswordChangedNoticeEmailIdempotencyKey(userID, 2))

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
	assertDropLog(t, logs, event, userID.String(), "user_not_found")
}

func TestDBPlatformMfaChangedNoticeEmailGoesToTheOperator(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX20", "operator@example.com")

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformMfaChangedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformMfaChangedNoticeEmail,
		outbox.PlatformMfaChangedNoticeEmailPayload{
			PlatformUserID: operator.ID.String(),
			Change:         "recovery_codes_regenerated",
			ChangedAt:      "2030-01-15T12:00:00Z",
		},
		"platform_mfa_changed_notice_email:"+uuid.Must(uuid.NewV7()).String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "platform_console_mfa_changed_notice" {
		t.Fatalf("template = %q", request.Template)
	}
	if request.Data["change"] != "recovery_codes_regenerated" || request.Data["changed_at"] != "2030-01-15T12:00:00Z" {
		t.Fatalf("change = %v at %v", request.Data["change"], request.Data["changed_at"])
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != operator.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, operator.Email)
	}
}

func TestDBPlatformMfaChangedNoticeEmailDefersAChangeItDoesNotKnow(t *testing.T) {
	t.Parallel()

	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX21", "operator@example.com")

	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformMfaChangedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: &recordingPlatformRenderer{}, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformMfaChangedNoticeEmail,
		outbox.PlatformMfaChangedNoticeEmailPayload{
			PlatformUserID: operator.ID.String(),
			Change:         "totp_renamed",
			ChangedAt:      "2030-01-15T12:00:00Z",
		},
		"platform_mfa_changed_notice_email:"+uuid.Must(uuid.NewV7()).String())

	if err := handler(context.Background(), event); !outbox.IsUnrecognized(err) || outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want an unrecognized error", err)
	}
	if len(mailer.recipients) != 0 {
		t.Fatalf("sent %d, want none", len(mailer.recipients))
	}
}

// A link goes out only for the row the event was written for, while that row
// still waits for it: a payload whose token belongs to another row, a completed
// row, or an expired one would each mail a link that is stale or not the
// operator's.
func TestDBPlatformAuthEmailsDropAStaleRequest(t *testing.T) {
	t.Parallel()
	emails := []struct {
		name       string
		newHandler func(outbox.HandlerConfig) outbox.Handler
		seedToken  func(t *testing.T, pg *testutil.PostgresEnv, userID uuid.UUID, token string, expiresAt time.Time) uuid.UUID
		complete   func(ctx context.Context, queries *dbmodels.Queries, tokenID uuid.UUID) error
		event      func(t *testing.T, tokenID uuid.UUID, token string) dbmodels.OutboxEvent
	}{
		{
			name:       "password reset",
			newHandler: outbox.NewPlatformPasswordResetEmailHandler,
			seedToken:  seedPlatformPasswordResetToken,
			complete: func(ctx context.Context, queries *dbmodels.Queries, tokenID uuid.UUID) error {
				_, err := queries.ClaimPlatformUserPasswordResetToken(ctx, tokenID)
				return err
			},
			event: func(t *testing.T, tokenID uuid.UUID, token string) dbmodels.OutboxEvent {
				return newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordResetEmail,
					outbox.PlatformPasswordResetEmailPayload{TokenID: tokenID.String(), Token: token},
					"platform_password_reset_email:"+tokenID.String())
			},
		},
		{
			name:       "email change confirmation",
			newHandler: outbox.NewPlatformEmailChangeConfirmationEmailHandler,
			seedToken: func(t *testing.T, pg *testutil.PostgresEnv, userID uuid.UUID, token string, expiresAt time.Time) uuid.UUID {
				t.Helper()
				return seedPlatformEmailChangeTokenExpiringAt(t, pg, userID,
					"operator@example.com", "moved@example.com", token, token+"-new", expiresAt)
			},
			complete: func(ctx context.Context, queries *dbmodels.Queries, tokenID uuid.UUID) error {
				return queries.MarkPlatformUserEmailChangeCompleted(ctx, tokenID)
			},
			event: func(t *testing.T, tokenID uuid.UUID, token string) dbmodels.OutboxEvent {
				return newPlatformOutboxEvent(t, outbox.EventTypePlatformEmailChangeConfirmationEmail,
					outbox.PlatformEmailChangeConfirmationEmailPayload{TokenID: tokenID.String(), Token: token},
					"platform_email_change_confirmation_email:"+tokenID.String()+":current_email")
			},
		},
	}
	cases := []struct {
		name     string
		named    string
		sent     string
		complete bool
		expired  bool
		reason   string
	}{
		{name: "another row's token", named: "named-token", sent: "other-token", reason: "token_id_mismatch"},
		{name: "completed", named: "completed-token", sent: "completed-token", complete: true, reason: "token_completed"},
		{name: "expired", named: "expired-token", sent: "expired-token", expired: true, reason: "token_expired"},
	}
	for _, email := range emails {
		t.Run(email.name, func(t *testing.T) {
			t.Parallel()
			for _, tc := range cases {
				t.Run(tc.name, func(t *testing.T) {
					t.Parallel()
					pg, encryptor := newPlatformEmailEnv(t)
					operator := seedPlatformOperator(t, pg, "PLATSTALE001", "operator@example.com")
					expiresAt := time.Now().Add(time.Hour)
					if tc.expired {
						expiresAt = time.Now().Add(-time.Hour)
					}
					tokenID := email.seedToken(t, pg, operator.ID, tc.named, expiresAt)
					if tc.sent != tc.named {
						email.seedToken(t, pg, operator.ID, tc.sent, time.Now().Add(time.Hour))
					}
					ctx := context.Background()
					if tc.complete {
						if err := email.complete(ctx, dbmodels.New(pg.DB), tokenID); err != nil {
							t.Fatalf("complete the row: %v", err)
						}
					}

					renderer := &recordingPlatformRenderer{}
					mailer := &recordingPlatformMailer{}
					logger, logs := newDropLogger(t)
					handler := email.newHandler(outbox.HandlerConfig{
						DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
					})
					event := email.event(t, tokenID, tc.sent)

					if err := handler(ctx, event); err != nil {
						t.Fatalf("handler: %v", err)
					}
					if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
						t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
					}
					assertDropLog(t, logs, event, tokenID.String(), tc.reason)
				})
			}
		})
	}
}

// Deleting an operator takes their reset requests with it, so the link queued
// for one goes nowhere: the event is done with a warning rather than dead.
func TestDBPlatformPasswordResetEmailSkipsAnOperatorThatIsGone(t *testing.T) {
	t.Parallel()
	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATSTALE002", "operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "gone-token", time.Now().Add(time.Hour))

	ctx := context.Background()
	if _, err := pg.DB.ExecContext(ctx, `DELETE FROM platform_users WHERE id = $1`, operator.ID); err != nil {
		t.Fatalf("delete the operator: %v", err)
	}

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformPasswordResetEmail,
		outbox.PlatformPasswordResetEmailPayload{TokenID: tokenID.String(), Token: "gone-token"},
		"platform_password_reset_email:"+tokenID.String())

	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
	assertDropLog(t, logs, event, tokenID.String(), "token_not_found")
}

// An operator deleted after the change takes the change request with it, and
// there is nobody left to tell: the event is done with a warning rather than
// dead.
func TestDBPlatformEmailChangedNoticeEmailSkipsARequestThatIsGone(t *testing.T) {
	t.Parallel()
	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATSTALE003", "operator@example.com")
	tokenID := seedPlatformEmailChangeToken(t, pg, operator.ID, "operator@example.com", "moved@example.com", "gone-current-token", "gone-new-token")

	ctx := context.Background()
	if err := dbmodels.New(pg.DB).MarkPlatformUserEmailChangeCompleted(ctx, tokenID); err != nil {
		t.Fatalf("MarkPlatformUserEmailChangeCompleted: %v", err)
	}
	if _, err := pg.DB.ExecContext(ctx, `DELETE FROM platform_users WHERE id = $1`, operator.ID); err != nil {
		t.Fatalf("delete the operator: %v", err)
	}

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewPlatformEmailChangedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformEmailChangedNoticeEmail,
		outbox.PlatformEmailChangedNoticeEmailPayload{TokenID: tokenID.String()},
		"platform_email_changed_notice_email:"+tokenID.String())

	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
	assertDropLog(t, logs, event, tokenID.String(), "token_not_found")
}

// The notice is written in the transaction that completes the change, so a row
// that is not completed is not the request this event names.
func TestDBPlatformEmailChangedNoticeEmailFailsPermanentlyOnAnIncompleteRequest(t *testing.T) {
	t.Parallel()
	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATSTALE004", "operator@example.com")
	tokenID := seedPlatformEmailChangeToken(t, pg, operator.ID, "operator@example.com", "moved@example.com", "current-token", "new-token")

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformEmailChangedNoticeEmailHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformEmailChangedNoticeEmail,
		outbox.PlatformEmailChangedNoticeEmailPayload{TokenID: tokenID.String()},
		"platform_email_changed_notice_email:"+tokenID.String())

	err := handler(context.Background(), event)
	if err == nil {
		t.Fatal("handler returned no error for an incomplete change request")
	}
	if !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent failure", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
}
