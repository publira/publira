package outbox_test

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	"github.com/publira/publira/server/internal/secretcrypto"
	"github.com/publira/publira/server/internal/testutil"
)

// newAdminEmailEnv is a tenant with somewhere to send through, which is what
// every admin console auth mail needs before its own row is looked at. The
// admin rows live in the same token tables the reader handlers reload, so the
// seeding helpers are shared with the reader tests.
func newAdminEmailEnv(t *testing.T) (*testutil.PostgresEnv, testutil.Tenant, secretcrypto.SecretManager) {
	t.Helper()
	pg := testutil.StartIsolatedPostgres(t)
	tenant, encryptor := adminEmailEnvOn(t, pg)
	return pg, tenant, encryptor
}

// newIsolatedAdminEmailEnv is [newAdminEmailEnv] on a database of the test's
// own, for a test that calls t.Parallel and asserts no link, so the scheme the
// shell exports does not matter to it.
func newIsolatedAdminEmailEnv(t *testing.T) (*testutil.PostgresEnv, testutil.Tenant, secretcrypto.SecretManager) {
	t.Helper()

	pg := testutil.StartIsolatedPostgres(t)
	tenant, encryptor := adminEmailEnvOn(t, pg)
	return pg, tenant, encryptor
}

func adminEmailEnvOn(t *testing.T, pg *testutil.PostgresEnv) (testutil.Tenant, secretcrypto.SecretManager) {
	t.Helper()

	encryptor := newInvitationEncryptor(t)
	seedPlatformSMTPConfig(t, pg, encryptor)
	return pg.SeedTenant(t, "ADMINOUT0001", "admin-outbox.example.com", "Admin Outbox Tenant"), encryptor
}

func TestAdminPasswordResetEmailRendersTheStoredRequest(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB001", "admin@example.com", "Admin")
	tokenID := seedReaderPasswordResetToken(t, pg, tenant.ID, admin.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewAdminPasswordResetEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminPasswordResetEmail,
		outbox.AdminPasswordResetEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "reset-token"},
		"admin_password_reset_email:"+tokenID.String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "admin_console_password_reset" {
		t.Fatalf("template = %q, want admin_console_password_reset", request.Template)
	}
	if request.Locale != tenant.DefaultLocale {
		t.Fatalf("locale = %q, want the tenant's %q", request.Locale, tenant.DefaultLocale)
	}
	if url, _ := request.Data["reset_url"].(string); url != "https://"+tenant.AdminDomain+"/confirm-password?token=reset-token" {
		t.Fatalf("reset_url = %v, want a link into the admin domain", request.Data["reset_url"])
	}
	if request.Data["tenant_name"] != tenant.Name {
		t.Fatalf("tenant_name = %v, want %q", request.Data["tenant_name"], tenant.Name)
	}
	if _, ok := request.Data["expires_at"].(string); !ok {
		t.Fatalf("expires_at = %v, want an RFC3339 string", request.Data["expires_at"])
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != admin.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, admin.Email)
	}
	if mailer.emails[0].HTML == "" || mailer.emails[0].Text == "" {
		t.Fatalf("delivered email = %+v, want both alternatives", mailer.emails[0])
	}
}

// A second request deletes the pending rows, so the mail for the first one has
// nothing left to announce and must not go out.
func TestAdminPasswordResetEmailSkipsASupersededRequest(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB002", "admin@example.com", "Admin")
	tokenID := seedReaderPasswordResetToken(t, pg, tenant.ID, admin.ID, "stale-token", time.Now().Add(time.Hour))

	ctx := context.Background()
	if err := dbmodels.New(pg.DB).DeleteUserPasswordResetTokensByUserID(ctx, dbmodels.DeleteUserPasswordResetTokensByUserIDParams{TenantID: tenant.ID, UserID: admin.ID}); err != nil {
		t.Fatalf("DeleteUserPasswordResetTokensByUserID: %v", err)
	}

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewAdminPasswordResetEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminPasswordResetEmail,
		outbox.AdminPasswordResetEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "stale-token"},
		"admin_password_reset_email:"+tokenID.String())

	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
	assertDropLog(t, logs, event, tokenID.String(), "token_not_found")
}

