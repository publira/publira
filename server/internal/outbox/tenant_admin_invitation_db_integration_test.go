package outbox_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/netip"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/emailrenderer"
	"github.com/publira/publira/server/internal/emailsettings"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/publicaddr"
	"github.com/publira/publira/server/internal/secretcrypto"
	internalsmtp "github.com/publira/publira/server/internal/smtp"
	"github.com/publira/publira/server/internal/tenantorigin"
	"github.com/publira/publira/server/internal/testutil"
)

type invitationRendererStub struct{}

func (invitationRendererStub) Render(context.Context, emailrenderer.Request) (emailrenderer.Email, error) {
	return emailrenderer.Email{HTML: "<p>Invitation</p>"}, nil
}

type retryingInvitationMailer struct {
	internalsmtp.RenderedSender
	attempts atomic.Int32
}

func (m *retryingInvitationMailer) SendRenderedEmail(context.Context, emailsettings.SMTPSettings, string, internalsmtp.RenderedEmail) error {
	if m.attempts.Add(1) == 1 {
		return errors.New("smtp unavailable")
	}
	return nil
}

func TestDBWorkerRetriesTenantAdminInvitationEmail(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXINV001", "outbox-invitation.example.com", "Outbox Invitation Tenant")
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

	token := "invite-token"
	invitation, err := queries.CreateTenantAdminInvitation(ctx, dbmodels.CreateTenantAdminInvitationParams{
		ID: uuid.Must(uuid.NewV7()), TenantID: tenant.ID, Email: "admin@example.com",
		TokenHash: auth.HashToken(token), ExpiresAt: time.Now().Add(time.Hour), Role: auth.RoleTenantAdmin,
	})
	if err != nil {
		t.Fatalf("CreateTenantAdminInvitation: %v", err)
	}
	payload, err := json.Marshal(outbox.TenantAdminInvitationPayload{TenantID: tenant.ID.String(), InvitationID: invitation.ID.String(), Token: token})
	if err != nil {
		t.Fatalf("Marshal payload: %v", err)
	}
	event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID: uuid.Must(uuid.NewV7()), TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
		EventType: outbox.EventTypeTenantAdminInvitationEmail, Payload: payload,
		IdempotencyKey: "tenant-admin-invitation-retry", AvailableAt: time.Now().Add(-time.Second),
	})
	if err != nil {
		t.Fatalf("InsertOutboxEvent: %v", err)
	}

	mailer := &retryingInvitationMailer{}
	handlers := outbox.NewRegistry()
	handlers.Register(outbox.EventTypeTenantAdminInvitationEmail, outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: invitationRendererStub{},
	}))
	worker := startTestWorker(t, pg.DB, outbox.Config{Handlers: handlers})
	got := waitStatus(t, ctx, queries, event.ID, outbox.StatusDone)
	if got.Attempts != 1 {
		t.Fatalf("attempts = %d, want 1", got.Attempts)
	}
	if mailer.attempts.Load() != 2 {
		t.Fatalf("mailer attempts = %d, want 2", mailer.attempts.Load())
	}
	waitMetric(t, ctx, "retry", &worker.Metrics().Retry, 1)
	if strings.Contains(string(got.Payload), token) {
		t.Fatalf("done invitation payload still contains raw token: %s", got.Payload)
	}
	var body map[string]any
	if err := json.Unmarshal(got.Payload, &body); err != nil {
		t.Fatalf("decode done payload: %v", err)
	}
	if _, ok := body["token"]; ok {
		t.Fatalf("done invitation payload still has token key: %s", got.Payload)
	}
	if body["tenant_id"] != tenant.ID.String() {
		t.Fatalf("done invitation payload tenant_id = %v", body["tenant_id"])
	}
	if body["invitation_id"] != invitation.ID.String() {
		t.Fatalf("done invitation payload invitation_id = %v", body["invitation_id"])
	}
}

type refusingInvitationMailer struct {
	internalsmtp.RenderedSender
	attempts atomic.Int32
}

func (m *refusingInvitationMailer) SendRenderedEmail(context.Context, emailsettings.SMTPSettings, string, internalsmtp.RenderedEmail) error {
	m.attempts.Add(1)
	return &internalsmtp.RecipientRefusedError{Code: 550, Err: errors.New("550 5.1.1 mailbox unavailable")}
}

