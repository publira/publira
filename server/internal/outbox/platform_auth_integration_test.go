package outbox_test

import (
	"bytes"
	"context"
	"encoding/json"
	"log/slog"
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
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/testutil"
)

// recordingPlatformMailer keeps what the handler asked to be delivered, which is
// the only place a test can see the recipient the stored rows decided on.
type recordingPlatformMailer struct {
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

func newPlatformEmailEnv(t *testing.T) (*testutil.PostgresEnv, emailsettings.SecretManager) {
	t.Helper()

	pg := testutil.StartPostgres(t)
	pg.Reset(t)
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

func newAuthEmailDropLogger(t *testing.T) (*slog.Logger, *bytes.Buffer) {
	t.Helper()

	var logs bytes.Buffer
	return slog.New(slog.NewJSONHandler(&logs, nil)), &logs
}

func assertAuthEmailDropLog(t *testing.T, logs *bytes.Buffer, event dbmodels.OutboxEvent, tokenID, reason string) {
	t.Helper()

	var record map[string]any
	if err := json.Unmarshal(bytes.TrimSpace(logs.Bytes()), &record); err != nil {
		t.Fatalf("decode drop log %q: %v", logs.String(), err)
	}
	if got := record["msg"]; got != "dropped auth email event" {
		t.Errorf("msg = %v, want dropped auth email event", got)
	}
	if got := record["event_id"]; got != event.ID.String() {
		t.Errorf("event_id = %v, want %s", got, event.ID)
	}
	if got := record["event_type"]; got != event.EventType {
		t.Errorf("event_type = %v, want %s", got, event.EventType)
	}
	if got := record["token_id"]; got != tokenID {
		t.Errorf("token_id = %v, want %s", got, tokenID)
	}
	if got := record["reason"]; got != reason {
		t.Errorf("reason = %v, want %s", got, reason)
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
		ExpiresAt:             time.Now().Add(time.Hour),
	}); err != nil {
		t.Fatalf("CreatePlatformUserEmailChangeToken: %v", err)
	}
	return tokenID
}

func TestPlatformPasswordResetEmailRendersTheStoredRequest(t *testing.T) {
	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX01", "operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.EmailHandlerConfig{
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
func TestPlatformPasswordResetEmailSendsAnAddedOperatorTheirFirstPasswordLink(t *testing.T) {
	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX09", "new-operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "first-token", time.Now().Add(time.Hour))

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.EmailHandlerConfig{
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
func TestPlatformPasswordResetEmailSkipsAnAddedOperatorWhoIsNoLongerActive(t *testing.T) {
	for _, status := range []string{"suspended", "inactive"} {
		t.Run(status, func(t *testing.T) {
			pg, encryptor := newPlatformEmailEnv(t)
			operator := seedPlatformOperator(t, pg, "PLATOUTBOX12", "new-operator@example.com")
			setPlatformUserStatus(t, pg, operator.ID, status)
			addedTokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "first-token", time.Now().Add(time.Hour))

			renderer := &recordingPlatformRenderer{}
			mailer := &recordingPlatformMailer{}
			logger, logs := newAuthEmailDropLogger(t)
			handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.EmailHandlerConfig{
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
			assertAuthEmailDropLog(t, logs, added, addedTokenID.String(), "operator_not_active")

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
func TestPlatformPasswordResetEmailRefusesAnUnknownPurpose(t *testing.T) {
	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX10", "operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.EmailHandlerConfig{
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
func TestPlatformOperatorRoleGrantedEmailLinksToSignIn(t *testing.T) {
	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX11", "returning@example.com")

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformOperatorRoleGrantedEmailHandler(outbox.EmailHandlerConfig{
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

// The mail says the account can sign in, which a suspension or a deactivation
// made before it went out has made untrue.
func TestPlatformOperatorRoleGrantedEmailSkipsAnAccountThatIsNoLongerActive(t *testing.T) {
	for _, status := range []string{"suspended", "inactive"} {
		t.Run(status, func(t *testing.T) {
			pg, encryptor := newPlatformEmailEnv(t)
			operator := seedPlatformOperator(t, pg, "PLATOUTBOX13", "returning@example.com")
			setPlatformUserStatus(t, pg, operator.ID, status)

			renderer := &recordingPlatformRenderer{}
			mailer := &recordingPlatformMailer{}
			logger, logs := newAuthEmailDropLogger(t)
			handler := outbox.NewPlatformOperatorRoleGrantedEmailHandler(outbox.EmailHandlerConfig{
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
			assertAuthEmailDropLog(t, logs, event, operator.ID.String(), "operator_not_active")
		})
	}
}

func TestPlatformOperatorRoleGrantedEmailFailsPermanentlyForAUserThatIsGone(t *testing.T) {
	pg, encryptor := newPlatformEmailEnv(t)

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformOperatorRoleGrantedEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformOperatorRoleGrantedEmail,
		outbox.PlatformOperatorRoleGrantedEmailPayload{PlatformUserID: uuid.Must(uuid.NewV7()).String()},
		"platform_operator_role_granted_email:"+uuid.Must(uuid.NewV7()).String())

	if err := handler(context.Background(), event); !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent failure", err)
	}
	if len(mailer.recipients) != 0 {
		t.Fatalf("sent %d, want none", len(mailer.recipients))
	}
}

// A second request deletes the pending rows, so the mail for the first one has
// nothing left to announce and must not go out.
func TestPlatformPasswordResetEmailSkipsASupersededRequest(t *testing.T) {
	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX02", "operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "stale-token", time.Now().Add(time.Hour))

	ctx := context.Background()
	if err := dbmodels.New(pg.DB).DeletePlatformUserPasswordResetTokensByUserID(ctx, operator.ID); err != nil {
		t.Fatalf("DeletePlatformUserPasswordResetTokensByUserID: %v", err)
	}

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer, PlatformAppURL: platformAppURL,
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
}

func TestPlatformPasswordResetEmailLogsAMismatchedTokenID(t *testing.T) {
	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATLOG00001", "operator@example.com")
	seedPlatformPasswordResetToken(t, pg, operator.ID, "reset-token", time.Now().Add(time.Hour))
	wantTokenID := uuid.Must(uuid.NewV7())

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	logger, logs := newAuthEmailDropLogger(t)
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.EmailHandlerConfig{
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
	assertAuthEmailDropLog(t, logs, event, wantTokenID.String(), "token_id_mismatch")
}

// A platform default locale no catalog covers will not start rendering after a
// retry, so the event fails permanently instead of looping.
func TestPlatformPasswordResetEmailFailsPermanentlyOnAnUnusableLocale(t *testing.T) {
	pg, encryptor := newPlatformEmailEnv(t)
	seedPlatformConfig(t, pg, "UTC", "fr")
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX03", "operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.EmailHandlerConfig{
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
func TestPlatformPasswordResetEmailRetriesWithoutASecretManager(t *testing.T) {
	pg, _ := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX08", "operator@example.com")
	tokenID := seedPlatformPasswordResetToken(t, pg, operator.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.EmailHandlerConfig{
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
func TestPlatformEmailChangeConfirmationEmailAddressesTheSideItsTokenBelongsTo(t *testing.T) {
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
			handler := outbox.NewPlatformEmailChangeConfirmationEmailHandler(outbox.EmailHandlerConfig{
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

func TestPlatformEmailChangedNoticeEmailGoesToThePreviousAddress(t *testing.T) {
	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX05", "operator@example.com")
	tokenID := seedPlatformEmailChangeToken(t, pg, operator.ID, "operator@example.com", "moved@example.com", "current-token", "new-token")

	ctx := context.Background()
	if err := dbmodels.New(pg.DB).MarkPlatformUserEmailChangeCompleted(ctx, tokenID); err != nil {
		t.Fatalf("MarkPlatformUserEmailChangeCompleted: %v", err)
	}

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformEmailChangedNoticeEmailHandler(outbox.EmailHandlerConfig{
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
func TestPlatformAuthEmailFailsPermanentlyOnATenantScopedEvent(t *testing.T) {
	pg, encryptor := newPlatformEmailEnv(t)
	tenant := pg.SeedTenant(t, "PLATOUTBOX06", "platform-outbox.example.com", "Platform Outbox Tenant")

	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformPasswordResetEmailHandler(outbox.EmailHandlerConfig{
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
func TestWorkerDeliversTenantlessPlatformPasswordResetEmail(t *testing.T) {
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
	handlers := outbox.DefaultRegistry()
	handlers.Register(outbox.EventTypePlatformPasswordResetEmail, outbox.NewPlatformPasswordResetEmailHandler(outbox.EmailHandlerConfig{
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

func TestPlatformMfaChangedNoticeEmailGoesToTheOperator(t *testing.T) {
	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX20", "operator@example.com")

	renderer := &recordingPlatformRenderer{}
	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformMfaChangedNoticeEmailHandler(outbox.EmailHandlerConfig{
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

// An operator holds no passkeys, so the console has no copy for a passkey
// change and the event will not become sendable on a retry.
func TestPlatformMfaChangedNoticeEmailFailsPermanentlyOnAPasskeyChange(t *testing.T) {
	pg, encryptor := newPlatformEmailEnv(t)
	operator := seedPlatformOperator(t, pg, "PLATOUTBOX21", "operator@example.com")

	mailer := &recordingPlatformMailer{}
	handler := outbox.NewPlatformMfaChangedNoticeEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: &recordingPlatformRenderer{}, PlatformAppURL: platformAppURL,
	})
	event := newPlatformOutboxEvent(t, outbox.EventTypePlatformMfaChangedNoticeEmail,
		outbox.PlatformMfaChangedNoticeEmailPayload{
			PlatformUserID: operator.ID.String(),
			Change:         "passkey_registered",
			ChangedAt:      "2030-01-15T12:00:00Z",
		},
		"platform_mfa_changed_notice_email:"+uuid.Must(uuid.NewV7()).String())

	if err := handler(context.Background(), event); !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent failure", err)
	}
	if len(mailer.recipients) != 0 {
		t.Fatalf("sent %d, want none", len(mailer.recipients))
	}
}