// A link goes out only for the row the event was written for, while that row
// still waits for it: a payload whose token belongs to another row, a completed
// row, an expired one, or one of another tenant would each mail a link that is
// stale or not the administrator's.
func TestAdminAuthEmailsDropAStaleRequest(t *testing.T) {
	t.Parallel()
	seedAdmin := func(t *testing.T, pg *testutil.PostgresEnv, tenantID uuid.UUID, publicID, email string) uuid.UUID {
		t.Helper()
		return pg.SeedTenantAdmin(t, tenantID, publicID, email, "Admin").ID
	}
	assertTenantAuthLinkEmailsDropStaleRows(t, newIsolatedAdminEmailEnv, []tenantAuthLinkEmail{
		{
			name:        "password reset",
			newHandler:  outbox.NewAdminPasswordResetEmailHandler,
			seedUser:    seedAdmin,
			seedToken:   seedReaderPasswordResetToken,
			spend:       claimPasswordResetToken,
			spentReason: "token_completed",
			event: func(t *testing.T, tenantID, tokenID uuid.UUID, token string) dbmodels.OutboxEvent {
				return newReaderOutboxEvent(t, tenantID, outbox.EventTypeAdminPasswordResetEmail,
					outbox.AdminPasswordResetEmailPayload{TenantID: tenantID.String(), TokenID: tokenID.String(), Token: token},
					"admin_password_reset_email:"+tokenID.String())
			},
		},
		{
			name:        "email change confirmation",
			newHandler:  outbox.NewAdminEmailChangeConfirmationEmailHandler,
			seedUser:    seedAdmin,
			seedToken:   seedEmailChangeTokenAsLink,
			spend:       completeEmailChangeToken,
			spentReason: "token_completed",
			event: func(t *testing.T, tenantID, tokenID uuid.UUID, token string) dbmodels.OutboxEvent {
				return newReaderOutboxEvent(t, tenantID, outbox.EventTypeAdminEmailChangeConfirmationEmail,
					outbox.AdminEmailChangeConfirmationEmailPayload{TenantID: tenantID.String(), TokenID: tokenID.String(), Token: token},
					"admin_email_change_confirmation_email:"+tokenID.String()+":current_email")
			},
		},
	})
}

// A tenant locale no catalog covers will not start rendering after a retry, so
// the event fails permanently instead of looping.
func TestAdminPasswordResetEmailFailsPermanentlyOnAnUnusableLocale(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	setTenantDefaultLocale(t, pg, tenant.ID, "fr")
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB003", "admin@example.com", "Admin")
	tokenID := seedReaderPasswordResetToken(t, pg, tenant.ID, admin.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewAdminPasswordResetEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminPasswordResetEmail,
		outbox.AdminPasswordResetEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "reset-token"},
		"admin_password_reset_email:"+tokenID.String())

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