// A mail whose one recipient the server refuses for good is tried once and
// finished, rather than retried for its whole budget and marked dead: a bounce
// is not an outage, and nothing an operator does would deliver it.
func TestDBWorkerFinishesAnInvitationEmailWhoseRecipientIsRefusedForGood(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXINV013", "outbox-invitation-refused.example.com", "Outbox Invitation Tenant")
	encryptor := newInvitationEncryptor(t)
	seedPlatformSMTPConfig(t, pg, encryptor)
	event := seedInvitationEvent(t, pg, tenant, "tenant-admin-invitation-refused")

	mailer := &refusingInvitationMailer{}
	handlers := outbox.NewRegistry()
	handlers.Register(outbox.EventTypeTenantAdminInvitationEmail, outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: invitationRendererStub{},
	}))
	worker := startTestWorker(t, pg.DB, outbox.Config{Handlers: handlers})

	got := waitStatus(t, ctx, dbmodels.New(pg.DB), event.ID, outbox.StatusDone)
	if got.Attempts != 0 {
		t.Fatalf("attempts = %d, want 0", got.Attempts)
	}
	if n := mailer.attempts.Load(); n != 1 {
		t.Fatalf("mailer attempts = %d, want 1", n)
	}
	if n := worker.Metrics().Retry.Load(); n != 0 {
		t.Fatalf("retry metric = %d, want 0", n)
	}
	if n := worker.Metrics().Dead.Load(); n != 0 {
		t.Fatalf("dead metric = %d, want 0", n)
	}
}

// recordingInvitationRenderer captures what the handler asked for, so a test can
// assert which language the invitation was rendered in.
type recordingInvitationRenderer struct{ requests []emailrenderer.Request }

func (r *recordingInvitationRenderer) Render(_ context.Context, request emailrenderer.Request) (emailrenderer.Email, error) {
	r.requests = append(r.requests, request)
	return emailrenderer.Email{HTML: "<p>Invitation</p>"}, nil
}

type recordingInvitationMailer struct {
	internalsmtp.RenderedSender
	sent int
}

func (m *recordingInvitationMailer) SendRenderedEmail(context.Context, emailsettings.SMTPSettings, string, internalsmtp.RenderedEmail) error {
	m.sent++
	return nil
}

func newInvitationEncryptor(t *testing.T) secretcrypto.SecretManager {
	t.Helper()

	encryptor, err := secretcrypto.NewManager(map[string][]byte{"test": make([]byte, 32)}, "test")
	if err != nil {
		t.Fatalf("NewManager: %v", err)
	}
	return encryptor
}

// seedPlatformSMTPConfig gives the handler somewhere to send through. A test
// that leaves it out is exercising an invitation whose delivery settings cannot
// be resolved.
func seedPlatformSMTPConfig(t *testing.T, pg *testutil.PostgresEnv, encryptor secretcrypto.SecretManager) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	password, err := encryptor.EncryptString(secretcrypto.ForPlatform(secretcrypto.PurposePlatformSMTPPassword), "smtp-password")
	if err != nil {
		t.Fatalf("EncryptString: %v", err)
	}
	if _, err := dbmodels.New(pg.DB).InsertPlatformSMTPConfig(ctx, dbmodels.InsertPlatformSMTPConfigParams{
		Host: "smtp.example.com", Port: 587, Username: "mailer", PasswordEncrypted: password,
		Encryption: "starttls", FromAddress: "no-reply@example.com",
	}); err != nil {
		t.Fatalf("InsertPlatformSMTPConfig: %v", err)
	}
}

// seedInvitationEvent prepares what the invitation handler reloads: the
// invitation itself and the outbox event carrying its token.
func seedInvitationEvent(t *testing.T, pg *testutil.PostgresEnv, tenant testutil.Tenant, idempotencyKey string) dbmodels.OutboxEvent {
	t.Helper()
	return seedInvitationEventAs(t, pg, tenant, idempotencyKey, auth.RoleTenantAdmin)
}

