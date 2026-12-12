package adminapi

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"connectrpc.com/connect/v2"
	"github.com/google/uuid"

	"github.com/publira/publira/server/internal/auth"
	dbmodels "github.com/publira/publira/server/internal/db/gen"
	"github.com/publira/publira/server/internal/outbox"
	publiraadminv1 "github.com/publira/publira/server/internal/proto/gen/publira/admin/v1"
	"github.com/publira/publira/server/internal/testutil"
)

// pendingOutboxEvents reads the queued rows of one type on the superuser
// connection: the outbox worker, not the tenant, is who consumes them.
func (e *adminDBEnv) pendingOutboxEvents(t *testing.T, eventType string) []dbmodels.OutboxEvent {
	t.Helper()

	rows, err := e.PG.DB.QueryContext(context.Background(),
		`SELECT id, tenant_id, event_type, payload, idempotency_key FROM outbox_events WHERE event_type = $1 AND status = 'pending' ORDER BY idempotency_key`,
		eventType)
	if err != nil {
		t.Fatalf("query outbox_events: %v", err)
	}
	defer rows.Close() //nolint:errcheck
	var events []dbmodels.OutboxEvent
	for rows.Next() {
		var event dbmodels.OutboxEvent
		if err := rows.Scan(&event.ID, &event.TenantID, &event.EventType, &event.Payload, &event.IdempotencyKey); err != nil {
			t.Fatalf("scan outbox_events: %v", err)
		}
		events = append(events, event)
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("iterate outbox_events: %v", err)
	}
	return events
}

// processPasswordResetRequests does what the worker does with the requests the
// password reset form records, connected as the worker's own role. The form
// writes nothing else, so a case that asserts what a reset leads to calls this
// first.
func (e *adminDBEnv) processPasswordResetRequests(t *testing.T) {
	t.Helper()

	cfg := outbox.EmailHandlerConfig{DB: e.PG.OpenOutboxDB(t)}
	e.PG.ProcessPendingOutboxEvents(t, map[string]func(context.Context, dbmodels.OutboxEvent) error{
		outbox.EventTypeAdminPasswordResetRequest: outbox.NewAdminPasswordResetRequestHandler(cfg),
	})
}