// An SMTP outage is a condition that clears on its own, so a delivery failure
// leaves the event pending rather than burning the administrator's only link.
func TestAdminPasswordResetEmailRetriesWhenDeliveryFails(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB004", "admin@example.com", "Admin")
	tokenID := seedReaderPasswordResetToken(t, pg, tenant.ID, admin.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{failure: errors.New("smtp is unreachable")}
	handler := outbox.NewAdminPasswordResetEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminPasswordResetEmail,
		outbox.AdminPasswordResetEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "reset-token"},
		"admin_password_reset_email:"+tokenID.String())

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
func TestAdminPasswordResetEmailRejectsAMismatchedTenant(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB005", "admin@example.com", "Admin")
	tokenID := seedReaderPasswordResetToken(t, pg, tenant.ID, admin.ID, "reset-token", time.Now().Add(time.Hour))

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewAdminPasswordResetEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminPasswordResetEmail,
		outbox.AdminPasswordResetEmailPayload{
			TenantID: uuid.Must(uuid.NewV7()).String(),
			TokenID:  tokenID.String(),
			Token:    "reset-token",
		},
		"admin_password_reset_email:"+tokenID.String())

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
func TestAdminEmailChangeConfirmationEmailAddressesTheSideItsTokenBelongsTo(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB006", "admin@example.com", "Admin")
	tokenID := seedReaderEmailChangeToken(t, pg, tenant.ID, admin.ID,
		"admin@example.com", "moved@example.com", "current-token", "new-token")

	cases := []struct {
		name          string
		token         string
		wantRecipient string
		wantKind      string
	}{
		{name: "current address", token: "current-token", wantRecipient: "admin@example.com", wantKind: "current_email"},
		{name: "new address", token: "new-token", wantRecipient: "moved@example.com", wantKind: "new_email"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			renderer := &recordingReaderRenderer{}
			mailer := &recordingReaderMailer{}
			handler := outbox.NewAdminEmailChangeConfirmationEmailHandler(outbox.EmailHandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
			})
			event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminEmailChangeConfirmationEmail,
				outbox.AdminEmailChangeConfirmationEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: tc.token},
				"admin_email_change_confirmation_email:"+tokenID.String()+":"+tc.wantKind)

			if err := handler(context.Background(), event); err != nil {
				t.Fatalf("handler: %v", err)
			}
			if len(renderer.requests) != 1 {
				t.Fatalf("render requests = %d, want 1", len(renderer.requests))
			}
			request := renderer.requests[0]
			if request.Template != "admin_console_email_change_confirmation" {
				t.Fatalf("template = %q", request.Template)
			}
			if kind, _ := request.Data["recipient_kind"].(string); kind != tc.wantKind {
				t.Fatalf("recipient_kind = %v, want %s", request.Data["recipient_kind"], tc.wantKind)
			}
			if url, _ := request.Data["confirm_url"].(string); url != "https://"+tenant.AdminDomain+"/confirm-email?token="+tc.token {
				t.Fatalf("confirm_url = %v, want a link into the admin domain", request.Data["confirm_url"])
			}
			if request.Data["current_email"] != "admin@example.com" || request.Data["new_email"] != "moved@example.com" {
				t.Fatalf("addresses = %v / %v", request.Data["current_email"], request.Data["new_email"])
			}
			if request.Data["tenant_name"] != tenant.Name {
				t.Fatalf("tenant_name = %v, want %q", request.Data["tenant_name"], tenant.Name)
			}
			if len(mailer.recipients) != 1 || mailer.recipients[0] != tc.wantRecipient {
				t.Fatalf("recipients = %v, want [%s]", mailer.recipients, tc.wantRecipient)
			}
		})
	}
}

// A second request deletes the pending rows, so the mail for the first one has
// nothing left to invite anyone to confirm.
func TestAdminEmailChangeConfirmationEmailSkipsASupersededRequest(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB007", "admin@example.com", "Admin")
	tokenID := seedReaderEmailChangeToken(t, pg, tenant.ID, admin.ID,
		"admin@example.com", "moved@example.com", "stale-current", "stale-new")

	ctx := context.Background()
	if err := dbmodels.New(pg.DB).DeleteUserEmailChangeTokensByUserID(ctx, dbmodels.DeleteUserEmailChangeTokensByUserIDParams{TenantID: tenant.ID, UserID: admin.ID}); err != nil {
		t.Fatalf("DeleteUserEmailChangeTokensByUserID: %v", err)
	}

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewAdminEmailChangeConfirmationEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminEmailChangeConfirmationEmail,
		outbox.AdminEmailChangeConfirmationEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String(), Token: "stale-current"},
		"admin_email_change_confirmation_email:"+tokenID.String()+":current_email")

	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
	assertDropLog(t, logs, event, tokenID.String(), "token_not_found")
}