// seedInvitationEventAs is [seedInvitationEvent] for an invitation granting role.
func seedInvitationEventAs(t *testing.T, pg *testutil.PostgresEnv, tenant testutil.Tenant, idempotencyKey, role string) dbmodels.OutboxEvent {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	queries := dbmodels.New(pg.DB)
	token := "invite-token"
	invitation, err := queries.CreateTenantAdminInvitation(ctx, dbmodels.CreateTenantAdminInvitationParams{
		ID: uuid.Must(uuid.NewV7()), TenantID: tenant.ID, Email: "admin@example.com",
		TokenHash: auth.HashToken(token), ExpiresAt: time.Now().Add(time.Hour), Role: role,
	})
	if err != nil {
		t.Fatalf("CreateTenantAdminInvitation: %v", err)
	}
	payload, err := json.Marshal(outbox.TenantAdminInvitationPayload{TenantID: tenant.ID.String(), InvitationID: invitation.ID.String(), Token: token})
	if err != nil {
		t.Fatalf("Marshal payload: %v", err)
	}
	event, err := queries.InsertOutboxEvent(ctx, dbmodels.InsertOutboxEventParams{
		ID: uuid.Must(uuid.NewV7()), TenantID: uuid.NullUUID{UUID: tenant.ID, Valid: true},
		EventType: outbox.EventTypeTenantAdminInvitationEmail, Payload: payload,
		IdempotencyKey: idempotencyKey, AvailableAt: time.Now(),
	})
	if err != nil {
		t.Fatalf("InsertOutboxEvent: %v", err)
	}
	return event
}

// The mail is told the role the invitation grants, for its copy to name.
func TestDBTenantAdminInvitationEmailCarriesTheRoleItGrants(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "OUTBOXINV010", "outbox-role.example.com", "Outbox Role Tenant")
	setTenantDefaultLocale(t, pg, tenant.ID, "en")
	encryptor := newInvitationEncryptor(t)
	seedPlatformSMTPConfig(t, pg, encryptor)
	event := seedInvitationEventAs(t, pg, tenant, "tenant-admin-invitation-role", auth.RoleTenantEditor)

	renderer := &recordingInvitationRenderer{}
	handler := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: &recordingInvitationMailer{}, Renderer: renderer,
	})
	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 || renderer.requests[0].Data["role"] != auth.RoleTenantEditor {
		t.Fatalf("render requests = %+v, want one naming %s", renderer.requests, auth.RoleTenantEditor)
	}
}

// setTenantDefaultLocale writes a value the API would refuse, which is the only
// way a tenant row can come to name a locale no catalog covers. The set the
// site offers names it too, as the schema requires of any default.
func setTenantDefaultLocale(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, defaultLocale string) {
	t.Helper()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := pg.DB.ExecContext(ctx, `
		UPDATE tenants
		SET default_locale = $2::text,
			supported_locales = CASE WHEN $2::text = ANY (supported_locales) THEN supported_locales ELSE supported_locales || $2::text END
		WHERE id = $1
	`, tenantID, defaultLocale); err != nil {
		t.Fatalf("update tenants.default_locale: %v", err)
	}
}

// The invitation is worded in the language the tenant saved. The job has no
// request of its own to take one from, which is exactly why it must not invent
// one.
func TestDBTenantAdminInvitationEmailUsesTheTenantDefaultLocale(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "OUTBOXINV003", "outbox-locale.example.com", "Outbox Locale Tenant")
	setTenantDefaultLocale(t, pg, tenant.ID, "en")
	encryptor := newInvitationEncryptor(t)
	seedPlatformSMTPConfig(t, pg, encryptor)
	event := seedInvitationEvent(t, pg, tenant, "tenant-admin-invitation-locale")

	renderer := &recordingInvitationRenderer{}
	handler := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: &recordingInvitationMailer{}, Renderer: renderer,
	})
	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	if renderer.requests[0].Locale != "en" {
		t.Fatalf("render locale = %q, want the stored en", renderer.requests[0].Locale)
	}
}

// The invitation link uses the configured scheme and the console host.
func TestDBTenantAdminInvitationEmailLinksTheDeploymentOrigin(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "OUTBOXINV006", "outbox-origin.example.com:3180", "Outbox Origin Tenant")
	encryptor := newInvitationEncryptor(t)
	seedPlatformSMTPConfig(t, pg, encryptor)
	event := seedInvitationEvent(t, pg, tenant, "tenant-admin-invitation-origin")

	renderer := &recordingInvitationRenderer{}
	handler := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: &recordingInvitationMailer{}, Renderer: renderer,
		TenantURLScheme: tenantorigin.HTTP,
	})
	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	want := "http://" + tenant.AdminDomain + "/accept-invite?token=invite-token"
	if url, _ := renderer.requests[0].Data["invite_url"].(string); url != want {
		t.Fatalf("invite_url = %v, want %s", renderer.requests[0].Data["invite_url"], want)
	}
}