// The RPC sends nothing itself and needs no SMTP settings to answer: it records
// the request, and the worker leaves a token row and the event that will mail
// its link, in one transaction.
func TestDBAdminRequestPasswordResetEnqueuesTheEmail(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	resp, err := env.authClient().RequestPasswordReset(context.Background(), &publiraadminv1.AdminAuthServiceRequestPasswordResetRequest{
		Tenant: tenant.tenantContext(),
		Email:  tenant.User.Email,
	})
	if err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	if !resp.Requested {
		t.Fatal("RequestPasswordReset returned requested = false")
	}
	requests := env.pendingOutboxEvents(t, outbox.EventTypeAdminPasswordResetRequest)
	if len(requests) != 1 || requests[0].TenantID.UUID != tenant.Tenant.ID {
		t.Fatalf("pending admin_password_reset_request events = %+v, want one for tenant %s", requests, tenant.Tenant.ID)
	}
	env.processPasswordResetRequests(t)

	events := env.pendingOutboxEvents(t, outbox.EventTypeAdminPasswordResetEmail)
	if len(events) != 1 {
		t.Fatalf("pending admin_password_reset_email events = %d, want 1", len(events))
	}
	event := events[0]
	if !event.TenantID.Valid || event.TenantID.UUID != tenant.Tenant.ID {
		t.Fatalf("event tenant_id = %v, want %s", event.TenantID, tenant.Tenant.ID)
	}
	var payload outbox.AdminPasswordResetEmailPayload
	if err := json.Unmarshal(event.Payload, &payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	if event.IdempotencyKey != "admin_password_reset_email:"+payload.TokenID {
		t.Fatalf("idempotency_key = %q, want one derived from token %s", event.IdempotencyKey, payload.TokenID)
	}

	// The event is only worth anything if the token it carries is the one
	// stored for the row it names.
	resetToken, err := dbmodels.New(env.PG.DB).GetUserPasswordResetTokenByHashForTenant(context.Background(), dbmodels.GetUserPasswordResetTokenByHashForTenantParams{
		TenantID:  tenant.Tenant.ID,
		TokenHash: auth.HashToken(payload.Token),
	})
	if err != nil {
		t.Fatalf("GetUserPasswordResetTokenByHashForTenant: %v", err)
	}
	if resetToken.ID.String() != payload.TokenID || resetToken.UserID != tenant.User.ID {
		t.Fatalf("stored token = %+v, want the row event %s names for user %s", resetToken, payload.TokenID, tenant.User.ID)
	}
}

// A reader shares the users table and its reset links with the staff, but the
// console has nothing to offer one: the reset form sends a reader's address no
// link, and a link the storefront sent the reader is answered as an unknown one.
func TestDBAdminPasswordResetLeavesAReaderWithoutATenantRoleAlone(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	reader := env.PG.SeedEndUser(t, tenant.Tenant.ID, "TAREADER", "reader@tenant-a.example.com", "Reader")
	client := env.authClient()
	ctx := context.Background()

	if _, err := client.RequestPasswordReset(ctx, &publiraadminv1.AdminAuthServiceRequestPasswordResetRequest{
		Tenant: tenant.tenantContext(),
		Email:  reader.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	env.processPasswordResetRequests(t)
	if events := env.pendingOutboxEvents(t, outbox.EventTypeAdminPasswordResetEmail); len(events) != 0 {
		t.Fatalf("pending admin_password_reset_email events = %d, want none for a reader", len(events))
	}

	const storefrontToken = "a-link-the-storefront-sent-the-reader"
	tokenID := uuid.Must(uuid.NewV7())
	if _, err := dbmodels.New(env.PG.DB).CreateUserPasswordResetToken(ctx, dbmodels.CreateUserPasswordResetTokenParams{
		ID:        tokenID,
		TenantID:  tenant.Tenant.ID,
		UserID:    reader.ID,
		TokenHash: auth.HashToken(storefrontToken),
		ExpiresAt: time.Now().Add(time.Hour),
	}); err != nil {
		t.Fatalf("CreateUserPasswordResetToken: %v", err)
	}
	var hashBefore string
	if err := env.PG.DB.QueryRow(`SELECT password_hash FROM users WHERE id = $1`, reader.ID).Scan(&hashBefore); err != nil {
		t.Fatalf("read password_hash: %v", err)
	}

	confirm := func(token string) error {
		_, err := client.ConfirmPasswordReset(ctx, &publiraadminv1.AdminAuthServiceConfirmPasswordResetRequest{
			Tenant:      tenant.tenantContext(),
			Token:       token,
			NewPassword: "a-new-password-for-the-console",
		})
		return err
	}
	readerErr := confirm(storefrontToken)
	unknownErr := confirm("a-link-nobody-was-sent")
	if connect.CodeOf(readerErr) != connect.CodeNotFound {
		t.Fatalf("ConfirmPasswordReset code = %v, want not_found (err=%v)", connect.CodeOf(readerErr), readerErr)
	}
	if readerErr.Error() != unknownErr.Error() {
		t.Fatalf("ConfirmPasswordReset error = %q, want the unknown-link answer %q", readerErr, unknownErr)
	}

	var hashAfter string
	var completed bool
	if err := env.PG.DB.QueryRow(`
		SELECT u.password_hash, t.completed_at IS NOT NULL
		FROM users u JOIN user_password_reset_tokens t ON t.user_id = u.id
		WHERE t.id = $1
	`, tokenID).Scan(&hashAfter, &completed); err != nil {
		t.Fatalf("read the reader's password and link: %v", err)
	}
	if hashAfter != hashBefore {
		t.Fatal("the reader's password changed through the console")
	}
	if completed {
		t.Fatal("the console spent the reader's storefront link")
	}
}

// One outstanding address change per console account, however many requests
// arrive at once: a second live request would leave the operator two pairs of
// links, each pointing at an address change the other one does not know about.
func TestDBAdminRequestEmailChangeKeepsOneRequestUnderConcurrentRequests(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.authClient()

	for range testutil.ConcurrentBursts {
		testutil.RunConcurrently(t, testutil.ConcurrentRequests, func() error {
			_, err := client.RequestEmailChange(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRequestEmailChangeRequest{
				Tenant:          tenant.tenantContext(),
				CurrentEmail:    tenant.User.Email,
				NewEmail:        "moved@tenant-a.example.com",
				CurrentPassword: testutil.SeededPassword,
			})
			return err
		})
		// Every burst is checked on its own: the next burst would replace the
		// tokens a race left behind, and the account would look untouched at the
		// end.
		live := env.countRows(t, `
			SELECT count(*) FROM user_email_change_tokens
			WHERE user_id = $1 AND completed_at IS NULL
		`, tenant.User.ID)
		if live != 1 {
			t.Fatalf("live email change requests = %d, want 1", live)
		}
	}

	// The events a superseded request left behind name a token that is gone and
	// are dropped unsent, and the one live request invites both of its addresses
	// to confirm.
	if mails := env.countRows(t, `
		SELECT count(*) FROM outbox_events event
		JOIN user_email_change_tokens token ON token.id = (event.payload ->> 'token_id')::uuid
		WHERE event.event_type = $1
	`, outbox.EventTypeAdminEmailChangeConfirmationEmail); mails != 2 {
		t.Fatalf("confirmation mails with a request to announce = %d, want the 2 of one request", mails)
	}
}

// A password set while an address change waits for the account lock ends that
// change: it was authorized by a password the account no longer has, and the
// lock is where it finds that out. Holding the row from the test is what makes
// the order a step rather than a race.
func TestDBAdminRequestEmailChangeEndsWhenThePasswordChangesWhileItWaits(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	held, err := env.PG.DB.Begin()
	if err != nil {
		t.Fatalf("begin the transaction holding the account: %v", err)
	}
	defer held.Rollback() //nolint:errcheck
	if _, err := held.Exec(`SELECT id FROM users WHERE id = $1 FOR UPDATE`, tenant.User.ID); err != nil {
		t.Fatalf("hold the account row: %v", err)
	}

	errs := make(chan error, 1)
	go func() {
		_, err := env.authClient().RequestEmailChange(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRequestEmailChangeRequest{
			Tenant:          tenant.tenantContext(),
			CurrentEmail:    tenant.User.Email,
			NewEmail:        "moved@tenant-a.example.com",
			CurrentPassword: testutil.SeededPassword,
		})
		errs <- err
	}()
	testutil.WaitForBlockedBackend(t, env.PG.DB)

	newHash, err := auth.HashPassword("a-brand-new-password")
	if err != nil {
		t.Fatalf("hash the replacement password: %v", err)
	}
	if _, err := held.Exec(`
		UPDATE users SET password_hash = $2, credentials_version = credentials_version + 1
		WHERE id = $1
	`, tenant.User.ID, newHash); err != nil {
		t.Fatalf("set the replacement password: %v", err)
	}
	if err := held.Commit(); err != nil {
		t.Fatalf("commit the replacement password: %v", err)
	}

	// Unauthenticated, not invalid_argument: the session the request carried is
	// the thing that ended, and the caller has to sign in again.
	if err := <-errs; connect.CodeOf(err) != connect.CodeUnauthenticated {
		t.Fatalf("RequestEmailChange code = %v, want unauthenticated (err=%v)", connect.CodeOf(err), err)
	}
	if count := env.countRows(t, `
		SELECT count(*) FROM user_email_change_tokens WHERE user_id = $1
	`, tenant.User.ID); count != 0 {
		t.Fatalf("email change requests = %d, want none", count)
	}
	if count := env.countRows(t, `SELECT count(*) FROM outbox_events`); count != 0 {
		t.Fatalf("queued mails = %d, want none", count)
	}
}

// One event per address to confirm, each with its own key, so a failure to
// deliver to one side is retried on its own.
func TestDBAdminRequestEmailChangeEnqueuesOneEmailPerSide(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")

	resp, err := env.authClient().RequestEmailChange(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRequestEmailChangeRequest{
		Tenant:          tenant.tenantContext(),
		CurrentEmail:    tenant.User.Email,
		NewEmail:        "moved@tenant-a.example.com",
		CurrentPassword: testutil.SeededPassword,
	})
	if err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}
	if !resp.Requested {
		t.Fatal("RequestEmailChange returned requested = false")
	}

	events := env.pendingOutboxEvents(t, outbox.EventTypeAdminEmailChangeConfirmationEmail)
	if len(events) != 2 {
		t.Fatalf("pending admin_email_change_confirmation_email events = %d, want 2", len(events))
	}
	queries := dbmodels.New(env.PG.DB)
	sides := map[string]bool{}
	for _, event := range events {
		var payload outbox.AdminEmailChangeConfirmationEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			t.Fatalf("decode payload: %v", err)
		}
		changeToken, err := queries.GetUserEmailChangeTokenByHashForTenant(context.Background(), dbmodels.GetUserEmailChangeTokenByHashForTenantParams{
			TenantID:              tenant.Tenant.ID,
			CurrentEmailTokenHash: auth.HashToken(payload.Token),
		})
		if err != nil {
			t.Fatalf("GetUserEmailChangeTokenByHashForTenant: %v", err)
		}
		if changeToken.ID.String() != payload.TokenID {
			t.Fatalf("token %s belongs to request %s, event names %s", payload.Token, changeToken.ID, payload.TokenID)
		}
		if event.IdempotencyKey != "admin_email_change_confirmation_email:"+payload.TokenID+":"+changeToken.MatchedTarget {
			t.Fatalf("idempotency_key = %q, want one naming side %s", event.IdempotencyKey, changeToken.MatchedTarget)
		}
		sides[changeToken.MatchedTarget] = true
	}
	if !sides["current_email"] || !sides["new_email"] {
		t.Fatalf("events cover sides %v, want both", sides)
	}
}

// Confirming the second side stores the new address and, in the same
// transaction, the notice to the address it moved from.
func TestDBAdminConfirmEmailChangeEnqueuesTheNoticeWithTheNewAddress(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.authClient()

	if _, err := client.RequestEmailChange(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRequestEmailChangeRequest{
		Tenant:          tenant.tenantContext(),
		CurrentEmail:    tenant.User.Email,
		NewEmail:        "moved@tenant-a.example.com",
		CurrentPassword: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}

	var tokenID uuid.UUID
	for _, event := range env.pendingOutboxEvents(t, outbox.EventTypeAdminEmailChangeConfirmationEmail) {
		var payload outbox.AdminEmailChangeConfirmationEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			t.Fatalf("decode payload: %v", err)
		}
		tokenID = uuid.MustParse(payload.TokenID)
		confirmed, err := client.ConfirmEmailChange(context.Background(), &publiraadminv1.AdminAuthServiceConfirmEmailChangeRequest{
			Tenant: tenant.tenantContext(),
			Token:  payload.Token,
		})
		if err != nil {
			t.Fatalf("ConfirmEmailChange: %v", err)
		}
		if !confirmed.Confirmed {
			t.Fatal("ConfirmEmailChange returned confirmed = false")
		}
	}

	user, err := dbmodels.New(env.PG.DB).GetUserByID(context.Background(), dbmodels.GetUserByIDParams{TenantID: tenant.Tenant.ID, ID: tenant.User.ID})
	if err != nil {
		t.Fatalf("GetUserByID: %v", err)
	}
	if user.Email != "moved@tenant-a.example.com" {
		t.Fatalf("stored email = %q, want the confirmed address", user.Email)
	}

	notices := env.pendingOutboxEvents(t, outbox.EventTypeAdminEmailChangedNoticeEmail)
	if len(notices) != 1 {
		t.Fatalf("pending admin_email_changed_notice_email events = %d, want 1", len(notices))
	}
	var payload outbox.AdminEmailChangedNoticeEmailPayload
	if err := json.Unmarshal(notices[0].Payload, &payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	if payload.TokenID != tokenID.String() || payload.TenantID != tenant.Tenant.ID.String() {
		t.Fatalf("notice payload = %+v, want request %s of tenant %s", payload, tokenID, tenant.Tenant.ID)
	}
	if notices[0].IdempotencyKey != "admin_email_changed_notice_email:"+tokenID.String() {
		t.Fatalf("idempotency_key = %q", notices[0].IdempotencyKey)
	}
}

// A reset link mailed to the address the account moves away from no longer
// resets the password once the move is confirmed.
func TestDBAdminConfirmEmailChangeRevokesTheResetLinksMailedBefore(t *testing.T) {
	t.Parallel()

	env := newAdminDBEnv(t)
	tenant := env.seedTenantWithAdmin(t, "TENANTA", "tenant-a.example.com", "Tenant A", "TAUSER01", "admin@tenant-a.example.com")
	client := env.authClient()

	if _, err := client.RequestPasswordReset(context.Background(), &publiraadminv1.AdminAuthServiceRequestPasswordResetRequest{
		Tenant: tenant.tenantContext(),
		Email:  tenant.User.Email,
	}); err != nil {
		t.Fatalf("RequestPasswordReset: %v", err)
	}
	env.processPasswordResetRequests(t)
	resets := env.pendingOutboxEvents(t, outbox.EventTypeAdminPasswordResetEmail)
	if len(resets) != 1 {
		t.Fatalf("pending admin_password_reset_email events = %d, want 1", len(resets))
	}
	var reset outbox.AdminPasswordResetEmailPayload
	if err := json.Unmarshal(resets[0].Payload, &reset); err != nil {
		t.Fatalf("decode reset payload: %v", err)
	}

	const moved = "moved@tenant-a.example.com"
	if _, err := client.RequestEmailChange(testutil.WithBearer(context.Background(), tenant.token()), &publiraadminv1.AdminAuthServiceRequestEmailChangeRequest{
		Tenant:          tenant.tenantContext(),
		CurrentEmail:    tenant.User.Email,
		NewEmail:        moved,
		CurrentPassword: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("RequestEmailChange: %v", err)
	}
	for _, event := range env.pendingOutboxEvents(t, outbox.EventTypeAdminEmailChangeConfirmationEmail) {
		var payload outbox.AdminEmailChangeConfirmationEmailPayload
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			t.Fatalf("decode payload: %v", err)
		}
		if _, err := client.ConfirmEmailChange(context.Background(), &publiraadminv1.AdminAuthServiceConfirmEmailChangeRequest{
			Tenant: tenant.tenantContext(),
			Token:  payload.Token,
		}); err != nil {
			t.Fatalf("ConfirmEmailChange: %v", err)
		}
	}

	_, err := client.ConfirmPasswordReset(context.Background(), &publiraadminv1.AdminAuthServiceConfirmPasswordResetRequest{
		Tenant:      tenant.tenantContext(),
		Token:       reset.Token,
		NewPassword: "a-password-from-the-old-link",
	})
	if connect.CodeOf(err) != connect.CodeNotFound {
		t.Fatalf("ConfirmPasswordReset with the link mailed before the change code = %v, want not_found (err=%v)", connect.CodeOf(err), err)
	}
	if _, err := client.Login(context.Background(), &publiraadminv1.AdminAuthServiceLoginRequest{
		Tenant:   tenant.tenantContext(),
		Email:    moved,
		Password: testutil.SeededPassword,
	}); err != nil {
		t.Fatalf("Login with the password the link did not replace: %v", err)
	}
}