func TestAdminEmailChangedNoticeEmailGoesToThePreviousAddress(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB008", "admin@example.com", "Admin")
	tokenID := seedReaderEmailChangeToken(t, pg, tenant.ID, admin.ID,
		"admin@example.com", "moved@example.com", "current-token", "new-token")

	ctx := context.Background()
	if err := dbmodels.New(pg.DB).MarkUserEmailChangeCompleted(ctx, dbmodels.MarkUserEmailChangeCompletedParams{TenantID: tenant.ID, ID: tokenID}); err != nil {
		t.Fatalf("MarkUserEmailChangeCompleted: %v", err)
	}

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewAdminEmailChangedNoticeEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminEmailChangedNoticeEmail,
		outbox.AdminEmailChangedNoticeEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String()},
		"admin_email_changed_notice_email:"+tokenID.String())

	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "admin_console_email_changed_notice" {
		t.Fatalf("template = %q", request.Template)
	}
	if request.Data["previous_email"] != "admin@example.com" || request.Data["new_email"] != "moved@example.com" {
		t.Fatalf("addresses = %v / %v", request.Data["previous_email"], request.Data["new_email"])
	}
	if request.Data["tenant_name"] != tenant.Name {
		t.Fatalf("tenant_name = %v, want %q", request.Data["tenant_name"], tenant.Name)
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != "admin@example.com" {
		t.Fatalf("recipients = %v, want [admin@example.com]", mailer.recipients)
	}
}

// An administrator whose account was deleted after the change takes the change
// request with it, and there is nobody left to tell: the event is done with a
// warning rather than dead.
func TestAdminEmailChangedNoticeEmailSkipsARequestThatIsGone(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB010", "admin@example.com", "Admin")
	tokenID := seedReaderEmailChangeToken(t, pg, tenant.ID, admin.ID,
		"admin@example.com", "moved@example.com", "gone-current-token", "gone-new-token")

	ctx := context.Background()
	if err := dbmodels.New(pg.DB).MarkUserEmailChangeCompleted(ctx, dbmodels.MarkUserEmailChangeCompletedParams{TenantID: tenant.ID, ID: tokenID}); err != nil {
		t.Fatalf("MarkUserEmailChangeCompleted: %v", err)
	}
	if _, err := pg.DB.ExecContext(ctx, `DELETE FROM users WHERE id = $1`, admin.ID); err != nil {
		t.Fatalf("delete the administrator: %v", err)
	}

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewAdminEmailChangedNoticeEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminEmailChangedNoticeEmail,
		outbox.AdminEmailChangedNoticeEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String()},
		"admin_email_changed_notice_email:"+tokenID.String())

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
func TestAdminEmailChangedNoticeEmailFailsPermanentlyOnAnIncompleteRequest(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB009", "admin@example.com", "Admin")
	tokenID := seedReaderEmailChangeToken(t, pg, tenant.ID, admin.ID,
		"admin@example.com", "moved@example.com", "current-token", "new-token")

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewAdminEmailChangedNoticeEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminEmailChangedNoticeEmail,
		outbox.AdminEmailChangedNoticeEmailPayload{TenantID: tenant.ID.String(), TokenID: tokenID.String()},
		"admin_email_changed_notice_email:"+tokenID.String())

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

// Whoever set the password from a reset link already knows it, so the one link
// the notice carries is the console's reset form, which takes no token: the way
// back in for the owner of the mailbox.
func TestAdminPasswordChangedNoticeEmailGoesToTheAccountOwner(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB020", "admin@example.com", "Admin")

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewAdminPasswordChangedNoticeEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminPasswordChangedNoticeEmail,
		outbox.AdminPasswordChangedNoticeEmailPayload{TenantID: tenant.ID.String(), UserID: admin.ID.String()},
		outbox.AdminPasswordChangedNoticeEmailIdempotencyKey(admin.ID, 2))

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "admin_console_password_changed_notice" {
		t.Fatalf("template = %q", request.Template)
	}
	if url, _ := request.Data["reset_url"].(string); url != "https://"+tenant.AdminDomain+"/forgot-password" {
		t.Fatalf("reset_url = %v, want the reset form on the admin domain", request.Data["reset_url"])
	}
	if request.Data["email"] != admin.Email {
		t.Fatalf("email = %v, want %s", request.Data["email"], admin.Email)
	}
	if request.Data["tenant_name"] != tenant.Name {
		t.Fatalf("tenant_name = %v, want %q", request.Data["tenant_name"], tenant.Name)
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != admin.Email {
		t.Fatalf("recipients = %v, want [%s]", mailer.recipients, admin.Email)
	}
}