// An invitation that can no longer be accepted through the link the event
// carries is not mailed: one accepted, canceled, or expired since, and one
// resent since, whose earlier event still holds the token the resend replaced.
// The handler reads the invitation within the event's tenant, so another
// tenant's invitation is one it does not find.
func TestDBTenantAdminInvitationEmailDropsAnInvitationItMustNotSend(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	encryptor := newInvitationEncryptor(t)
	seedPlatformSMTPConfig(t, pg, encryptor)

	cases := []struct {
		name     string
		publicID string
		reason   string
		// prepare changes what the event names and answers the event to handle.
		prepare func(t *testing.T, ctx context.Context, tenant testutil.Tenant, event dbmodels.OutboxEvent, invitationID uuid.UUID) dbmodels.OutboxEvent
	}{
		{
			name:     "accepted",
			publicID: "INVDROP00001",
			reason:   "invitation_accepted",
			prepare: func(t *testing.T, ctx context.Context, tenant testutil.Tenant, event dbmodels.OutboxEvent, invitationID uuid.UUID) dbmodels.OutboxEvent {
				if _, err := dbmodels.New(pg.DB).MarkTenantAdminInvitationAccepted(ctx, dbmodels.MarkTenantAdminInvitationAcceptedParams{TenantID: tenant.ID, ID: invitationID}); err != nil {
					t.Fatalf("MarkTenantAdminInvitationAccepted: %v", err)
				}
				return event
			},
		},
		{
			name:     "canceled",
			publicID: "INVDROP00002",
			reason:   "invitation_canceled",
			prepare: func(t *testing.T, ctx context.Context, tenant testutil.Tenant, event dbmodels.OutboxEvent, invitationID uuid.UUID) dbmodels.OutboxEvent {
				if _, err := dbmodels.New(pg.DB).CancelTenantAdminInvitation(ctx, dbmodels.CancelTenantAdminInvitationParams{TenantID: tenant.ID, ID: invitationID}); err != nil {
					t.Fatalf("CancelTenantAdminInvitation: %v", err)
				}
				return event
			},
		},
		{
			name:     "expired",
			publicID: "INVDROP00003",
			reason:   "token_expired",
			prepare: func(t *testing.T, ctx context.Context, _ testutil.Tenant, event dbmodels.OutboxEvent, invitationID uuid.UUID) dbmodels.OutboxEvent {
				if _, err := pg.DB.ExecContext(ctx, `UPDATE tenant_admin_invitations SET expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`, invitationID); err != nil {
					t.Fatalf("expire invitation: %v", err)
				}
				return event
			},
		},
		{
			name:     "resent",
			publicID: "INVDROP00004",
			reason:   "token_mismatch",
			prepare: func(t *testing.T, ctx context.Context, tenant testutil.Tenant, event dbmodels.OutboxEvent, _ uuid.UUID) dbmodels.OutboxEvent {
				if _, err := dbmodels.New(pg.DB).UpdateTenantAdminInvitationForResend(ctx, dbmodels.UpdateTenantAdminInvitationForResendParams{
					TenantID: tenant.ID, Email: "admin@example.com", TokenHash: auth.HashToken("resent-token"),
					ExpiresAt: time.Now().Add(time.Hour), Role: auth.RoleTenantAdmin,
				}); err != nil {
					t.Fatalf("UpdateTenantAdminInvitationForResend: %v", err)
				}
				return event
			},
		},
		{
			name:     "another tenant's invitation",
			publicID: "INVDROP00005",
			reason:   "invitation_not_found",
			prepare: func(t *testing.T, _ context.Context, _ testutil.Tenant, _ dbmodels.OutboxEvent, invitationID uuid.UUID) dbmodels.OutboxEvent {
				otherTenant := pg.SeedTenant(t, "INVDROP00006", "invdrop00006.example.com", "Outbox Drop Other Tenant")
				return newReaderOutboxEvent(t, otherTenant.ID, outbox.EventTypeTenantAdminInvitationEmail,
					outbox.TenantAdminInvitationPayload{TenantID: otherTenant.ID.String(), InvitationID: invitationID.String(), Token: "invite-token"},
					"tenant-admin-invitation-drop-other-tenant")
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			tenant := pg.SeedTenant(t, tc.publicID, strings.ToLower(tc.publicID)+".example.com", "Outbox Drop Tenant")
			seeded := seedInvitationEvent(t, pg, tenant, "tenant-admin-invitation-drop-"+tc.publicID)
			var payload outbox.TenantAdminInvitationPayload
			if err := json.Unmarshal(seeded.Payload, &payload); err != nil {
				t.Fatalf("decode invitation payload: %v", err)
			}
			event := tc.prepare(t, ctx, tenant, seeded, uuid.MustParse(payload.InvitationID))

			renderer := &recordingInvitationRenderer{}
			mailer := &recordingInvitationMailer{}
			logger, logs := newDropLogger(t)
			handler := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer,
			})
			if err := handler(ctx, event); err != nil {
				t.Fatalf("handler: %v", err)
			}
			if len(renderer.requests) != 0 || mailer.sent != 0 {
				t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), mailer.sent)
			}
			assertDropLog(t, logs, event, payload.InvitationID, tc.reason)
		})
	}
}

// An invitation removed before the worker reached it has no link left to send,
// and the event is done with a warning rather than dead.
func TestDBTenantAdminInvitationEmailLogsAnInvitationThatIsGone(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "INVLOG000002", "outbox-gone.example.com", "Outbox Gone Tenant")
	encryptor := newInvitationEncryptor(t)
	seedPlatformSMTPConfig(t, pg, encryptor)
	event := seedInvitationEvent(t, pg, tenant, "tenant-admin-invitation-gone")

	var payload outbox.TenantAdminInvitationPayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		t.Fatalf("decode invitation payload: %v", err)
	}
	if _, err := pg.DB.ExecContext(context.Background(), `DELETE FROM tenant_admin_invitations WHERE id = $1`, payload.InvitationID); err != nil {
		t.Fatalf("delete invitation: %v", err)
	}

	mailer := &recordingInvitationMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: &recordingInvitationRenderer{},
	})
	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if mailer.sent != 0 {
		t.Fatalf("sent %d, want none", mailer.sent)
	}
	assertDropLog(t, logs, event, payload.InvitationID, "invitation_not_found")
}

// A tenant naming a locale no catalog covers will not start rendering after a
// retry, and mailing the invitee in another language is not the fallback: the
// event fails permanently, for an operator to look at.
func TestDBTenantAdminInvitationEmailFailsPermanentlyOnAnUnusableLocale(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "OUTBOXINV004", "outbox-bad-locale.example.com", "Outbox Bad Locale Tenant")
	setTenantDefaultLocale(t, pg, tenant.ID, "fr")
	encryptor := newInvitationEncryptor(t)
	seedPlatformSMTPConfig(t, pg, encryptor)
	event := seedInvitationEvent(t, pg, tenant, "tenant-admin-invitation-bad-locale")

	renderer := &recordingInvitationRenderer{}
	mailer := &recordingInvitationMailer{}
	handler := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	err := handler(context.Background(), event)
	if err == nil {
		t.Fatal("handler returned no error for a tenant locale no catalog covers")
	}
	if !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent failure", err)
	}
	if len(renderer.requests) != 0 {
		t.Fatalf("render requests = %d, want none", len(renderer.requests))
	}
	if mailer.sent != 0 {
		t.Fatalf("mails sent = %d, want none", mailer.sent)
	}
}