// The member a payload names is looked up among the members of the event's
// tenant, and one deleted since, or another tenant's, has nobody to tell.
func TestAdminPasswordChangedNoticeEmailSkipsAnAccountItDoesNotHave(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	otherTenant := pg.SeedTenant(t, "ADMINOUT0003", "admin-outbox-password.example.com", "Other Password Tenant")
	other := pg.SeedTenantAdmin(t, otherTenant.ID, "ADMINOUTB021", "other@example.com", "Other")

	for name, userID := range map[string]uuid.UUID{
		"deleted":          uuid.Must(uuid.NewV7()),
		"another tenant's": other.ID,
	} {
		t.Run(name, func(t *testing.T) {
			renderer := &recordingReaderRenderer{}
			mailer := &recordingReaderMailer{}
			logger, logs := newDropLogger(t)
			handler := outbox.NewAdminPasswordChangedNoticeEmailHandler(outbox.EmailHandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer,
			})
			event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminPasswordChangedNoticeEmail,
				outbox.AdminPasswordChangedNoticeEmailPayload{TenantID: tenant.ID.String(), UserID: userID.String()},
				outbox.AdminPasswordChangedNoticeEmailIdempotencyKey(userID, 2))

			if err := handler(context.Background(), event); err != nil {
				t.Fatalf("handler: %v", err)
			}
			if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
				t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
			}
			assertDropLog(t, logs, event, userID.String(), "user_not_found")
		})
	}
}

// The notice goes to the address the account holds when it is sent, which an
// address change confirmed in between has moved, and names what changed and
// when.
func TestAdminMfaChangedNoticeEmailGoesToTheCurrentAddress(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB010", "admin@example.com", "Admin")
	ctx := context.Background()
	if _, err := pg.DB.ExecContext(ctx, `UPDATE users SET email = 'moved@example.com' WHERE id = $1`, admin.ID); err != nil {
		t.Fatalf("move the address: %v", err)
	}

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	handler := outbox.NewAdminMfaChangedNoticeEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminMfaChangedNoticeEmail,
		outbox.AdminMfaChangedNoticeEmailPayload{
			TenantID:  tenant.ID.String(),
			UserID:    admin.ID.String(),
			Change:    "passkey_removed",
			ChangedAt: "2030-01-15T12:00:00Z",
		},
		"admin_mfa_changed_notice_email:"+uuid.Must(uuid.NewV7()).String())

	if err := handler(ctx, event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 1 {
		t.Fatalf("render requests = %d, want 1", len(renderer.requests))
	}
	request := renderer.requests[0]
	if request.Template != "admin_console_mfa_changed_notice" {
		t.Fatalf("template = %q", request.Template)
	}
	if request.Data["change"] != "passkey_removed" || request.Data["changed_at"] != "2030-01-15T12:00:00Z" {
		t.Fatalf("change = %v at %v", request.Data["change"], request.Data["changed_at"])
	}
	if request.Data["tenant_name"] != tenant.Name {
		t.Fatalf("tenant_name = %v, want %q", request.Data["tenant_name"], tenant.Name)
	}
	if len(mailer.recipients) != 1 || mailer.recipients[0] != "moved@example.com" {
		t.Fatalf("recipients = %v, want [moved@example.com]", mailer.recipients)
	}
}

// An account deleted since the change has nobody left to warn.
func TestAdminMfaChangedNoticeEmailSkipsAnAccountThatIsGone(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	userID := uuid.Must(uuid.NewV7())

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewAdminMfaChangedNoticeEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminMfaChangedNoticeEmail,
		outbox.AdminMfaChangedNoticeEmailPayload{
			TenantID:  tenant.ID.String(),
			UserID:    userID.String(),
			Change:    "totp_disabled",
			ChangedAt: "2030-01-15T12:00:00Z",
		},
		"admin_mfa_changed_notice_email:"+uuid.Must(uuid.NewV7()).String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
	assertDropLog(t, logs, event, userID.String(), "user_not_found")
}