// The locale is resolved before the SMTP settings, so an outage that would fail
// retriably cannot disguise a tenant locale that no retry can fix. Without that
// ordering this event would be retried forever on the SMTP error alone.
func TestDBTenantAdminInvitationEmailFailsPermanentlyOnAnUnusableLocaleWithoutSMTPSettings(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	tenant := pg.SeedTenant(t, "OUTBOXINV005", "outbox-no-smtp.example.com", "Outbox No SMTP Tenant")
	setTenantDefaultLocale(t, pg, tenant.ID, "fr")
	event := seedInvitationEvent(t, pg, tenant, "tenant-admin-invitation-no-smtp")

	renderer := &recordingInvitationRenderer{}
	mailer := &recordingInvitationMailer{}
	handler := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Encryptor: newInvitationEncryptor(t), Mailer: mailer, Renderer: renderer,
	})
	err := handler(context.Background(), event)
	if err == nil {
		t.Fatal("handler returned no error for a tenant locale no catalog covers")
	}
	if !outbox.IsPermanent(err) {
		t.Fatalf("handler error = %v, want a permanent failure rather than a retriable SMTP one", err)
	}
	if mailer.sent != 0 {
		t.Fatalf("mails sent = %d, want none", mailer.sent)
	}
}

// A relay that takes no credentials is saved with no username, and the worker
// sends through it without authenticating or opening a password.
func TestDBTenantAdminInvitationEmailGoesThroughARelayWithoutCredentials(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXINV007", "outbox-relay.example.com", "Outbox Relay Tenant")
	relay := testutil.StartSMTPRelay(t)
	if _, err := dbmodels.New(pg.DB).InsertPlatformSMTPConfig(ctx, dbmodels.InsertPlatformSMTPConfigParams{
		Host: relay.Host, Port: relay.Port, Encryption: "none", FromAddress: "no-reply@example.com",
	}); err != nil {
		t.Fatalf("InsertPlatformSMTPConfig: %v", err)
	}
	event := seedInvitationEvent(t, pg, tenant, "tenant-admin-invitation-relay")

	handler := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Mailer: internalsmtp.NewClient(), Renderer: invitationRendererStub{},
	})
	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if got := len(relay.Messages()); got != 1 {
		t.Fatalf("messages the relay took = %d, want 1", got)
	}
}

// A worker started without an SMTP client, and a platform whose SMTP settings
// are not saved yet, are both for an operator to put right, so the mail waits
// for them without spending an attempt and goes out once both are there.
func TestDBTenantAdminInvitationEmailWaitsForTheSMTPClientAndSettings(t *testing.T) {
	t.Parallel()
	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXINV012", "outbox-smtp-later.example.com", "Outbox SMTP Later Tenant")
	event := seedInvitationEvent(t, pg, tenant, "tenant-admin-invitation-smtp-later")

	withoutClient := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Renderer: invitationRendererStub{},
	})
	if err := withoutClient(ctx, event); !outbox.IsBlocked(err) {
		t.Fatalf("handler without an smtp client = %v, want it blocked", err)
	}
	withClient := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Mailer: internalsmtp.NewClient(), Renderer: invitationRendererStub{},
	})
	if err := withClient(ctx, event); !outbox.IsBlocked(err) {
		t.Fatalf("handler before the platform's smtp settings are saved = %v, want it blocked", err)
	}

	relay := testutil.StartSMTPRelay(t)
	if _, err := dbmodels.New(pg.DB).InsertPlatformSMTPConfig(ctx, dbmodels.InsertPlatformSMTPConfigParams{
		Host: relay.Host, Port: relay.Port, Encryption: "none", FromAddress: "no-reply@example.com",
	}); err != nil {
		t.Fatalf("InsertPlatformSMTPConfig: %v", err)
	}
	if err := withClient(ctx, event); err != nil {
		t.Fatalf("handler once the settings are saved: %v", err)
	}
	if got := len(relay.Messages()); got != 1 {
		t.Fatalf("messages the relay took = %d, want 1", got)
	}
}

// A tenant's own SMTP server may be such a relay too, saved with no username
// and no password. The tenant chose its host, so one on the loopback address
// is reached only once the operator allows that address.
func TestDBTenantAdminInvitationEmailGoesThroughTheTenantsOwnRelay(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	tenant := pg.SeedTenant(t, "OUTBOXINV011", "outbox-tenant-relay.example.com", "Outbox Tenant Relay")
	relay := testutil.StartSMTPRelay(t)
	if _, err := dbmodels.New(pg.DB).InsertTenantSMTPConfig(ctx, dbmodels.InsertTenantSMTPConfigParams{
		TenantID:            tenant.ID,
		SmtpOverrideEnabled: true,
		Host:                sql.NullString{String: relay.Host, Valid: true},
		Port:                sql.NullInt32{Int32: relay.Port, Valid: true},
		Encryption:          sql.NullString{String: "none", Valid: true},
		FromAddress:         sql.NullString{String: "tenant-mail@example.com", Valid: true},
	}); err != nil {
		t.Fatalf("InsertTenantSMTPConfig: %v", err)
	}
	event := seedInvitationEvent(t, pg, tenant, "tenant-admin-invitation-tenant-relay")

	refused := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Mailer: internalsmtp.NewClient(), Renderer: invitationRendererStub{},
	})
	if err := refused(ctx, event); !errors.Is(err, publicaddr.ErrRestricted) {
		t.Fatalf("handler without the relay's address allowed = %v, want %v", err, publicaddr.ErrRestricted)
	}
	if got := len(relay.Messages()); got != 0 {
		t.Fatalf("messages the relay took before its address was allowed = %d, want 0", got)
	}

	handler := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
		DB: pg.DB, Mailer: loopbackMailer(), Renderer: invitationRendererStub{},
	})
	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if got := len(relay.Messages()); got != 1 {
		t.Fatalf("messages the relay took = %d, want 1", got)
	}
}

// A tenant sending through its own SMTP account is named in From by the sender
// name it saved, and by its own name when it saved none, as the console says
// beside the field.
func TestDBTenantAdminInvitationEmailNamesTheTenantsOwnSender(t *testing.T) {
	t.Parallel()

	pg := testutil.StartIsolatedPostgres(t)

	cases := []struct {
		name     string
		publicID string
		fromName sql.NullString
		wantFrom string
	}{
		{
			name:     "empty sender name",
			publicID: "OUTBOXINV008",
			wantFrom: `From: "Outbox Sender Tenant" <tenant-mail@example.com>`,
		},
		{
			name:     "saved sender name",
			publicID: "OUTBOXINV009",
			fromName: sql.NullString{String: "Weekly Comics", Valid: true},
			wantFrom: `From: "Weekly Comics" <tenant-mail@example.com>`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()

			tenant := pg.SeedTenant(t, tc.publicID, strings.ToLower(tc.publicID)+".example.com", "Outbox Sender Tenant")
			server := testutil.StartSMTPServer(t)
			encryptor := newInvitationEncryptor(t)
			password, err := encryptor.EncryptString(secretcrypto.ForTenant(tenant.ID, secretcrypto.PurposeTenantSMTPPassword), "smtp-password")
			if err != nil {
				t.Fatalf("EncryptString: %v", err)
			}
			if _, err := dbmodels.New(pg.DB).InsertTenantSMTPConfig(ctx, dbmodels.InsertTenantSMTPConfigParams{
				TenantID:            tenant.ID,
				SmtpOverrideEnabled: true,
				Host:                sql.NullString{String: server.Host, Valid: true},
				Port:                sql.NullInt32{Int32: server.Port, Valid: true},
				Username:            sql.NullString{String: "tenant-mailer", Valid: true},
				PasswordEncrypted:   sql.NullString{String: password, Valid: true},
				Encryption:          sql.NullString{String: "starttls", Valid: true},
				FromName:            tc.fromName,
				FromAddress:         sql.NullString{String: "tenant-mail@example.com", Valid: true},
			}); err != nil {
				t.Fatalf("InsertTenantSMTPConfig: %v", err)
			}
			event := seedInvitationEvent(t, pg, tenant, "tenant-admin-invitation-sender-"+tc.publicID)

			handler := outbox.NewTenantAdminInvitationHandler(outbox.HandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Mailer: loopbackMailer(), Renderer: invitationRendererStub{},
			})
			if err := handler(ctx, event); err != nil {
				t.Fatalf("handler: %v", err)
			}
			messages := server.Messages()
			if len(messages) != 1 {
				t.Fatalf("messages the server took = %d, want 1", len(messages))
			}
			if !strings.Contains(messages[0], tc.wantFrom+"\r\n") {
				t.Fatalf("message headers do not carry %q:\n%s", tc.wantFrom, messages[0])
			}
		})
	}
}

// loopbackMailer is the worker's sender run with the loopback address allowed,
// where the test SMTP servers listen.
func loopbackMailer() *internalsmtp.Client {
	mailer := internalsmtp.NewClient()
	mailer.AllowedAddresses = []netip.Prefix{netip.MustParsePrefix("127.0.0.1/32")}
	return mailer
}