// The member a payload names is looked up among the members of the event's
// tenant, and another tenant's is one it does not have.
func TestAdminMfaChangedNoticeEmailSkipsAnotherTenantsMember(t *testing.T) {
	t.Parallel()

	pg, tenant, encryptor := newAdminEmailEnv(t)
	otherTenant := pg.SeedTenant(t, "ADMINOUT0002", "admin-outbox-other.example.com", "Other Tenant")
	other := pg.SeedTenantAdmin(t, otherTenant.ID, "ADMINOUTB012", "other@example.com", "Other")

	renderer := &recordingReaderRenderer{}
	mailer := &recordingReaderMailer{}
	logger, logs := newDropLogger(t)
	handler := outbox.NewAdminMfaChangedNoticeEmailHandler(outbox.EmailHandlerConfig{
		DB: pg.DB, Encryptor: encryptor, Logger: logger, Mailer: mailer, Renderer: renderer,
	})
	event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminMfaChangedNoticeEmail,
		outbox.AdminMfaChangedNoticeEmailPayload{
			TenantID:  tenant.ID.String(),
			UserID:    other.ID.String(),
			Change:    "totp_enabled",
			ChangedAt: "2030-01-15T12:00:00Z",
		},
		"admin_mfa_changed_notice_email:"+uuid.Must(uuid.NewV7()).String())

	if err := handler(context.Background(), event); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if len(renderer.requests) != 0 || len(mailer.recipients) != 0 {
		t.Fatalf("rendered %d and sent %d, want neither", len(renderer.requests), len(mailer.recipients))
	}
	assertDropLog(t, logs, event, other.ID.String(), "user_not_found")
}

func TestAdminMfaChangedNoticeEmailClassifiesPayloadErrors(t *testing.T) {
	t.Parallel()

	cases := map[string]struct {
		edit      func(*outbox.AdminMfaChangedNoticeEmailPayload)
		wantError func(error) bool
	}{
		"unknown change": {
			edit:      func(p *outbox.AdminMfaChangedNoticeEmailPayload) { p.Change = "passkey_renamed" },
			wantError: outbox.IsUnrecognized,
		},
		"invalid account ID": {
			edit:      func(p *outbox.AdminMfaChangedNoticeEmailPayload) { p.UserID = "invalid" },
			wantError: outbox.IsPermanent,
		},
		"invalid changed_at": {
			edit:      func(p *outbox.AdminMfaChangedNoticeEmailPayload) { p.ChangedAt = "yesterday" },
			wantError: outbox.IsPermanent,
		},
		"invalid changed_at with an unknown change": {
			edit: func(p *outbox.AdminMfaChangedNoticeEmailPayload) {
				p.Change = "passkey_renamed"
				p.ChangedAt = "yesterday"
			},
			wantError: outbox.IsPermanent,
		},
	}
	for name, testCase := range cases {
		t.Run(name, func(t *testing.T) {
			pg, tenant, encryptor := newAdminEmailEnv(t)
			admin := pg.SeedTenantAdmin(t, tenant.ID, "ADMINOUTB011", "admin@example.com", "Admin")

			payload := outbox.AdminMfaChangedNoticeEmailPayload{
				TenantID:  tenant.ID.String(),
				UserID:    admin.ID.String(),
				Change:    "totp_enabled",
				ChangedAt: "2030-01-15T12:00:00Z",
			}
			testCase.edit(&payload)

			mailer := &recordingReaderMailer{}
			handler := outbox.NewAdminMfaChangedNoticeEmailHandler(outbox.EmailHandlerConfig{
				DB: pg.DB, Encryptor: encryptor, Mailer: mailer, Renderer: &recordingReaderRenderer{},
			})
			event := newReaderOutboxEvent(t, tenant.ID, outbox.EventTypeAdminMfaChangedNoticeEmail, payload,
				"admin_mfa_changed_notice_email:"+uuid.Must(uuid.NewV7()).String())

			if err := handler(context.Background(), event); !testCase.wantError(err) {
				t.Fatalf("unexpected handler error: %T (%v)", err, err)
			}
			if len(mailer.recipients) != 0 {
				t.Fatalf("sent %d, want none", len(mailer.recipients))
			}
		})
	}
}
